import { defineConfig } from "@playwright/test";

// Browser tests run against the production build, at the size of a small Android phone.
// They check flows and layout; they do not replace the check on a real phone.

// The port of the server under test. Another folder of this project may be running its own
// tests, or another server, on the usual port: E2E_PORT=4273 npm run e2e uses a free one.
const port = Number(process.env.E2E_PORT ?? 4173);
const url = `http://localhost:${port}`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: url,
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
    command: `npm run build && npx vite preview --port ${port} --strictPort`,
    url,
    reuseExistingServer: !process.env.CI,
  },
});
