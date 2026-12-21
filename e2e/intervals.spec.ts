import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const blocks = (page: Page) => page.getByRole("button", { name: /^Block \d+ of \d+:/ });
const slot = (page: Page) => page.getByRole("button", { name: "Add block after the last one" });
const field = (page: Page, name: string) => sheet(page).getByRole("textbox", { name });

async function boxOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return box;
}

async function settled(page: Page) {
  await sheet(page)
    .locator("section")
    .evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
}

/**
 * Types in a field as a rider does: a tap selects the whole value a frame later, the typing
 * replaces it, and the keyboard's done key takes it.
 */
async function type(page: Page, name: string, text: string) {
  await typeOnly(page, name, text);
  await page.keyboard.press("Enter");
}

/** The same without the done key: the value is taken when the field is left. */
async function typeOnly(page: Page, name: string, text: string) {
  const input = field(page, name);
  await input.tap();
  await expect
    .poll(() =>
      input.evaluate(
        (element: HTMLInputElement) =>
          element.value !== "" &&
          element.selectionStart === 0 &&
          element.selectionEnd === element.value.length,
      ),
    )
    .toBe(true);
  await page.keyboard.type(text);
}

/** Opens the Builder as a rider with an FTP of 205 W. */
async function openBuilder(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Builder" })
    .tap();
  await expect(page.getByRole("heading", { level: 1, name: "New workout" })).toBeVisible();
}

test("the canvas's Sweet Spot 3×12 is built, saved and shown as Threshold · 66 min", async ({
  page,
}) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Warm-up/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  await expect(sheet(page)).toHaveCount(0);

  await slot(page).tap();
  await settled(page);
  // The Intervals tile is in reach without scrolling, between the zones and the cool-down.
  const tile = await boxOf(sheet(page).getByRole("button", { name: /^Intervals/ }));
  expect(tile.height).toBeGreaterThanOrEqual(44);
  expect(tile.y + tile.height).toBeLessThanOrEqual(728);
  await sheet(page)
    .getByRole("button", { name: /^Intervals/ })
    .tap();
  await expect(sheet(page).getByRole("heading", { name: "Intervals" })).toBeVisible();
  await expect(sheet(page).getByText("30:00 total")).toBeVisible();

  await type(page, "Step 1 power in watts", "189");
  await type(page, "Step 1 duration", "12");
  await sheet(page)
    .getByRole("button", { name: /^Step 2 of 2: / })
    .tap();
  await type(page, "Step 2 power in watts", "103");
  await type(page, "Step 2 duration", "4");
  await type(page, "Number of repeats", "3");
  await expect(sheet(page).getByText("48:00 total")).toBeVisible();
  await expect(
    sheet(page).getByRole("img", {
      name: "Preview: 3 rounds of 12:00 at 189 watts and 4:00 at 103 watts",
    }),
  ).toBeVisible();

  // Every control can be reached and is big enough to tap; the sheet scrolls if it must.
  for (const name of [
    "Decrease step 2 power by 5 watts",
    "Increase step 2 duration by 15 seconds",
    "More repeats",
    "Add intervals",
  ]) {
    const control = sheet(page).getByRole("button", { name });
    await control.scrollIntoViewIfNeeded();
    const box = await boxOf(control);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(728);
  }
  await sheet(page).getByRole("button", { name: "Add intervals" }).tap();
  await expect(sheet(page)).toHaveCount(0);

  await slot(page).tap();
  await sheet(page)
    .getByRole("button", { name: /^Cool-down/ })
    .tap();
  await type(page, "Duration", "8");
  await sheet(page).getByRole("button", { name: "Add cool-down" }).tap();
  await expect(sheet(page)).toHaveCount(0);

  await expect(blocks(page).nth(1)).toHaveAccessibleName(
    "Block 2 of 3: Intervals, 3 rounds of 12:00 at 189 W and 4:00 at 103 W, 48:00",
  );
  const group = page
    .getByRole("region", { name: "Workout graph" })
    .locator("g[data-intervals='3']");
  await expect(group.locator("rect[data-zone]")).toHaveCount(6);
  await expect(group.locator("text")).toHaveText("Intervals · 3 rounds");
  await expect(page.getByText("Total 1:06:00")).toBeVisible();

  await page.getByRole("button", { name: "Save workout" }).tap();
  await expect(sheet(page).getByRole("textbox")).toHaveValue("3×12′ Threshold");
  await sheet(page).getByRole("textbox").fill("Sweet Spot 3×12");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  await page.getByRole("button", { name: /^Sweet Spot 3×12/ }).tap();
  await expect(page.getByText("Threshold · 66 min · FTP 205 W")).toBeVisible();
  await expect(page.getByText("Intervals · 3 rounds")).toBeVisible();
  await expect(page.getByText("12:00 at 189 W")).toBeVisible();
  await expect(page.getByText("4:00 at 103 W")).toBeVisible();
  await expect(page.locator("g[data-intervals='3'] rect[data-zone]")).toHaveCount(6);
});

