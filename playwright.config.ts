import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:8791";
export default defineConfig({
  testDir: "./browser",
  outputDir: ".wrangler/browser-results",
  workers: 1,
  retries: 0,
  use: {
    baseURL, channel: "chrome", headless: true,
    permissions: ["clipboard-read", "clipboard-write"],
    viewport: { width: 1440, height: 900 }, locale: "pl-PL", timezoneId: "Europe/Warsaw",
  },
  webServer: {
    command: "node scripts/preview.mjs",
    url: baseURL + "/api/links",
    reuseExistingServer: false,
    timeout: 45_000,
  },
});
