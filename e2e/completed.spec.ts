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

const freeRide = recordedRide(
  [
    {
      seconds: 10 * 60,
      watts: 120,
      heartRate: 115,
      cadence: 86,
      target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
    },
    {
      seconds: 15 * 60,
      watts: 140,
      heartRate: 128,
      cadence: 88,
      target: { watts: 140, label: "Z2" },
    },
    { seconds: 2 * 60, watts: 0, state: "paused" },
    {
      seconds: 5 * 60,
      watts: 170,
      heartRate: 141,
      cadence: 91,
      target: { watts: 170, label: "Z3" },
    },
  ],
  { startedWallMs: at(6, 9), ftp: 205, name: "Free ride" },
);

async function openFreeRide(page: Page) {
  // Only on the first load: a reload keeps what the test changed.
  await page.addInitScript(
    ([key, text]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(key, text);
    },
    [STORE_KEY, JSON.stringify([freeRide])] as const,
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await page.getByRole("tab", { name: "Completed 1" }).tap();
  await completed(page)
    .getByRole("button", { name: /Free ride/ })
    .tap();
  await expect(page.getByRole("heading", { level: 1, name: "Free ride" })).toBeVisible();
}

test("a row opens the ride: summary, three charts, segments and time in zones", async ({
  page,
}) => {
  await openFreeRide(page);
  await expect(page.getByText("Ridden at FTP 205 W · Simulated trainer")).toBeVisible();
  const summary = page.getByRole("region", { name: "Summary" });
  await expect(summary.getByRole("term")).toHaveCount(7);
  await expect(summary).toContainText("30:00");
  for (const chart of [/^Power:/, /^Heart rate over time/, /^Cadence over time/]) {
    await expect(page.getByRole("img", { name: chart })).toBeVisible();
  }
  const segments = page.getByRole("table", { name: "Segments" }).getByRole("row");
  await expect(segments).toHaveCount(4);
  await expect(segments.nth(1)).toContainText("Warm-up");
  await expect(segments.nth(1)).toContainText("target 92→154");
  await expect(segments.nth(2)).toContainText("Endurance");
  await expect(segments.nth(3)).toContainText("Tempo");
  await expect(page.getByRole("region", { name: "Time in zones" })).toContainText(
    "From 3-second power.",
  );
  // Nothing is wider than the phone, and the bottom bar is not shown over the view.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await expect(page.getByRole("navigation")).toHaveCount(0);

  // Back to the list, on the ride's row.
  await page.getByRole("button", { name: /Workouts/ }).tap();
  await expect(completed(page).getByRole("button", { name: /Free ride/ })).toBeFocused();
});

test("Rename keeps the new name after the app is opened again", async ({ page }) => {
  await openFreeRide(page);
  await page.getByRole("button", { name: "More actions for this ride" }).tap();
  await page.getByRole("button", { name: /Rename/ }).tap();
  await page.getByRole("textbox", { name: "Name" }).fill("Sunday hills");
  await page.getByRole("button", { name: "Save" }).tap();
  await expect(page.getByRole("heading", { level: 1, name: "Sunday hills" })).toBeVisible();

  await page.reload();
  await page.getByRole("tab", { name: "Completed 1" }).tap();
  await expect(completed(page).getByRole("listitem")).toHaveText(/Sunday hills/);
});

test("Delete ride asks first; after the last one the Empty state is back", async ({ page }) => {
  await openFreeRide(page);
  await page.getByRole("button", { name: "More actions for this ride" }).tap();
  await page.getByRole("button", { name: /Delete ride/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Delete this ride?" });
  await expect(sheet).toContainText("is removed from Completed");
  await sheet.getByRole("button", { name: "Delete" }).tap();
  await expect(page.getByRole("heading", { name: "No completed rides yet" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Completed 0" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
