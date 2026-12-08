import { defineConfig } from "@playwright/test";

// Browser tests run against the production build, at the size of a small Android phone.
// They check flows and layout; they do not replace the check on a real phone.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:4173",
    browserName: "chromium",
    viewport: { width: 360, height: 728 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
    colorScheme: "dark",
    // No network other than the app itself: the app must work offline.
    serviceWorkers: "block",
  },
  webServer: {
    command: "npm run build && npm run preview",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
});
