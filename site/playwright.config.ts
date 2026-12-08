import { defineConfig } from "@playwright/test";

// Browser checks of the product page (site/), separate from the app's tests in e2e/.
// Run from the repository root: npx playwright test -c site/playwright.config.ts
//
// The checks never use site/config.json: they build the pages from two sample settings in
// tests/fixtures/, one per download phase, into tests/dist/, and serve each on its own port.
// Ports 4311 and 4312: the app uses 5173 and 4173, and 4310 is the site's manual preview.
const phases = [
  { name: "closed-test", port: 4311 },
  { name: "release", port: 4312 },
];

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  use: {
    browserName: "chromium",
    colorScheme: "dark",
    serviceWorkers: "block",
  },
  projects: phases.map(({ name, port }) => ({
    name,
    use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: phases.map(({ name, port }) => ({
    command: `node build.mjs --config tests/fixtures/${name}.json --out tests/dist/${name} --serve ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
  })),
});
