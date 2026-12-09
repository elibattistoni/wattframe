import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const planned = (page: Page) => page.getByRole("list", { name: "Planned workouts" });
const rows = (page: Page) => planned(page).getByRole("listitem");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const more = (page: Page) => page.getByRole("button", { name: "More actions for this workout" });
const backLink = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Workouts" });

/** Where a control is on the screen. */
async function boxOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return box;
}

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

/** Builds blocks in these zones and saves them under a name: the list opens. */
async function saveWorkout(page: Page, name: string, zones: RegExp[]) {
  await goTo(page, "Builder");
  for (const zone of zones) await addBlock(page, zone);
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill(name);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText(`Saved · ${name} is in Planned`);
}

/** A rider with an FTP of 205 W and two planned workouts: Tempo, then Threshold on top. */
async function openWithWorkouts(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await saveWorkout(page, "Tempo", [/Recovery/, /Tempo/, /Recovery/]);
  await saveWorkout(page, "Threshold", [/Recovery/, /Threshold/, /Threshold/, /Recovery/]);
  await expect(rows(page)).toHaveCount(2);
}

/** Opens a workout's view from its row. */
async function open(page: Page, name: string) {
  await rows(page).filter({ hasText: name }).getByRole("button").tap();
  await expect(title(page)).toHaveText(name);
}

/** Opens the "⋯" sheet and taps one of its actions. */
async function action(page: Page, name: RegExp) {
  await more(page).tap();
  await sheet(page).getByRole("button", { name }).tap();
}

test("a row opens its workout, and ‹ Workouts and system back return to the row", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await open(page, "Tempo");

  // The view fills the screen: no bottom bar, Start workout at the bottom.
  await expect(bottomBar(page)).toHaveCount(0);
  await expect(page.getByText(/^Tempo · 30 min · FTP 205 W$/)).toBeVisible();
  await expect(page.getByText(/^Created \d{1,2} [A-Z][a-z]{2}$/)).toBeVisible();
  await expect(page.getByRole("img", { name: /^Workout profile: 3 blocks, 30:00/ })).toBeVisible();
  const zones = page.getByRole("region", { name: "Time in zones" }).getByRole("listitem");
  await expect(zones).toHaveText([/Tempo\s*10:00\s*33%/, /Recovery\s*20:00\s*67%/]);
  const blocks = page.getByRole("region", { name: "Blocks" }).getByRole("listitem");
  await expect(blocks).toHaveText([
    /Recovery\s*10:00 · \d+ W/,
    /Tempo\s*10:00 · \d+ W/,
    /Recovery\s*10:00 · \d+ W/,
  ]);
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();

  // ‹ Workouts: the list, with the focus on the row the workout was opened from.
  await backLink(page).tap();
  await expect(bottomBar(page)).toBeVisible();
  await expect(rows(page).filter({ hasText: "Tempo" }).getByRole("button")).toBeFocused();

  // In a browser the Escape key stands in for Android's system back.
  await open(page, "Tempo");
  await page.keyboard.press("Escape");
  await expect(bottomBar(page)).toBeVisible();
  await expect(rows(page).filter({ hasText: "Tempo" }).getByRole("button")).toBeFocused();
});

test("Rename changes the name everywhere; Delete asks, then removes it", async ({ page }) => {
  await openWithWorkouts(page);
  await open(page, "Tempo");

  await action(page, /^Rename/);
  const name = sheet(page).getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("Tempo");
  await name.fill("Tuesday tempo");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("Tuesday tempo");

  // Cancel keeps it; Delete removes it and returns to the list.
  await action(page, /^Delete/);
  await expect(sheet(page).getByRole("heading")).toHaveText("Delete “Tuesday tempo”?");
  await sheet(page).getByRole("button", { name: "Cancel" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await action(page, /^Delete/);
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(bottomBar(page)).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Threshold");

  // Still so after a restart.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Threshold");
});

test("Edit, then Update the original: the view opens again with the new blocks", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await open(page, "Tempo");
  await action(page, /^Edit/);

  await expect(bottomBar(page)).toBeVisible();
  await expect(page.getByText("Editing", { exact: true })).toBeVisible();
  await expect(title(page)).toHaveText("Tempo");
  await addBlock(page, /Endurance/);
  await page.getByRole("button", { name: "Save workout" }).tap();

  await expect(sheet(page).getByRole("heading", { name: "Save changes" })).toBeVisible();
  await expect(sheet(page).getByRole("radio", { name: /^Update the original/ })).toBeChecked();
  // The keyboard stays down: the sheet, not the name, has the focus.
  await expect(sheet(page).getByRole("textbox", { name: "Name" })).not.toBeFocused();
  await sheet(page).getByRole("button", { name: "Update", exact: true }).tap();

  await expect(title(page)).toHaveText("Tempo");
  await expect(page.getByText(/^Tempo · 40 min · FTP 205 W$/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Blocks" }).getByRole("listitem")).toHaveCount(4);

  // The Builder is empty again, and the list still has two workouts, Tempo in its place.
  await backLink(page).tap();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1)).toContainText("Tempo");
  await goTo(page, "Builder");
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();
  await expect(page.getByText("Editing", { exact: true })).toHaveCount(0);
});

test("Edit, then Save as a new workout: the list has the copy and the original", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await open(page, "Tempo");
  await action(page, /^Edit/);
  await addBlock(page, /Endurance/);
  await page.getByRole("button", { name: "Save workout" }).tap();

  await sheet(page)
    .getByRole("radio", { name: /^Save as a new workout/ })
    .check();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Tempo long");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  await expect(page.getByRole("status")).toHaveText("Saved · Tempo long is in Planned");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("Tempo long");
  await expect(rows(page).first()).toContainText("40 min");
  // Newest first: the copy, Threshold, then the original as it was.
  await expect(rows(page).nth(2)).toContainText("Tempo");
  await expect(rows(page).nth(2)).toContainText("30 min");
  await goTo(page, "Builder");
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();
});

test("Cancel edit without changes returns to the workout; Start workout opens Ride", async ({
  page,
}) => {
  await openWithWorkouts(page);
  await open(page, "Threshold");
  await action(page, /^Edit/);
  await page.getByRole("button", { name: "Cancel edit" }).tap();

  await expect(title(page)).toHaveText("Threshold");
  await expect(bottomBar(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(bottomBar(page).getByRole("button", { name: "Ride" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("the view fits a small phone, and Start workout stays at the bottom as it scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openWithWorkouts(page);
  await open(page, "Threshold");

  // Nothing runs off the side, the graph's last label included.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const graph = await boxOf(page.getByRole("img", { name: /^Workout profile/ }));
  const end = await boxOf(page.getByRole("img", { name: /^Workout profile/ }).getByText("40 min"));
  expect(end.x + end.width).toBeLessThanOrEqual(graph.x + graph.width);

  // Start workout sits on the bottom edge, before and after scrolling to the last block.
  const start = page.getByRole("button", { name: "Start workout" });
  const before = await boxOf(start);
  expect(Math.round(before.y + before.height)).toBe(568 - 24);
  expect(before.height).toBe(52);
  const lastBlock = page.getByRole("region", { name: "Blocks" }).getByRole("listitem").last();
  await lastBlock.scrollIntoViewIfNeeded();
  const after = await boxOf(start);
  expect(after.y).toBe(before.y);
  // The last block shows above the footer, not under it.
  const block = await boxOf(lastBlock);
  expect(block.y + block.height).toBeLessThanOrEqual(after.y - 12);
});
