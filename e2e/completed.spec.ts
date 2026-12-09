import { expect, test, type Page } from "@playwright/test";
import { STORE_KEY } from "../src/platform/engineStandIn";
import { recordedRide } from "../src/test/recordedRide";

// In a browser the engine is the stand-in: its recorded rides are in local storage. The
// tests put rides there before the app opens, as rides recorded earlier on the phone.

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

const rides = [
  recordedRide([{ seconds: 40 * 60, watts: 120 }], { startedWallMs: at(2, 18), name: "Easy spin" }),
  recordedRide(
    [
      { seconds: 10 * 60, watts: 160 },
      { seconds: 20 * 60, watts: 250 },
      { seconds: 5 * 60, watts: 150 },
      { seconds: 20 * 60, watts: 250 },
      { seconds: 10 * 60, watts: 130 },
    ],
    { startedWallMs: at(4, 7), name: "Threshold 2×20" },
  ),
];

const completed = (page: Page) => page.getByRole("list", { name: "Completed workouts" });

async function openWithRides(page: Page) {
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [
    STORE_KEY,
    JSON.stringify(rides),
  ] as const);
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
}

test("the Completed tab lists the recorded rides, newest first", async ({ page }) => {
  await openWithRides(page);
  await page.getByRole("tab", { name: "Completed 2" }).tap();

  const rows = completed(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  // Each ride keeps the FTP it was ridden at (250 W), not the rider's 205 W.
  await expect(rows.nth(0)).toHaveText(/Threshold 2×20\s*Threshold · 65 min\s*Fri 4 Dec/);
  await expect(rows.nth(1)).toHaveText(/Easy spin\s*Recovery · 40 min\s*Wed 2 Dec/);
  await expect(page.getByRole("heading", { name: "No completed rides yet" })).toHaveCount(0);

  // A row is as the Planned list draws it: the thumbnail, then the text, on one line.
  const thumb = rows.nth(0).locator("svg").first();
  await expect(thumb).toBeVisible();
  const row = await rows.nth(0).boundingBox();
  const thumbBox = await thumb.boundingBox();
  expect(
    row && thumbBox && thumbBox.y >= row.y && thumbBox.y + thumbBox.height <= row.y + row.height,
  ).toBe(true);
});

test("the rides are still listed after the app is opened again", async ({ page }) => {
  await openWithRides(page);
  await page.getByRole("tab", { name: "Completed 2" }).tap();
  await expect(completed(page).getByRole("listitem")).toHaveCount(2);

  await page.reload();
  await page.getByRole("tab", { name: "Completed 2" }).tap();
  await expect(completed(page).getByRole("listitem").first()).toHaveText(/Threshold 2×20/);
});
