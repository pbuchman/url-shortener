import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test } from "vitest";
import worker from "../src/index";
import { createLink, getLink } from "../src/links";

const panel = "https://links.example.com";
const endpoint = "/api/links";
const email = "owner@example.com";
const aud = "panel-audience";
const config = {
  ...env, ADMIN_ORIGIN: panel, ADMIN_ACCESS_AUD: aud, ADMIN_EMAIL: email,
  SHARE_HOST: "share.example.com",
};
const target = "https://Example.org/a%2Fb?secret=do-not-list#private";
const headers = { Origin: panel, "X-Links-Admin": "1", "Content-Type": "application/json" };
const now = () => Math.floor(Date.now() / 1000);
const iso = (t: number) => new Date(t * 1000).toISOString().replace(".000Z", "Z");

function session(audience = aud, who = email) {
  return Object.assign(createExecutionContext(), {
    access: { aud: audience, getIdentity: async () => ({ email: who }) },
  });
}

function call(path = "", method = "GET", data?: unknown, ctx: ExecutionContext = session(),
  hdr: HeadersInit = headers, bindings = config, origin = panel) {
  const request = new Request(origin + path, { method, headers: hdr, body: JSON.stringify(data) ?? null });
  return worker.fetch(request, bindings, ctx);
}
async function create(alias: string, url = target, lifetime: object = {}) {
  const r = await call(endpoint, "POST", { alias, url, ...lifetime });
  expect(r.status).toBe(201);
  return r.json<{ expiresAt: string | null; canExtend: boolean; maxExpiresAt: string | null }>();
}
const list = async (q = "") => {
  const response = await call(endpoint + q);
  expect(response.status).toBe(200);
  return response.json<{ links: {alias: string; targetHost: string | null}[]; nextOffset: number | null }>();
};
function safe(r: Response) {
  expect(r.headers.get("Cache-Control")).toBe("no-store");
  expect(r.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(r.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  expect(r.headers.get("Content-Security-Policy")).not.toContain("unsafe-");
  expect(r.headers.has("Access-Control-Allow-Origin")).toBe(false);
}
beforeAll(async () => { await applyD1Migrations(env.DB, env.MIGRATIONS); });
// The Workers test pool shares local D1 within this test file.
beforeEach(async () => { await env.DB.prepare("DELETE FROM links").run(); });

test("A02 A03: user and service audiences, identities and hosts are not interchangeable", async () => {
  for (const path of ["/", "/favicon.svg", "/favicon.ico", "/app.js", endpoint, endpoint + "/known", endpoint + "/known/reveal"]) {
    for (const ctx of [createExecutionContext(), session("wrong"), session(env.ACCESS_AUD),
      session(aud, ""), session(aud, "someone@example.com"),
      Object.assign(createExecutionContext(), { access: { aud, getIdentity: async () => undefined } }),
      Object.assign(createExecutionContext(), { access: { aud, getIdentity: async () => { throw Error(); } } }),
    ]) {
      const r = await call(path, "GET", undefined, ctx);
      expect(r.status).toBe(403);
      safe(r);
    }
  }
  for (const vars of [{ ADMIN_EMAIL: "" }, { ADMIN_ACCESS_AUD: "" }, { ADMIN_ORIGIN: "" },
    { ACCESS_AUD: aud }, { SHARE_HOST: "" }]) {
    expect((await call(endpoint, "GET", undefined, session(), headers, { ...config, ...vars })).status).toBe(403);
  }
  expect((await call(endpoint, "GET", undefined, session(), headers, config, "https://unrelated.example.com")).status).toBe(403);
  expect((await call(endpoint, "GET", undefined, session(), headers, config, env.PUBLIC_ORIGIN)).status).toBe(403);
  const device = session(env.ACCESS_AUD);
  expect((await call(endpoint, "GET", undefined, device, headers, config, env.PUBLIC_ORIGIN)).status).toBe(405);
  expect((await call(endpoint + "/known/reveal", "POST", undefined, device, headers, config, env.PUBLIC_ORIGIN)).status).toBe(404);
  expect((await call(endpoint + "/known/reveal", "POST", undefined, device)).status).toBe(403);
});

test("A03: all state-changing operations including reveal require origin and a dedicated header", async () => {
  await create("known");
  for (const [path, method] of [["", "POST"], ["/known", "PATCH"], ["/known", "DELETE"],
    ["/known/reveal", "POST"]] as const) {
    for (const h of [{}, { ...headers, Origin: "https://unrelated.example.com" },
      { "X-Links-Admin": "1" }, { Origin: panel }, { ...headers, "X-Links-Admin": "0" }]) {
      const r = await call(endpoint + path, method, undefined, session(), h);
      expect(r.status).toBe(403);
      safe(r);
    }
  }
  expect((await call(endpoint + "/known/reveal")).status).toBe(405);
  expect((await call(endpoint + "/known", "OPTIONS")).headers.has("Access-Control-Allow-Origin")).toBe(false);
  expect((await getLink(env.DB, "known"))?.target_url).toBe(target);
});

test("A04: legacy rows, case-insensitive alias/domain-only search, status boundary and deterministic sorting", async () => {
  const t = now();
  for (const [alias, expires, url] of [
    ["zOld", t + 86400, "https://My-Docs.Example.com/file?private=1"],
    ["lower", t + 90000, "https://other.example.com?my-docs"],
    ["dead", t, "https://stale.example.com/doc"],
    ["alpha", null, "https://example.net/"],
  ] as const) await createLink(env.DB, { alias, now: t - 10, expires, url });
  await create("fresh");
  await create("gone", "https://revoked.example.net/");
  await call(endpoint + "/gone", "DELETE");
  const aliases = async (q: string) => (await list("?" + q)).links.map(l => l.alias);
  expect(await aliases("q=ZoLD")).toEqual(["zOld"]);
  expect(await aliases("q=MY-docS")).toEqual(["zOld"]);
  expect(await aliases("q=private")).toEqual([]);
  expect(await aliases("q=stale")).toEqual([]);
  expect(await aliases("q=revoked")).toEqual([]);
  expect(await aliases("filter=active&sort=alias")).toEqual(["alpha", "fresh", "lower", "zOld"]);
  expect(await aliases("filter=active&sort=expiry")).toEqual(["zOld", "lower", "fresh", "alpha"]);
  expect(await aliases("filter=expiring")).toEqual(["zOld"]);
  expect(await aliases("filter=expired")).toEqual(["dead"]);
  expect(await aliases("filter=revoked")).toEqual(["gone"]);
  expect((await aliases("sort=newest")).slice(0, 2).sort()).toEqual(["fresh", "gone"]);
  for (const q of ["offset=-1", "offset=0.1", "filter=bad", "sort=unknown", "q=" + "a".repeat(300)]) {
    expect((await call(endpoint + "?" + q)).status).toBe(400);
  }
});

test("A04: 50 per page without omissions across tied dates, including filtered pages", async () => {
  await env.DB.prepare("WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<104) " +
    "INSERT INTO links(alias,target_url,created_at) SELECT printf('item%03d',i), " +
    "CASE WHEN i%2=0 THEN 'https://yes.example.org' ELSE 'https://no.example.org' END, 1 FROM n").run();
  for (const [q, size] of [["", 105], ["q=yes&", 53]] as const) {
    const seen: string[] = [];
    let n: number | null = 0;
    do {
      const result = await list("?" + q + "offset=" + n);
      if (result.nextOffset !== null) expect(result.links).toHaveLength(50);
      seen.push(...result.links.map(l => l.alias));
      n = result.nextOffset;
      if (n !== null) expect(n).toBeGreaterThanOrEqual(seen.length);
    } while (n !== null && seen.length < 150);
    expect(seen).toHaveLength(size);
    expect(new Set(seen).size).toBe(size);
  }
});

test("A05: only fresh authorized explicit disclosure returns the byte-exact target", async () => {
  const signed = "https://storage.example.net/a%2Fb?a=%2b+%20&X-Goog-Signature=a1b2&X-Goog-Date=" +
    iso(now()).replace(/[-:]/g, "") + "&X-Goog-Expires=300&q=x&q=y#exact";
  const path = endpoint + "/signed";
  const made = await call(endpoint, "POST", { alias: "signed", url: signed });
  expect(made.status).toBe(201);
  for (const r of [made, await call(path), await call(endpoint)]) {
    safe(r);
    const text = await r.text();
    expect(text).toContain('"targetHost":"storage.example.net"');
    expect(text).not.toMatch(/X-Goog|a1b2|a%2Fb|#exact|target_url/);
  }
  const revealed = await call(path + "/reveal", "POST");
  safe(revealed);
  expect(await revealed.json()).toEqual({ url: signed });
  await env.DB.prepare("UPDATE links SET expires_at = 1 WHERE alias='signed'").run();
  expect((await call(path + "/reveal", "POST")).status).toBe(410);
  expect(await (await call(path)).json()).toMatchObject({ status: "expired", targetHost: null, canExtend: false });
  expect((await call(endpoint + "/missing/reveal", "POST")).status).toBe(404);
});

test("A06: deadlines honor source caps, finite shares can only be shortened", async () => {
  const path = endpoint + "/share";
  const initial = await create("share", "https://SHARE.Example.com.:443/old.html", { ttlSeconds: 86400 });
  expect(initial.canExtend).toBe(false);
  for (const mode of [{ permanent: true }, { ttlSeconds: 99999 }]) {
    expect((await call(path, "PATCH", { previousExpiresAt: initial.expiresAt, ...mode })).status).toBe(400);
  }
  const shortened = await call(path, "PATCH", { previousExpiresAt: initial.expiresAt, ttlSeconds: 300 });
  expect(shortened.status).toBe(200);
  const data = await shortened.json<{expiresAt: string}>();
  expect(data).toMatchObject({ canExtend: false, maxExpiresAt: data.expiresAt });
  expect(JSON.stringify(data)).not.toContain("old.html");
  expect((await call(path, "PATCH", { previousExpiresAt: data.expiresAt, ttlSeconds: 86400 })).status).toBe(400);
  const t = now();
  const gcs = await create("gcs", "https://storage.example.com/a?X-Goog-Signature=aa&X-Goog-Date=" +
    iso(t).replace(/[-:]/g, "") + "&X-Goog-Expires=900", { ttlSeconds: 60 });
  expect(gcs).toMatchObject({ canExtend: true, maxExpiresAt: iso(t + 900) });
  const result = await call(endpoint + "/gcs", "PATCH", { previousExpiresAt: gcs.expiresAt, permanent: true });
  expect(await result.json()).toMatchObject({ expiresAt: iso(t + 900), canExtend: false });
});

test("A06 A07: editing requires the exact old deadline; concurrent changes have one winner", async () => {
  const path = endpoint + "/edit";
  const initial = await create("edit", target, { permanent: true });
  expect(initial.expiresAt).toBeNull();
  for (const invalid of [{}, { ttlSeconds: 5 }, { previousExpiresAt: null },
    { previousExpiresAt: null, url: target, ttlSeconds: 5 },
    { previousExpiresAt: null, alias: "another", ttlSeconds: 5 },
    { previousExpiresAt: null, ttlSeconds: 0 }, { previousExpiresAt: "bogus", permanent: true }]) {
    expect((await call(path, "PATCH", invalid)).status).toBe(400);
  }
  const concurrent = await Promise.all([10, 20].map(ttlSeconds =>
    call(path, "PATCH", { previousExpiresAt: null, ttlSeconds })));
  expect(concurrent.map(r => r.status).sort()).toEqual([200, 409]);
  const previous = await (await call(path)).json<{ expiresAt: string }>();
  expect((await call(path, "PATCH", { previousExpiresAt: previous.expiresAt, permanent: true })).status).toBe(200);
  await env.DB.prepare("UPDATE links SET expires_at = 1 WHERE alias='edit'").run();
  expect((await call(path, "PATCH", { previousExpiresAt: iso(1), permanent: true })).status).toBe(409);
  expect((await getLink(env.DB, "edit"))?.expires_at).toBe(1);
});

test("A07 A08: revocation clears the target and blocks stale edits, disclosures and alias reuse", async () => {
  const path = endpoint + "/reserved";
  const initial = await create("reserved");
  const removed = await call(path, "DELETE");
  expect(await removed.json()).toMatchObject({ status: "revoked", targetHost: null, canExtend: false });
  expect((await call(path, "PATCH", { previousExpiresAt: initial.expiresAt, permanent: true })).status).toBe(409);
  expect((await call(path + "/reveal", "POST")).status).toBe(410);
  expect((await call(endpoint, "POST", { alias: "reserved", url: target })).status).toBe(409);
  expect((await getLink(env.DB, "reserved"))?.target_url).toBeNull();
  expect((await call(path, "PUT", { url: target })).status).toBe(405);
  expect((await call(endpoint + "/unknown")).status).toBe(404);
});

test("A03 A05: malformed input, database errors and unsupported operations expose no internal data", async () => {
  const DB = new Proxy(env.DB, { get() { throw new Error(target); } });
  for (const path of [endpoint, endpoint + "/unknown", endpoint + "/unknown/reveal"]) {
    const r = await call(path, path.endsWith("reveal") ? "POST" : "GET", undefined, session(), headers, { ...config, DB });
    expect(r.status).toBe(503);
    expect(await r.text()).toBe("");
    safe(r);
  }
  for (const data of [{ url: target, alias: "api" }, { url: target, ttlSeconds: -1 }, { url: "http://example.org" }]) {
    const r = await call(endpoint, "POST", data);
    expect(r.status).toBe(400);
    expect(await r.text()).toBe("");
  }
});

test("A01: the existing public host still serves HTTP GET and HEAD; panel requires its exact origin", async () => {
  await create("stillPublic");
  const http = env.PUBLIC_ORIGIN.replace("https:", "http:");
  for (const method of ["GET", "HEAD"]) {
    const active = await call("/stillPublic", method, undefined, createExecutionContext(), {}, config, http);
    expect(active.status).toBe(302);
    expect(active.headers.get("Location")).toBe(target);
    expect((await call("/notKnown", method, undefined, createExecutionContext(), {}, config, http)).status).toBe(404);
  }
  expect((await call(endpoint, "GET", undefined, session(), headers, config,
    panel.replace("https:", "http:"))).status).toBe(403);
  await call(endpoint + "/stillPublic", "DELETE");
  expect((await call("/stillPublic", "HEAD", undefined, createExecutionContext(), {}, config, http)).status).toBe(410);
});

test("A03: reject an explicitly different identity provider and ignore untrusted identity headers", async () => {
  const other = Object.assign(createExecutionContext(), { access: {
    aud, getIdentity: async () => ({ email, idp: { id: "other", type: "onetimepin" } }),
  } });
  for (const ctx of [other, createExecutionContext(), session(aud, "someone@example.com")]) {
    expect((await call(endpoint, "GET", undefined, ctx,
      { "Cf-Access-Authenticated-User-Email": email })).status).toBe(403);
  }
});

test("A07: stale D1 writes fail even if revoked or expired between read and write", async () => {
  const { changeExpiry, revokeLink } = await import("../src/links");
  const t = now();
  await create("race", target, { permanent: true });
  await revokeLink(env.DB, "race", t);
  expect(await changeExpiry(env.DB, "race", null, t + 60, t)).toBeNull();
  await createLink(env.DB, { alias: "late", now: t - 60, expires: t - 1, url: target });
  expect(await changeExpiry(env.DB, "late", t - 1, null, t - 5)).toBeNull();
  expect(await changeExpiry(env.DB, "late", null, t + 60, t)).toBeNull();
});

test("A14: same-origin assets and HTML carry no sample targets, provider data or device credentials", async () => {
  for (const [path, type] of [["/", "text/html"], ["/app.js", "text/javascript"], ["/app.css", "text/css"],
    ["/favicon.svg", "image/svg+xml"], ["/favicon.ico", "image/x-icon"],
    ["/manrope.woff2", "font/woff2"], ["/manrope-ext.woff2", "font/woff2"], ["/licenses.txt", "text/plain"]] as const) {
    const r = await call(path);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain(type);
    safe(r);
    expect((await call(path, "GET", undefined, session(env.ACCESS_AUD))).status).toBe(403);
    if (type === "image/x-icon") {
      expect([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)]).toEqual([0, 0, 1, 0]);
    } else if (!type.startsWith("font")) {
      const content = await r.text();
      expect(content).not.toMatch(/cf-access-client|localStorage|tatry-zima|prototyp|X-Goog-Signature/i);
      for (const secret of [env.ACCESS_AUD, config.ADMIN_ACCESS_AUD, config.ADMIN_EMAIL]) {
        expect(content).not.toContain(secret);
      }
    }
  }
  expect((await call("/licenses.txt")).status).toBe(200);
});

test("A04: newest order keeps the last reservation first when creation seconds tie", async () => {
  const t = now();
  for (const alias of ["alpha", "zulu"]) {
    await createLink(env.DB, { alias, now: t, expires: null, url: target });
  }
  expect((await list()).links.map(link => link.alias)).toEqual(["zulu", "alpha"]);
});
