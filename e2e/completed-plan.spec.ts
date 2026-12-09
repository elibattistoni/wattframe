import { expect, test, type Page } from "@playwright/test";
import { STORE_KEY } from "../src/platform/engineStandIn";
import { recordedRide } from "../src/test/recordedRide";

// The Completed workout view in plan mode, "Ride again" and "Save as planned workout"
// (R0.2 slice 14).

const sheet = (page: Page) => page.getByRole("dialog");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const chosen = (page: Page) => page.getByRole("region", { name: "Selected workout" });
const startWorkout = (page: Page) => page.getByRole("button", { name: "Start workout" });
const rideAgain = (page: Page) => page.getByRole("button", { name: "Ride again" });
const blocks = (page: Page) => page.getByRole("table", { name: "Blocks" }).getByRole("row");
const moreActions = (page: Page) =>
  page.getByRole("button", { name: "More actions for this ride" });

async function goTo(page: Page, name: string) {
  await bottomBar(page).getByRole("button", { name }).tap();
}

async function setFtp(page: Page) {
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
}

/** Adds a block in a zone to the Builder, with the values the sheet starts from (10 min). */
async function addBlock(page: Page, zone: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await sheet(page).getByRole("button", { name: zone }).tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

/** A planned workout "Tempo" (Recovery, Tempo, Recovery: 30 min), ridden to its end. */
async function rideTempo(page: Page) {
  await page.clock.install();
  await page.goto("/");
  await setFtp(page);
  await goTo(page, "Builder");
  for (const zone of [/Recovery/, /Tempo/, /Recovery/]) await addBlock(page, zone);
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Tempo");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  await startWorkout(page).tap();
  await startWorkout(page).tap();
  await expect(page.getByText("Block 1 of 3")).toBeVisible();
  await page.clock.runFor("30:05");
  await expect(page.getByRole("heading", { level: 1, name: "Tempo" })).toBeVisible();
}

test("a planned workout that ends opens with its blocks, the message and Ride again", async ({
  page,
}) => {
  await rideTempo(page);
  await expect(page.getByRole("status").filter({ hasText: "Workout complete" })).toHaveText(
    "Workout complete · saved in Completed",
  );
  await expect(blocks(page)).toHaveCount(4);
  await expect(blocks(page).nth(1)).toContainText("Recovery10:00");
  await expect(blocks(page).nth(2)).toContainText("Tempo10:00");
  await expect(blocks(page).nth(2)).toContainText(/target \d+/);
  // The last block too: the ride's recorded end, not its last row, ends it.
  await expect(blocks(page).nth(3)).toContainText("Recovery10:00");
  await expect(page.getByRole("table", { name: "Segments" })).toHaveCount(0);
  await expect(rideAgain(page)).toBeInViewport({ ratio: 1 });
  await expect(bottomBar(page)).toHaveCount(0);

  // The planned workout it came from is still there: "Open planned workout" opens it.
  await moreActions(page).tap();
  await expect(sheet(page).getByRole("button", { name: /Save as planned workout/ })).toHaveCount(0);
  await sheet(page)
    .getByRole("button", { name: /Open planned workout/ })
    .tap();
  await expect(page.getByRole("heading", { level: 1, name: "Tempo" })).toBeVisible();
  await expect(startWorkout(page)).toBeVisible();
});

test("Ride again rides the same structure in plan mode", async ({ page }) => {
  await rideTempo(page);
  await rideAgain(page).tap();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Planned workout");
  await expect(chosen(page).getByRole("heading")).toHaveText("Tempo");
  await expect(chosen(page)).toContainText("30 min · FTP 205 W");
  await startWorkout(page).tap();
  await expect(page.getByText("Block 1 of 3")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Workout blocks" }).getByRole("listitem"),
  ).toHaveCount(3);
});

test("after its planned workout is deleted, a ride offers Save as planned workout", async ({
  page,
}) => {
  await rideTempo(page);
  await moreActions(page).tap();
  await sheet(page)
    .getByRole("button", { name: /Open planned workout/ })
    .tap();
  await page.getByRole("button", { name: "More actions for this workout" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).tap();

  await page.getByRole("tab", { name: /^Completed/ }).tap();
  await page
    .getByRole("list", { name: "Completed workouts" })
    .getByRole("button", { name: /Tempo/ })
    .tap();
  await moreActions(page).tap();
  await expect(sheet(page).getByRole("button", { name: /Open planned workout/ })).toHaveCount(0);
  await expect(sheet(page)).toContainText("The plan was deleted. Opens a copy in the Builder");
  await sheet(page)
    .getByRole("button", { name: /Save as planned workout/ })
    .tap();

  // The Builder, with the three blocks, as a new workout named after the ride.
  await expect(bottomBar(page).getByRole("button", { name: "Builder" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Save workout" }).tap();
  await expect(sheet(page).getByRole("textbox", { name: "Name" })).toHaveValue("Tempo");
  await expect(sheet(page).locator("dl")).toHaveText("Duration30:00Blocks3FTP205 W");
});

// A free ride: a 10-minute warm-up, then Endurance and Tempo, with a 5 W step and a pause.
const freeRide = recordedRide(
  [
    {
      seconds: 10 * 60,
      watts: 120,
      target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
    },
    { seconds: 6 * 60, watts: 140, target: { watts: 140, label: "Z2" } },
    { seconds: 4 * 60, watts: 145, target: { watts: 145, label: "Z2" } },
    { seconds: 2 * 60, watts: 0, state: "paused" },
    { seconds: 5 * 60, watts: 170, target: { watts: 170, label: "Z3" } },
  ],
  { startedWallMs: new Date(2026, 11, 6, 9).getTime(), ftp: 205, name: "Free ride" },
);

test("Save as planned workout on a free ride opens its segments in the Builder as blocks", async ({
  page,
}) => {
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [
    STORE_KEY,
    JSON.stringify([freeRide]),
  ] as const);
  await page.goto("/");
  await setFtp(page);
  await page.getByRole("tab", { name: "Completed 1" }).tap();
  await page
    .getByRole("list", { name: "Completed workouts" })
    .getByRole("button", { name: /Free ride/ })
    .tap();
  await expect(rideAgain(page)).toBeVisible();
  await moreActions(page).tap();
  await expect(sheet(page)).toContainText("Opens its segments in the Builder as blocks");
  await sheet(page)
    .getByRole("button", { name: /Save as planned workout/ })
    .tap();

  // Warm-up, then 10 min at 140 W (6 min at 140 W and 4 at 145 W joined: 142 W, rounded to
  // 5 W), then 5 min at 170 W. The pause is no part of it.
  await expect(bottomBar(page).getByRole("button", { name: "Builder" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Save workout" }).tap();
  await expect(sheet(page).getByRole("textbox", { name: "Name" })).toHaveValue("Free ride");
  await expect(sheet(page).locator("dl")).toHaveText("Duration25:00Blocks3FTP205 W");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText("Saved · Free ride is in Planned");
});

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`at ${size.width} × ${size.height} the Completed view in plan mode keeps Ride again in reach and nothing runs off the side`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await rideTempo(page);
    await expect(rideAgain(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `test-results/completed-plan-${size.width}.png` });
    await page.getByRole("table", { name: "Blocks" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/completed-plan-blocks-${size.width}.png` });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    // At the bottom of the scroll, the message sits under the last section, not over it.
    // The view scrolls in its own box, not the page: to its bottom.
    await page.getByRole("heading", { level: 1 }).evaluate((element) => {
      for (let box = element.parentElement; box; box = box.parentElement) {
        if (box.scrollHeight > box.clientHeight + 1) box.scrollTop = box.scrollHeight;
      }
    });
    const zones = page.getByRole("region", { name: "Time in zones" });
    const message = page.getByRole("status").filter({ hasText: "Workout complete" });
    await expect(message).toBeInViewport({ ratio: 1 });
    await expect(async () => {
      const last = await zones.boundingBox();
      const over = await message.boundingBox();
      expect(last && over && last.y + last.height <= over.y).toBe(true);
    }).toPass();
    await page.screenshot({ path: `test-results/completed-plan-end-${size.width}.png` });
  });
}
