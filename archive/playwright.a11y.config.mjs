import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/accessibility",
  testMatch: "**/*.spec.mjs",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4179", browserName: "chromium", headless: true },
  webServer: {
    command: "node scripts/serve-build.mjs",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
