import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], maxWorkers: 2 },
  plugins: [cloudflareTest({
    wrangler: { configPath: "wrangler.example.jsonc" },
    miniflare: { bindings: { MIGRATIONS: await readD1Migrations("migrations") } },
  })],
});
