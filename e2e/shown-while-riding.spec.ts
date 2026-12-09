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

/** One planned workout, "Tempo": 10 min Recovery, then 10 min Tempo. */
async function saveTempo(page: Page) {
  const dialog = page.getByRole("dialog");
  await mainNav(page).getByRole("button", { name: "Builder" }).tap();
  for (const zone of [/Recovery/, /Tempo/]) {
    await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
    await dialog.getByRole("button", { name: zone }).tap();
    await dialog.getByRole("button", { name: "Add block", exact: true }).tap();
    await expect(dialog).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Save workout" }).tap();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Tempo");
  await dialog.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText("Saved · Tempo is in Planned");
}

async function startTempo(page: Page) {
  await mainNav(page).getByRole("button", { name: "Ride" }).tap();
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await page
    .getByRole("list", { name: "Recent planned workouts" })
    .getByRole("button", { name: /Tempo/ })
    .tap();
  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(page.getByText("Block ends in")).toBeVisible();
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
  // Profile's sheet has a section for each kind of ride.
  await sheet(page)
    .getByRole("region", { name: "Free ride" })
    .getByRole("switch", { name: "Cadence" })
    .tap();
  await sheet(page).getByRole("button", { name: "Close" }).tap();

  await page.reload();
  await mainNav(page).getByRole("button", { name: "Profile" }).tap();
  await expect(page.getByRole("button", { name: /Shown while riding/ })).toContainText(
    "Free ride 2 of 4 · planned ride 4 of 4",
  );

  await startRide(page);
  await expect(shown(page, "Heart rate")).toBeVisible();
  await expect(shown(page, "Cadence")).toHaveCount(0);
});

test("in plan mode the sliders icon offers a planned ride's values; a choice applies at once", async ({
  page,
}) => {
  await openApp(page);
  await saveTempo(page);
  await startTempo(page);
  await expect(shown(page, "Workout left")).toBeVisible();
  await expect(shown(page, "In block")).toHaveCount(0);

  await page.getByRole("button", { name: "Shown while riding" }).tap();
  await expect(sheet(page)).toContainText("Power and Block ends in are always shown");
  await expect(sheet(page).getByRole("switch", { name: "Average power in zone" })).toHaveCount(0);
  await expect(sheet(page).getByRole("status")).toContainText("4 of 4 chosen");
  await sheet(page).getByRole("switch", { name: "Time left in workout" }).tap();
  await sheet(page).getByRole("switch", { name: "Time in current block" }).tap();
  await expect(sheet(page).getByRole("status")).toContainText("4 of 4 chosen");
  await sheet(page).getByRole("button", { name: "Close" }).tap();

  await expect(shown(page, "Workout left")).toHaveCount(0);
  await expect(shown(page, "In block")).toBeVisible();
});
