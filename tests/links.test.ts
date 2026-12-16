import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, test } from "vitest";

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
