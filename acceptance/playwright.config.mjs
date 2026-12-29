import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "home.pw.mjs",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: "list",
  outputDir: "../test-results",
  use: {
    baseURL: "http://127.0.0.1:4178",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Use the fixture config to replace live data-connected modules.
    // Playwright resolves webServer commands from this config's directory.
    command: "npx vite --config vite.config.mjs --host 127.0.0.1 --port 4178 --strictPort",
    url: "http://127.0.0.1:4178/acceptance/index.html",
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
