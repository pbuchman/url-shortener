import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, test } from "vitest";
import { createLink, getLink, revokeLink, validAlias } from "../src/links";

beforeAll(async () => { await applyD1Migrations(env.DB, env.MIGRATIONS); });

test("migration enforces one non-null, case-sensitive reservation per alias", async () => {
  const columns = await env.DB.prepare("PRAGMA table_info(links)").all<{name: string}>();
  expect(columns.results.map(c => c.name)).toEqual([
    "alias", "target_url", "created_at", "expires_at", "revoked_at",
  ]);
  const reserve = (name: string | null) =>
    env.DB.prepare("INSERT INTO links(alias, created_at) VALUES (?, 1)").bind(name).run();
  await reserve("Name");
  await reserve("name");
  await expect(reserve("Name")).rejects.toThrow(/UNIQUE/);
  await expect(reserve(null)).rejects.toThrow(/NOT NULL/);
});

const target = { url: "https://example.com/doc?source=test", now: 100, expires: 160 };

test.each(["abc", "_n-", "A9z", "r".repeat(64)])("accepts alias %s", alias => {
  expect(validAlias(alias)).toBe(true);
});

test.each(["a", "ab", "api", "API", "cdn-cgi", "A/B", "ąćę", "x".repeat(65), "ok!", "abc\n", 123, null])(
  "rejects reserved or invalid alias %j", alias => {
    expect(validAlias(alias)).toBe(false);
  },
);

test("generates a 16-character base64url alias and preserves the exact target", async () => {
  const link = await createLink(env.DB, target);
  expect(link?.alias).toMatch(/^[a-zA-Z0-9_-]{16}$/);
  expect(await getLink(env.DB, link!.alias)).toEqual({
    alias: link!.alias, target_url: target.url, created_at: 100, expires_at: 160, revoked_at: null,
  });
});

test("A05 a concurrent reservation has exactly one winner, without mutation", async () => {
  const links = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    createLink(env.DB, { ...target, alias: "race", url: "https://example.com/" + i })));
  const winners = links.filter(link => link !== null);
  expect(winners).toHaveLength(1);
  expect(await getLink(env.DB, "race")).toEqual(winners[0]);
});

test("redraws only automatic aliases on a collision", async () => {
  await createLink(env.DB, { ...target, alias: "taken" });
  const sequence = ["taken", "free"];
  const link = await createLink(env.DB, target, () => sequence.shift()!);
  expect(link?.alias).toBe("free");
  expect(await createLink(env.DB, { ...target, alias: "taken" })).toBeNull();
});

test("exhausted randomness stops after exactly five attempts", async () => {
  await createLink(env.DB, { ...target, alias: "repeat" });
  let calls = 0;
  await expect(createLink(env.DB, target, () => {
    calls++;
    return calls <= 5 ? "repeat" : "sixth";
  })).rejects.toThrow();
  expect(calls).toBe(5);
  expect(await getLink(env.DB, "sixth")).toBeNull();
});

test("A07 erases revoked targets, preserves first revocation time and locks the alias", async () => {
  await createLink(env.DB, { ...target, alias: "kill" });
  await revokeLink(env.DB, "kill", 110);
  await revokeLink(env.DB, "kill", 111);
  expect(await getLink(env.DB, "kill")).toEqual({
    alias: "kill", target_url: null, created_at: 100, expires_at: 160, revoked_at: 110,
  });
  expect(await createLink(env.DB, { ...target, alias: "kill" })).toBeNull();
  expect(await revokeLink(env.DB, "absent", 110)).toBeNull();
});

test("A13 scheduled cleanup clears only elapsed targets, keeps all aliases and is repeatable", async () => {
  const { default: worker } = await import("../src/index");
  const { createScheduledController } = await import("cloudflare:test");
  const due = Math.floor(Date.now() / 1000);
  await createLink(env.DB, { ...target, alias: "elapsed", expires: due });
  await createLink(env.DB, { ...target, alias: "future", expires: due + 600 });
  await createLink(env.DB, { ...target, alias: "forever", expires: null });
  expect((await getLink(env.DB, "elapsed"))?.target_url).toBe(target.url);
  for (let i = 0; i < 2; i++) {
    await worker.scheduled(createScheduledController({ cron: "17 * * * *" }), env);
    expect(await getLink(env.DB, "elapsed")).toMatchObject({
      target_url: null, expires_at: due, revoked_at: null,
    });
    expect((await getLink(env.DB, "future"))?.target_url).toBe(target.url);
    expect((await getLink(env.DB, "forever"))?.target_url).toBe(target.url);
  }
  expect(await createLink(env.DB, { ...target, alias: "elapsed" })).toBeNull();
});
