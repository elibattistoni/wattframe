import { expect, test, type Page } from "@playwright/test";

// "Shown while riding": the sliders icon on the Ride view and "While riding" on Profile.
// The engine's stand-in runs the ride one second at a time (src/platform/engineStandIn.ts).

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Shown while riding" });
/** A label on the Ride view, not the sheet's switch of the same name. */
const shown = (page: Page, label: string) => page.locator("dt", { hasText: label });

async function openApp(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
}

async function startRide(page: Page) {
  await mainNav(page).getByRole("button", { name: "Ride" }).tap();
  // The Ride tab opens on Planned workout the first time.
  await page.getByRole("tab", { name: "Free ride" }).tap();
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
}

test("a value turned off leaves the Ride view at once; with four on, a fifth waits", async ({
  page,
}) => {
  await openApp(page);
  await startRide(page);
  await expect(shown(page, "Cadence")).toBeVisible();

  await page.getByRole("button", { name: "Shown while riding" }).tap();
  await expect(sheet(page).getByRole("status")).toHaveText("3 of 4 chosen");
  await sheet(page).getByRole("switch", { name: "Cadence" }).tap();
  await expect(sheet(page).getByRole("status")).toHaveText("2 of 4 chosen");
  await sheet(page).getByRole("button", { name: "Close" }).tap();
  await expect(shown(page, "Cadence")).toHaveCount(0);
  await expect(shown(page, "Heart rate")).toBeVisible();

  await page.getByRole("button", { name: "Shown while riding" }).tap();
  await sheet(page).getByRole("switch", { name: "Energy" }).tap();
  await sheet(page).getByRole("switch", { name: "Average power in zone" }).tap();
  await expect(sheet(page).getByRole("status")).toContainText("4 of 4 chosen");
  await expect(sheet(page).getByRole("switch", { name: "Cadence" })).toBeDisabled();
  await sheet(page).getByRole("switch", { name: "Heart rate" }).tap();
  await expect(sheet(page).getByRole("status")).toContainText("3 of 4 chosen");
  await expect(sheet(page).getByRole("switch", { name: "Cadence" })).toBeEnabled();
});

test("the choice is made in Profile, kept after the app is opened again, and shown on the ride", async ({
  page,
}) => {
  await openApp(page);
  await mainNav(page).getByRole("button", { name: "Profile" }).tap();
  await expect(page.getByRole("heading", { name: "While riding" })).toBeVisible();
  await page.getByRole("button", { name: /Shown while riding/ }).tap();
  await sheet(page).getByRole("switch", { name: "Cadence" }).tap();
  await sheet(page).getByRole("button", { name: "Close" }).tap();

  await page.reload();
  await mainNav(page).getByRole("button", { name: "Profile" }).tap();
  await expect(page.getByRole("button", { name: /Shown while riding/ })).toContainText(
    "2 of 4 chosen",
  );

  await startRide(page);
  await expect(shown(page, "Heart rate")).toBeVisible();
  await expect(shown(page, "Cadence")).toHaveCount(0);
});