const pinned = (page: Page) => sheet(page).getByRole("button", { name: "Add intervals" });
const scrolls = (page: Page) =>
  sheet(page)
    .locator("section")
    .evaluate((element) => element.scrollHeight - element.clientHeight);

async function openIntervals(page: Page) {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Intervals/ })
    .tap();
  await settled(page);
}

test("a round of three steps is built, and the buttons stay at the bottom while it scrolls", async ({
  page,
}) => {
  await openIntervals(page);
  // Two steps fit a 360 × 728 screen without scrolling, as on the board.
  expect(await scrolls(page)).toBeLessThanOrEqual(0);
  const before = await boxOf(pinned(page));
  expect(728 - (before.y + before.height)).toBeCloseTo(28, 0);
  // They cover nothing: Repeats is whole above them.
  const repeats = await boxOf(field(page, "Number of repeats"));
  expect(repeats.y + repeats.height).toBeLessThan(before.y);

  await sheet(page).getByRole("button", { name: "Add step" }).tap();
  const card = sheet(page).getByRole("group", { name: "Step 3 of 3" });
  await expect(card).toBeFocused();
  expect(await scrolls(page)).toBeGreaterThan(0);
  // The new step is in view, clear of the buttons, which did not move.
  expect((await boxOf(pinned(page))).y).toBeCloseTo(before.y, 0);
  const box = await boxOf(card);
  expect(box.y + box.height).toBeLessThanOrEqual(before.y);

  for (const name of ["Move step 3 earlier", "Remove step 3", "Add step"]) {
    const control = await boxOf(sheet(page).getByRole("button", { name }));
    expect(control.height).toBeGreaterThanOrEqual(44);
  }
  await sheet(page).getByRole("button", { name: "Move step 3 earlier" }).tap();
  await type(page, "Step 2 power in watts", "190");
  await type(page, "Step 2 duration", "2");
  await expect(
    sheet(page).getByRole("img", {
      name: "Preview: 5 rounds of 3:00 at 230 watts, 2:00 at 190 watts and 3:00 at 105 watts",
    }),
  ).toBeVisible();
  await pinned(page).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Workout graph" })
      .locator("g[data-intervals='5'] rect[data-zone]"),
  ).toHaveCount(15);
});

test("with the keyboard open the field being typed in stays clear of the buttons", async ({
  page,
}) => {
  await openIntervals(page);
  // The Android keyboard makes the web view shorter.
  await page.setViewportSize({ width: 360, height: 420 });
  for (const name of ["Step 1 power in watts", "Step 1 duration", "Number of repeats"]) {
    await field(page, name).focus();
    const input = await boxOf(field(page, name));
    const button = await boxOf(pinned(page));
    expect(input.y + input.height).toBeLessThanOrEqual(button.y);
    expect(button.y + button.height).toBeLessThanOrEqual(420);
  }
});

test("a value typed without the done key is taken by a tap on another control", async ({
  page,
}) => {
  await openIntervals(page);
  await typeOnly(page, "Step 1 duration", "4");
  await sheet(page).getByRole("button", { name: "Move step 1 later" }).tap();
  await expect(field(page, "Step 2 duration")).toHaveValue("4:00");
  await typeOnly(page, "Step 2 power in watts", "190");
  await sheet(page).getByRole("button", { name: "Add step" }).tap();
  await expect(field(page, "Step 3 power in watts")).toHaveValue("190 W");
  await typeOnly(page, "Step 3 duration", "2");
  await pinned(page).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page).first()).toHaveAccessibleName(
    /5 rounds of 3:00 at 105 W, 4:00 at 190 W and 2:00 at 190 W/,
  );
});

test("the message about a round over 3 hours never covers the step being edited", async ({
  page,
}) => {
  await openIntervals(page);
  await type(page, "Step 1 duration", "60");
  await sheet(page)
    .getByRole("button", { name: /^Step 2 of 2: / })
    .tap();
  await type(page, "Step 2 duration", "60");
  await sheet(page).getByRole("button", { name: "Add step" }).tap();
  await sheet(page).getByRole("button", { name: "Add step" }).tap();
  const alert = sheet(page).getByRole("alert");
  const clear = async (number: number) => {
    const input = await boxOf(field(page, `Step ${number} duration`));
    expect(input.y + input.height).toBeLessThanOrEqual((await boxOf(alert)).y);
  };
  await expect(alert).toBeVisible();
  await clear(4);
  // It also comes and goes while a duration changes.
  await type(page, "Step 4 duration", "0:15");
  await type(page, "Step 4 duration", "30");
  await expect(alert).toBeVisible();
  await clear(4);
  await sheet(page)
    .getByRole("button", { name: /^Step 3 of 4: / })
    .tap();
  await clear(3);
  await expect(pinned(page)).toBeDisabled();
});

test("on a 320 px wide screen nothing of a step is cut off", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openIntervals(page);
  await sheet(page).getByRole("button", { name: "Add step" }).tap();
  expect(
    await sheet(page)
      .locator("section")
      .evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBe(0);
  for (const row of await sheet(page)
    .getByRole("button", { name: /^Step \d of 3: / })
    .all()) {
    expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});
