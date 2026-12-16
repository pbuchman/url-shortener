import { env, exports } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import worker from "../src/index";

test("denies anonymous API requests inside the Workers runtime", async () => {
  const response = await exports.default.fetch("https://s.example.com/api/links", {
    method: "POST",
    body: JSON.stringify({ url: "https://example.com/doc" }),
  });
  expect(response.status).toBe(403);
});

const origin = "https://s.example.com";
const endpoint = "/api/links";
const url = "https://example.com/doc?query=yes#part";
const now = "2026-01-01T00:00:00Z";
const headers = { "Content-Type": "application/json" };

beforeAll(async () => { await applyD1Migrations(env.DB, env.MIGRATIONS); });
afterEach(() => { vi.useRealTimers(); });

function request(path: string, method: string, body?: string) {
  return new Request(origin + path, { method, headers, body: body ?? null, redirect: "manual" });
}

function context(aud: string) {
  return Object.assign(createExecutionContext(), {
    access: { aud, getIdentity: async () => undefined },
  });
}

function call(path: string, method = "GET", data?: unknown) {
  return worker.fetch(request(path, method, JSON.stringify(data)), env, context(env.ACCESS_AUD));
}

function safety(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
}

test("A01 absent or wrong Access context cannot create a record", async () => {
  const post = () => request(endpoint, "POST", JSON.stringify({ alias: "denied", url }));
  for (const ctx of [createExecutionContext(), context("unrelated")]) {
    const response = await worker.fetch(post(), env, ctx);
    expect(response.status).toBe(403);
    safety(response);
  }
  expect((await worker.fetch(post(), { ...env, ACCESS_AUD: "" }, context(""))).status).toBe(403);
  expect((await call("/denied")).status).toBe(404);
});

test.each(["/api", "/api/", "/api/links", "/api/links/item", "/api/other"])(
  "all administrative paths require Access: %s", async path => {
    const response = await exports.default.fetch(origin + path);
    expect(response.status).toBe(403);
    safety(response);
  },
);

test("A02 A03 creates once, omits targets from metadata and redirects GET and HEAD", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  const created = await call(endpoint, "POST", { url, alias: "Report", ttlSeconds: 60 });
  expect(created.status).toBe(201);
  safety(created);
  const expected = {
    alias: "Report", shortUrl: origin + "/Report", status: "active",
    createdAt: now, expiresAt: "2026-01-01T00:01:00Z", revokedAt: null,
  };
  expect(await created.json()).toEqual(expected);
  expect(await (await call(endpoint + "/Report")).json()).toEqual(expected);
  for (const method of ["GET", "HEAD"]) {
    const response = await exports.default.fetch(origin + "/Report", { method, redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(url);
    expect(await response.text()).toBe("");
    safety(response);
  }
  expect((await call("/report")).status).toBe(404);
});

test("A04 A06 A08 expires exactly at the boundary without cron and keeps its alias", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  const data = { alias: "expires", url, ttlSeconds: 60 };
  expect((await call(endpoint, "POST", data)).status).toBe(201);
  expect((await call(endpoint, "POST", data)).status).toBe(409);
  vi.setSystemTime(new Date("2026-01-01T00:00:59.999Z"));
  expect((await call("/expires")).status).toBe(302);
  vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
  const gone = await call("/expires", "HEAD");
  expect(gone.status).toBe(410);
  expect(gone.headers.has("Location")).toBe(false);
  safety(gone);
  expect(await (await call(endpoint + "/expires")).json()).toMatchObject({ status: "expired" });
  expect((await call(endpoint, "POST", data)).status).toBe(409);
});

test("A07 can revoke twice, never change the target, and cannot list links", async () => {
  const data = { alias: "revoke", url, permanent: true };
  expect((await call(endpoint, "POST", data)).status).toBe(201);
  expect((await call(endpoint + "/revoke", "PUT", { url: "https://example.org/" })).status).toBe(405);
  expect((await call(endpoint)).status).toBe(405);
  for (let i = 0; i < 2; i++) {
    const response = await call(endpoint + "/revoke", "DELETE");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "revoked" });
  }
  expect((await call("/revoke")).status).toBe(410);
  expect((await call(endpoint, "POST", data)).status).toBe(409);
});

test("A09 preserves a signed URL byte for byte and derives its lowercase expiry", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  const signed = "https://storage.example.com/bucket/a%2Fb?z=%2f%20%2B&x-goog-algorithm=GOOG4-RSA-SHA256" +
    "&x-goog-credential=signer%40example.com%2F20260101%2Fauto%2Fstorage%2Fgoog4_request" +
    "&x-goog-date=20260101T000000Z&x-goog-expires=45&x-goog-signedheaders=host" +
    "&x-goog-signature=" + "a1".repeat(256) + "&part=a+b&part=c";
  const created = await call(endpoint, "POST", { alias: "signed", url: signed });
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ expiresAt: "2026-01-01T00:00:45Z" });
  expect((await call("/signed")).headers.get("Location")).toBe(signed);
});

test("A10 no alias supplied, permanent link returns no expiry", async () => {
  const created = await call(endpoint, "POST", { url, permanent: true });
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({
    expiresAt: null, alias: expect.stringMatching(/^[a-zA-Z0-9_-]{16}$/),
  });
});

test.each([
  null, 2, [], {}, { url: null }, { url: "http://example.com" },
  { url: "https:example.com" }, { url: "https://user@example.com/" },
  { url: "https://@example.com/" }, { url: "https://example.com/\ncopy" },
  { url: "https://example.com\\b" }, { url: "https://example.com/%zz" },
  { url: "https://S.EXAMPLE.com.:443/own" }, { url: origin + ":8443/link" },
  { url, alias: "api" }, { url, alias: null }, { url, alias: "x/y" },
  { url, ttl: 3 }, { url, ttlSeconds: 1, permanent: true },
  { url, ttlSeconds: 0 }, { url: "https://example.com/?x-goog-signature=placeholder" },
].map(data => ({ data })))("A11 rejects invalid input without echoing the target: %j", async ({ data }) => {
  const response = await call(endpoint, "POST", data);
  expect(response.status).toBe(400);
  safety(response);
  expect(await response.text()).not.toContain("https://");
});

test("rejects malformed or oversized JSON", async () => {
  for (const body of ["{", JSON.stringify({ url: "https://example.com/" + "a".repeat(32768) })]) {
    const response = await worker.fetch(request(endpoint, "POST", body), env, context(env.ACCESS_AUD));
    expect(response.status).toBe(400);
  }
});

test.each([["/unknown", "GET", 404], ["/", "GET", 404], ["/item/sub", "GET", 404],
  ["/unknown", "POST", 405], ["/api/links/missing", "GET", 404],
  ["/api/links/missing", "DELETE", 404], ["/api/other", "POST", 404]] as const)(
  "does not route %s %s", async (path, method, code) => {
    const response = await call(path, method);
    expect(response.status).toBe(code);
    safety(response);
  },
);

test("D1 failure returns a terse 503, not a redirect or a database error", async () => {
  const unavailable = new Proxy(env.DB, { get() { throw new Error("internal details"); } });
  const result = await worker.fetch(request("/stored", "GET"), { ...env, DB: unavailable }, createExecutionContext());
  expect(result.status).toBe(503);
  expect(result.headers.has("Location")).toBe(false);
  expect(await result.text()).not.toContain("internal details");
  safety(result);
});
