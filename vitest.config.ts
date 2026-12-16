import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], maxWorkers: 2 },
  plugins: [cloudflareTest({
    wrangler: { configPath: "wrangler.example.jsonc" },
  })],
});
