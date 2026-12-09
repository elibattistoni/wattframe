import { expect, test, type Page } from "@playwright/test";

// The Ride ready view in plan mode and the Planned list in Pick mode (R0.2 slice 11).

const sheet = (page: Page) => page.getByRole("dialog");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const backToRide = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Ride" });
const chosen = (page: Page) => page.getByRole("region", { name: "Selected workout" });
const startWorkout = (page: Page) => page.getByRole("button", { name: "Start workout" });

async function goTo(page: Page, name: string) {
  await bottomBar(page).getByRole("button", { name }).tap();
}

/** Adds a block in a zone to the Builder, with the values the sheet starts from (10 min). */
async function addBlock(page: Page, zone: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await sheet(page).getByRole("button", { name: zone }).tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

async function saveWorkout(page: Page, name: string, zones: RegExp[]) {
  await goTo(page, "Builder");
  for (const zone of zones) await addBlock(page, zone);
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill(name);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText(`Saved · ${name} is in Planned`);
}

/** A rider with an FTP of 205 W and two planned workouts: Tempo, then Threshold. */
async function openWithWorkouts(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await saveWorkout(page, "Tempo", [/Recovery/, /Tempo/, /Recovery/]);
  await saveWorkout(page, "Threshold", [/Recovery/, /Threshold/, /Threshold/, /Recovery/]);
}

test("Start workout on a planned workout opens the Ride ready view with it and its graph", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  await startWorkout(page).tap();

  await expect(page.getByRole("tab", { selected: true })).toHaveText("Planned workout");
  await expect(chosen(page).getByRole("heading")).toHaveText("Tempo");
  await expect(chosen(page)).toContainText("30 min · FTP 205 W");
  await expect(chosen(page).getByRole("img", { name: /Workout profile/ })).toBeVisible();
  await expect(bottomBar(page).getByRole("button", { name: "Ride" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Riding a planned workout arrives in slice 12: Start says so and starts nothing.
  await startWorkout(page).tap();
  await expect(page.getByText("Riding a planned workout comes in the next version")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause" })).toHaveCount(0);
});

test("Pick another and back: a tap chooses, Ride and system back change nothing", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Planned workout" }).tap();

  // None chosen: Start is disabled and the recent workouts are offered, newest first.
  await expect(startWorkout(page)).toBeDisabled();
  const recent = page.getByRole("list", { name: "Recent planned workouts" }).getByRole("button");
  await expect(recent).toHaveCount(2);
  await expect(recent.first()).toContainText("Threshold");
  await recent.filter({ hasText: "Tempo" }).tap();
  await expect(chosen(page).getByRole("heading")).toHaveText("Tempo");

  await page.getByRole("button", { name: "Pick another" }).tap();
  await expect(page.getByRole("heading", { level: 1, name: "Choose a workout" })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Workouts" })).toHaveCount(0);
  await backToRide(page).tap();
  await expect(chosen(page).getByRole("heading")).toHaveText("Tempo");

  await page.getByRole("button", { name: "Pick another" }).tap();
  await page.keyboard.press("Escape");
  await expect(chosen(page).getByRole("heading")).toHaveText("Tempo");

  await page.getByRole("button", { name: "Pick another" }).tap();
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Threshold/ })
    .tap();
  await expect(chosen(page).getByRole("heading")).toHaveText("Threshold");
  await expect(startWorkout(page)).toBeEnabled();
});

/** 60 characters, the most a name can have, with nowhere to break. */
const LONG_NAME = "A".repeat(60);

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`at ${size.width} × ${size.height} the Planned workout tab has Start in reach and nothing runs off the side`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openWithWorkouts(page);
    // The longest name a workout can have, one word: the newest, so first in the list.
    await saveWorkout(page, LONG_NAME, [/Tempo/]);
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: "Planned workout" }).tap();
    await expect(startWorkout(page)).toBeInViewport({ ratio: 1 });

    await page
      .getByRole("list", { name: "Recent planned workouts" })
      .getByRole("button")
      .first()
      .tap();
    await expect(chosen(page)).toBeVisible();
    await expect(startWorkout(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Pick another" })).toBeInViewport({ ratio: 1 });
    // The name breaks rather than run out of its column, under Pick another.
    const spill = await chosen(page)
      .getByRole("heading")
      .evaluate((heading) => heading.scrollWidth - heading.clientWidth);
    expect(spill).toBe(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}
