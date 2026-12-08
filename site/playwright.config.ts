import { defineConfig } from "@playwright/test";

// Browser checks of the product page (site/), separate from the app's tests in e2e/.
// Run from the repository root: npx playwright test -c site/playwright.config.ts
// Port 4311: the app uses 5173 and 4173, and 4310 is the site's manual preview.
export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:4311",
    browserName: "chromium",
    colorScheme: "dark",
    serviceWorkers: "block",
  },
  webServer: {
    command: "node build.mjs --serve 4311",
    url: "http://localhost:4311",
    reuseExistingServer: !process.env.CI,
  },
});
