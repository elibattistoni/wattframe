import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const planned = (page: Page) => page.getByRole("list", { name: "Planned workouts" });
const rows = (page: Page) => planned(page).getByRole("listitem");
const chips = (page: Page) => page.getByRole("group", { name: "Filter by category" });
const sortButton = (page: Page) => page.getByRole("button", { name: /^Sort: / });

async function boxOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return box;
}

async function addBlock(page: Page, zone: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await sheet(page).getByRole("button", { name: zone }).tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

async function saveWorkout(page: Page, name: string, zones: RegExp[]) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Builder" })
    .tap();
  for (const zone of zones) await addBlock(page, zone);
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill(name);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText(`Saved · ${name} is in Planned`);
}

/** A rider with an FTP of 205 W and two planned workouts: Tempo, then a newer Anaerobic. */
async function openWithWorkouts(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await saveWorkout(page, "Tempo ride", [/Recovery/, /Tempo/, /Recovery/]);
  await saveWorkout(page, "All out", [/Recovery/, /Anaerobic/, /Recovery/]);
  await expect(rows(page)).toHaveCount(2);
}

test("the chips filter the list and the Sort sheet re-sorts it, then closes", async ({ page }) => {
  await openWithWorkouts(page);
  await expect(rows(page).nth(0)).toContainText("All out");

  await chips(page).getByRole("button", { name: "Tempo" }).tap();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).nth(0)).toContainText("Tempo ride");
  await chips(page).getByRole("button", { name: "All", exact: true }).tap();
  await expect(rows(page)).toHaveCount(2);

  await sortButton(page).tap();
  await expect(sheet(page).getByRole("heading", { name: "Sort" })).toBeVisible();
  await sheet(page).getByText("Oldest first").tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(rows(page).nth(0)).toContainText("Tempo ride");
  await expect(sortButton(page)).toHaveText("Oldest");
  // The focus comes back to the button that opened the sheet.
  await expect(sortButton(page)).toBeFocused();
});

test("the chips scroll sideways and the Sort button stays on a small phone", async ({ page }) => {
  await openWithWorkouts(page);
  const width = page.viewportSize()?.width ?? 0;

  const group = chips(page);
  const overflows = await group.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(overflows).toBe(true);
  // The Sort button is whole on the screen, right of the chips, and big enough to tap.
  const sort = await boxOf(sortButton(page));
  const groupBox = await boxOf(group);
  expect(sort.x + sort.width).toBeLessThanOrEqual(width);
  expect(sort.x).toBeGreaterThanOrEqual(groupBox.x + groupBox.width);
  expect(sort.height).toBeGreaterThanOrEqual(44);

  // The last chip can be scrolled to and tapped.
  const anaerobic = group.getByRole("button", { name: "Anaerobic" });
  await anaerobic.scrollIntoViewIfNeeded();
  await anaerobic.tap();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).nth(0)).toContainText("All out");

  // The chip row sits above the list.
  const firstRow = await boxOf(rows(page).nth(0));
  expect(groupBox.y + groupBox.height).toBeLessThanOrEqual(firstRow.y);
});

/** How far a chip's right edge is from where the fade begins: 0 or less is clear of it. */
async function intoFade(page: Page, name: string) {
  const strip = await boxOf(chips(page));
  const chip = await boxOf(chips(page).getByRole("button", { name, exact: true }));
  return chip.x + chip.width - (strip.x + strip.width - 44);
}

test("on a keyboard the arrows move the tick and Enter takes it", async ({ page }) => {
  await openWithWorkouts(page);
  await sortButton(page).tap();
  const newest = sheet(page).getByRole("radio", { name: "Newest first" });
  await newest.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  // Still open: nothing is taken yet, and the list is as it was.
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByRole("radio", { name: "Name A–Z" })).toBeChecked();
  await expect(sortButton(page)).toHaveText("Newest");

  await page.keyboard.press("Enter");
  await expect(sheet(page)).toHaveCount(0);
  await expect(sortButton(page)).toHaveText("A–Z");
  await expect(rows(page).nth(0)).toContainText("All out");
  await expect(sortButton(page)).toBeFocused();

  // Space takes the ticked order as well.
  await page.keyboard.press("Enter");
  await sheet(page).getByRole("radio", { name: "Name A–Z" }).focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await expect(sheet(page)).toHaveCount(0);
  await expect(sortButton(page)).toHaveText("Oldest");
});

test("a chip reached with Tab, and the last one, come clear of the fade", async ({ page }) => {
  await openWithWorkouts(page);
  await chips(page).getByRole("button", { name: "Endurance" }).focus();
  await page.keyboard.press("Tab");
  await expect(chips(page).getByRole("button", { name: "Tempo" })).toBeFocused();
  expect(await intoFade(page, "Tempo")).toBeLessThanOrEqual(0.5);

  // Scrolled to the end, under the widest Sort label, the last chip is whole.
  await chips(page).evaluate((element) => (element.scrollLeft = element.scrollWidth));
  expect(await intoFade(page, "Anaerobic")).toBeLessThanOrEqual(0.5);
});

test("back on the list, the chip that is on is in sight", async ({ page }) => {
  await openWithWorkouts(page);
  const anaerobic = chips(page).getByRole("button", { name: "Anaerobic" });
  await anaerobic.scrollIntoViewIfNeeded();
  await anaerobic.tap();
  const bar = page.getByRole("navigation", { name: "Main" });
  await bar.getByRole("button", { name: "Profile" }).tap();
  await bar.getByRole("button", { name: "Workouts" }).tap();

  await expect(anaerobic).toHaveAttribute("aria-pressed", "true");
  expect(await intoFade(page, "Anaerobic")).toBeLessThanOrEqual(0.5);
  const strip = await boxOf(chips(page));
  expect((await boxOf(anaerobic)).x).toBeGreaterThanOrEqual(strip.x);
});
