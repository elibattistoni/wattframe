import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const blocks = (page: Page) => page.getByRole("button", { name: /^Block \d+ of \d+:/ });
const slot = (page: Page) => page.getByRole("button", { name: "Add block after the last one" });

/** Where a control is on the screen. */
async function boxOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return box;
}

/** Taps a field and waits until its value is selected, so that typing replaces it. */
async function tapToType(field: Locator) {
  await field.tap();
  await expect
    .poll(() =>
      field.evaluate(
        (input: HTMLInputElement) =>
          input.value !== "" &&
          input.selectionStart === 0 &&
          input.selectionEnd === input.value.length,
      ),
    )
    .toBe(true);
}

/** Opens the Builder as a rider with an FTP of 205 W. */
async function openBuilder(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goToBuilder(page);
}

async function goToBuilder(page: Page) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Builder" })
    .tap();
  await expect(page.getByRole("heading", { level: 1, name: "New workout" })).toBeVisible();
}

/** Adds a block in a zone with the values the sheet starts from. */
async function addBlock(page: Page, zone: RegExp) {
  await sheet(page).getByRole("button", { name: zone }).tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

test("a workout is built block by block and is still there after a restart", async ({ page }) => {
  await openBuilder(page);
  await expect(page.getByRole("group", { name: "Empty workout graph" })).toBeVisible();

  await page.getByRole("button", { name: "Add first block" }).tap();
  await expect(sheet(page).getByRole("heading", { name: "Add block" })).toBeVisible();
  await sheet(page)
    .getByRole("button", { name: /Endurance/ })
    .tap();
  await expect(sheet(page).getByRole("heading", { name: "Zone block" })).toBeVisible();
  await expect(sheet(page).getByText("New block · first block")).toBeVisible();
  await expect(sheet(page).getByRole("radio", { name: "Z2 Endurance" })).toBeChecked();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();

  await expect(blocks(page)).toHaveCount(1);
  await expect(page.getByText("Total 10:00")).toBeVisible();
  // The hint "Tap a block for options" is gone with the redesign (WF-61).
  await expect(page.getByText("Tap a block for options")).toHaveCount(0);
  // The slot that was tapped is gone: the focus is on the one that took its place.
  await expect(slot(page)).toBeFocused();

  await slot(page).tap();
  await addBlock(page, /VO2max/);
  await expect(blocks(page)).toHaveCount(2);
  // This slot is still there: the focus returns to it by itself.
  await expect(slot(page)).toBeFocused();

  await page.goto("/");
  await goToBuilder(page);
  await expect(blocks(page)).toHaveCount(2);
  await expect(blocks(page).first()).toHaveAccessibleName(
    "Block 1 of 2: Z2 Endurance, 135 W, 10:00",
  );
  await expect(blocks(page).last()).toHaveAccessibleName("Block 2 of 2: Z5 VO2max, 230 W, 10:00");
  await expect(page.getByText("Total 20:00")).toBeVisible();
});

test("the zone follows the power, stepped or typed with the keyboard", async ({ page }) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /Endurance/ })
    .tap();
  const power = sheet(page).getByRole("textbox", { name: "Power in watts" });
  const line = sheet(page).getByText(/% FTP/);

  // A tap in the field selects the value, so typing replaces it.
  await tapToType(power);
  await expect(power).toHaveValue("135");
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect(power).toHaveValue("150 W");
  await expect(power).not.toBeFocused();
  await expect(line).toHaveText("73% FTP · Z2 Endurance");
  // The done key took the value; it did not add the block.
  await expect(sheet(page).getByRole("heading", { name: "Zone block" })).toBeVisible();

  await sheet(page).getByRole("button", { name: "Increase power by 5 watts" }).tap();
  await expect(power).toHaveValue("155 W");
  await expect(line).toHaveText("76% FTP · now Z3 Tempo");
  await expect(sheet(page).getByRole("radio", { name: "Z3 Tempo" })).toBeChecked();

  // The zones are radio buttons: a tap on one jumps into it.
  await sheet(page).getByText("Z5", { exact: true }).tap();
  await expect(power).toHaveValue("230 W");
  await expect(line).toHaveText("112% FTP · Z5 VO2max");

  const duration = sheet(page).getByRole("textbox", { name: "Duration" });
  await tapToType(duration);
  await page.keyboard.type("7.30");
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();

  await expect(blocks(page)).toHaveAccessibleName("Block 1 of 1: Z5 VO2max, 230 W, 7:30");
});

test("a block is edited, deleted and put back, with the focus following", async ({ page }) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await addBlock(page, /Endurance/);
  await slot(page).tap();
  await addBlock(page, /Tempo/);
  await slot(page).tap();
  await addBlock(page, /Recovery/);

  await blocks(page).nth(1).tap();
  await expect(sheet(page).getByRole("heading", { name: "Block 2 of 3" })).toBeVisible();
  await sheet(page)
    .getByRole("button", { name: /^Edit block/ })
    .tap();
  await expect(sheet(page).getByText("Block 2 of 3 · zone block")).toBeVisible();
  await sheet(page).getByRole("button", { name: "Increase duration by 30 seconds" }).tap();
  await sheet(page).getByRole("button", { name: "Save changes" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page).nth(1)).toHaveAccessibleName("Block 2 of 3: Z3 Tempo, 170 W, 10:30");
  // The block that was tapped is still there: the focus returns to it.
  await expect(blocks(page).nth(1)).toBeFocused();

  await blocks(page).nth(1).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByRole("status")).toHaveText("Block deletedUndo");
  await expect(blocks(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();

  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(blocks(page)).toHaveCount(3);
  await expect(page.getByRole("status")).toHaveText("");
  await expect(blocks(page).nth(1)).toBeFocused();
  await expect(page.getByText("Total 30:30")).toBeVisible();
});

test("Clear asks first, and the emptied Builder stays empty after a restart", async ({ page }) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await addBlock(page, /Endurance/);

  await page.getByRole("button", { name: "Clear" }).tap();
  await expect(sheet(page).getByRole("heading", { name: "Clear this workout?" })).toBeVisible();
  await sheet(page).getByRole("button", { name: "Keep editing" }).tap();
  await expect(blocks(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Clear" })).toBeFocused();

  await page.getByRole("button", { name: "Clear" }).tap();
  await sheet(page).getByRole("button", { name: "Clear" }).tap();
  await expect(blocks(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add first block" })).toBeFocused();

  await page.goto("/");
  await goToBuilder(page);
  await expect(page.getByRole("group", { name: "Empty workout graph" })).toBeVisible();
});

test("Clear and Cancel edit align with Import at 360 px, even with a long title", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 728 });
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await addBlock(page, /Endurance/);

  const importButton = page.getByRole("button", { name: "Import a .zwo file" });
  const rightEdge = async (control: Locator) => {
    const { x, width } = await boxOf(control);
    return x + width;
  };
  expect(await rightEdge(page.getByRole("button", { name: "Clear" }))).toBeCloseTo(
    await rightEdge(importButton),
    1,
  );

  const name = "Long endurance workout with several tempo intervals";
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill(name);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await page.getByRole("button", { name: new RegExp(name) }).tap();
  await page.getByRole("button", { name: "More actions for this workout" }).tap();
  await sheet(page).getByRole("button", { name: /^Edit/ }).tap();

  const cancel = page.getByRole("button", { name: "Cancel edit" });
  await expect(cancel).toBeVisible();
  const title = page.getByRole("heading", { level: 1, name, exact: true });
  await expect(title).toBeVisible();
  expect(await rightEdge(cancel)).toBeCloseTo(await rightEdge(importButton), 1);
  expect(await rightEdge(title)).toBeLessThan((await boxOf(cancel)).x);
  await expect(title).toHaveCSS("text-overflow", "ellipsis");
  expect(await title.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});

test("the Builder fits a small phone: nothing runs off the side, the graph's buttons sit on the graph", async ({
  page,
}) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await addBlock(page, /Anaerobic/);
  await slot(page).tap();
  await addBlock(page, /Recovery/);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  const graph = await boxOf(page.getByRole("region", { name: "Workout graph" }));
  for (const control of [blocks(page).first(), blocks(page).last(), slot(page)]) {
    const box = await boxOf(control);
    expect(box.x).toBeGreaterThanOrEqual(graph.x);
    expect(box.x + box.width).toBeLessThanOrEqual(graph.x + graph.width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(graph.y + graph.height);
    // Tall enough to tap, whatever the block's power.
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // Both the block and the slot are wide enough to tap.
  expect((await boxOf(blocks(page).first())).width).toBeGreaterThanOrEqual(44);

  expect((await boxOf(slot(page))).width).toBeGreaterThanOrEqual(44);

  // The zone list has two rows of three, inside the screen.
  const zones = page.getByRole("list", { name: "Power zones at 205 W FTP" }).getByRole("listitem");
  const boxes = await Promise.all((await zones.all()).map(boxOf));
  expect(new Set(boxes.map((box) => Math.round(box.y))).size).toBe(2);
  expect(Math.min(...boxes.map((box) => box.x))).toBe(16);
});

test("without an FTP, Set FTP leaves the focus on the slot", async ({ page }) => {
  await page.goto("/");
  await goToBuilder(page);

  await page.getByRole("button", { name: "Set FTP" }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();

  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set FTP" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add first block" })).toBeFocused();
});

test("with the keyboard open the block's details scroll, and the block can still be added", async ({
  page,
}) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /Threshold/ })
    .tap();

  // The keyboard takes the lower part of the screen: about 300 of the 728 px.
  const height = 420;
  await tapToType(sheet(page).getByRole("textbox", { name: "Duration" }));
  await page.setViewportSize({ width: 360, height });
  await page.keyboard.type("20");

  const section = sheet(page).locator("section");
  const box = await boxOf(section);
  expect(box.y).toBeGreaterThan(0);
  expect(Math.round(box.y + box.height)).toBe(height);

  // The sheet is taller than the space that is left, and it is the rider who can scroll
  // it: a sheet that only a program can scroll would pass a check that scrolls for them.
  const scroll = () =>
    section.evaluate((element) => ({
      top: element.scrollTop,
      room: element.scrollHeight - element.clientHeight,
      overflow: getComputedStyle(element).overflowY,
    }));
  const before = await scroll();
  expect(before.room).toBeGreaterThan(0);
  expect(before.overflow).toBe("auto");

  // Scrolled as a rider does, the sheet brings "Add block" into the space above the keyboard.
  const add = sheet(page).getByRole("button", { name: "Add block", exact: true });
  await page.mouse.move(180, box.y + box.height / 2);
  await page.mouse.wheel(0, before.room);
  await expect.poll(async () => (await scroll()).top).toBe(before.room);
  const place = await boxOf(add);
  expect(place.y).toBeGreaterThanOrEqual(box.y);
  expect(place.y + place.height).toBeLessThanOrEqual(height);
  await add.tap();

  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page)).toHaveAccessibleName("Block 1 of 1: Z4 Threshold, 200 W, 20:00");
});

test("the block's details fit the screen, with the view behind switched off", async ({ page }) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /Threshold/ })
    .tap();

  const section = sheet(page).locator("section");
  await section.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const box = await boxOf(section);
  expect(box.y).toBeGreaterThan(0);
  expect(Math.round(box.y + box.height)).toBe(728);
  for (const name of ["Cancel", "Add block"]) {
    const button = await boxOf(sheet(page).getByRole("button", { name, exact: true }));
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.y + button.height).toBeLessThanOrEqual(728);
  }
  for (const name of [
    /^Decrease power/,
    /^Increase power/,
    /^Decrease duration/,
    /^Increase duration/,
  ]) {
    const step = await boxOf(sheet(page).getByRole("button", { name }));
    expect(step.width).toBeGreaterThanOrEqual(44);
    expect(step.height).toBeGreaterThanOrEqual(44);
  }
  // Six zones in one row, each at least 44 px tall.
  const chips = await sheet(page).locator("label").all();
  expect(chips).toHaveLength(6);
  for (const chip of chips) expect((await boxOf(chip)).height).toBeGreaterThanOrEqual(44);

  // Nothing behind the sheet reacts.
  await page.mouse.click(180, 40);
  await expect(sheet(page)).toHaveCount(0);
});

test("a one-minute warm-up keeps the 30-minute scale and is reached through Blocks", async ({
  page,
}) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Warm-up/ })
    .tap();
  await tapToType(sheet(page).getByRole("textbox", { name: "Duration" }));
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  // The axis does not grow to fit a short workout: the window still ends at 30 minutes.
  await expect(page.getByText("30", { exact: true })).toBeVisible();
  // One minute is about 10 px: the Blocks button lists it in a full row.
  expect((await boxOf(blocks(page).first())).width).toBeLessThan(44);
  await page.getByRole("button", { name: "Blocks", exact: true }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Block 1 / })
    .tap();
  await expect(sheet(page)).toHaveAccessibleName("Block 1 of 1");
});
async function importSteadyBlocks(page: Page, durations: number[]) {
  const xml = durations
    .map((seconds) => `<SteadyState Duration="${seconds}" Power="0.6"/>`)
    .join("");
  await page.getByTestId("import-file").setInputFiles({
    name: "long.zwo",
    mimeType: "application/xml",
    buffer: Buffer.from(`<workout_file><name>Long</name><workout>${xml}</workout></workout_file>`),
  });
}

test("in 24 hours even the 30 seconds between two long blocks have a full row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openBuilder(page);
  const durations = [10800, 30, 10770, ...Array<number>(6).fill(10800)];
  await importSteadyBlocks(page, durations);
  await expect(page.getByText("Total 24:00:00")).toBeVisible();
  expect((await boxOf(slot(page))).width).toBeGreaterThanOrEqual(44);
  const list = page.getByRole("button", { name: "Blocks", exact: true });
  // With the overview strip this small screen scrolls a little under the sticky Save.
  await page.locator("main").evaluate((element) => (element.scrollTop = element.scrollHeight));
  const button = await boxOf(list);
  // Less than a px may be lost to the rounding of the scroll position.
  expect(button.y + button.height).toBeLessThanOrEqual(
    (await boxOf(page.getByRole("button", { name: "Save workout" }))).y + 1,
  );
  await list.tap();
  const tiny = sheet(page).getByRole("button", { name: /^Block 2 .*0:30/ });
  expect((await boxOf(tiny)).height).toBeGreaterThanOrEqual(44);
  await tiny.tap();
  await expect(sheet(page)).toHaveAccessibleName("Block 2 of 9");
  await sheet(page)
    .getByRole("button", { name: /^Edit block/ })
    .tap();
  await expect(sheet(page).getByRole("textbox", { name: "Duration" })).toHaveValue("0:30");
});

test("the add slot clears Save on a short phone when the block fills the axis", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await addBlock(page, /Recovery/);
  const add = await boxOf(slot(page));
  const graph = await boxOf(page.getByRole("region", { name: "Workout graph" }));
  expect(add.width).toBeGreaterThanOrEqual(44);
  expect(add.height).toBeGreaterThanOrEqual(44);
  expect(add.x + add.width).toBeLessThanOrEqual(graph.x + graph.width);
  expect(add.y + add.height).toBeLessThanOrEqual(
    (await boxOf(page.getByRole("button", { name: "Save workout" }))).y,
  );
  await slot(page).tap();
  await expect(sheet(page)).toHaveAccessibleName("Add block");
});

async function editMiddleBlock(page: Page, minutes: string) {
  await openBuilder(page);
  await importSteadyBlocks(page, [10800, 30, 10800]);
  await page.getByRole("button", { name: "Blocks", exact: true }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Block 2 .*0:30/ })
    .tap();
  await sheet(page)
    .getByRole("button", { name: /^Edit block/ })
    .tap();
  await tapToType(sheet(page).getByRole("textbox", { name: "Duration" }));
  await page.keyboard.type(minutes);
  await page.keyboard.press("Enter");
  await sheet(page).getByRole("button", { name: "Save changes" }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

test("an edit that leaves the block narrow returns focus to Blocks", async ({ page }) => {
  await editMiddleBlock(page, "1");
  await expect(page.getByRole("button", { name: "Blocks", exact: true })).toBeFocused();
});

test("an edit that removes Blocks leaves focus on the edited graph block", async ({ page }) => {
  await editMiddleBlock(page, "180");
  await expect(page.getByRole("button", { name: "Blocks", exact: true })).toHaveCount(0);
  await expect(blocks(page).nth(1)).toBeFocused();
});

test("Blocks follows the 44 px threshold as the graph resizes", async ({ page }) => {
  await openBuilder(page);
  // 4:10 is 42 px at 360 px and 45 px at 390 px.
  await importSteadyBlocks(page, [250, 3000]);
  const list = page.getByRole("button", { name: "Blocks", exact: true });
  await expect(list).toBeVisible();
  expect((await boxOf(blocks(page).first())).width).toBeLessThan(44);
  await page.setViewportSize({ width: 390, height: 728 });
  await expect(list).toHaveCount(0);
  expect((await boxOf(blocks(page).first())).width).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 360, height: 728 });
  await expect(list).toBeVisible();
});

/** Four blocks of every kind, imported: a warm-up, a zone block, intervals, a cool-down. */
async function importEveryKind(page: Page) {
  await page.getByTestId("import-file").setInputFiles({
    name: "kinds.zwo",
    mimeType: "application/xml",
    buffer: Buffer.from(
      `<workout_file><name>Kinds</name><workout>
        <Warmup Duration="900" PowerLow="0.45" PowerHigh="0.75"/>
        <SteadyState Duration="480" Power="0.83"/>
        <IntervalsT Repeat="4" OnDuration="180" OffDuration="120" OnPower="1.12" OffPower="0.51"/>
        <Cooldown Duration="600" PowerLow="0.65" PowerHigh="0.4"/>
      </workout></workout_file>`,
    ),
  });
  await expect(blocks(page)).toHaveCount(4);
}

test("a block is moved from its sheet, and Undo takes back the last move", async ({ page }) => {
  await openBuilder(page);
  await importEveryKind(page);
  await blocks(page).nth(1).tap();
  await expect(sheet(page)).toContainText("83% FTP · starts at 15:00");

  const later = sheet(page).getByRole("button", { name: "Move later" });
  await later.tap();
  await expect(sheet(page)).toHaveAccessibleName("Block 3 of 4");
  await expect(sheet(page)).toContainText("83% FTP · starts at 35:00");
  await later.tap();
  await expect(sheet(page)).toHaveAccessibleName("Block 4 of 4");
  // Off at the end of the workout, and still on the screen.
  await expect(later).toBeDisabled();

  await sheet(page).getByRole("button", { name: "Close" }).tap();
  await expect(page.getByRole("status")).toHaveText("Block movedUndo");
  await expect(blocks(page).nth(3)).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(blocks(page).nth(2)).toHaveAccessibleName("Block 3 of 4: Z3 Tempo, 170 W, 8:00");
  await expect(blocks(page).nth(2)).toBeFocused();

  // The order is the one on the phone: it is still there after a restart.
  await page.reload();
  await goToBuilder(page);
  await expect(blocks(page).nth(2)).toHaveAccessibleName("Block 3 of 4: Z3 Tempo, 170 W, 8:00");
});

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`every kind of block fits its sheet at ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    await openBuilder(page);
    await importEveryKind(page);
    for (const index of [0, 1, 2, 3]) {
      await blocks(page).nth(index).tap();
      const panel = sheet(page).locator("section");
      const fit = await panel.evaluate((element) => ({
        sideways: element.scrollWidth - element.clientWidth,
        down: element.scrollHeight - element.clientHeight,
      }));
      expect(fit.sideways).toBe(0);
      // On the usual phone nothing in the sheet has to be scrolled to.
      if (size.height === 728) expect(fit.down).toBe(0);
      for (const name of ["Move earlier", "Move later"]) {
        const button = await boxOf(sheet(page).getByRole("button", { name }));
        expect(button.height).toBeGreaterThanOrEqual(48);
      }
      await sheet(page).getByRole("button", { name: "Close" }).tap();
      await expect(sheet(page)).toHaveCount(0);
    }
  });
}

/** The graph's sideways scroller: how far it is scrolled, and how far it can be. */
const scroller = (page: Page) => page.getByRole("group", { name: /^Workout graph:/ });
const scrollState = (page: Page) =>
  scroller(page).evaluate((element) => ({
    left: Math.round(element.scrollLeft),
    max: Math.round(element.scrollWidth - element.clientWidth),
    width: element.clientWidth,
  }));

test("a 61-minute workout scrolls in a 30-minute window, with an overview to drag", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3060]);
  await expect(page.getByText("Total 1:01:00")).toBeVisible();

  // 30 minutes fill the 307 px window: a 10-minute block is about 102 px, as at 59 minutes.
  const state = await scrollState(page);
  expect(Math.abs(state.width - 307)).toBeLessThanOrEqual(1);
  expect(Math.abs((await boxOf(blocks(page).first())).width - 101.4)).toBeLessThan(1.5);
  expect(state.left).toBe(0);
  expect(state.max).toBeGreaterThan(0);
  // Only the graph scrolls, not the page.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  // The overview's slider moves the window to the end, where the + is.
  const overview = page.getByRole("slider", { name: "Part of the workout on screen" });
  await expect(overview).toHaveAttribute("aria-valuetext", "0:00 to 30:00 of 1:01:00");
  await overview.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await scrollState(page)).left).toBe(state.max);
  const window = await boxOf(scroller(page));
  const add = await boxOf(slot(page));
  expect(add.x).toBeGreaterThanOrEqual(window.x);
  expect(add.x + add.width).toBeLessThanOrEqual(window.x + window.width);
  await expect(overview).toHaveAttribute("aria-valuetext", /of 1:01:00$/);

  // The totals row sits above Save: nothing is covered on a 360 × 728 screen.
  const totals = await boxOf(page.getByText("Total 1:01:00"));
  expect(totals.y + totals.height).toBeLessThanOrEqual(
    (await boxOf(page.getByRole("button", { name: "Save workout" }))).y,
  );
});

test("adding a block at the end scrolls the graph to show it and the +", async ({ page }) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [3600]);
  expect((await scrollState(page)).left).toBe(0);

  await blocks(page).first().tap();
  await sheet(page)
    .getByRole("button", { name: /^Add block after/ })
    .tap();
  await addBlock(page, /Recovery/);
  await expect(blocks(page)).toHaveCount(2);

  const max = (await scrollState(page)).max;
  await expect.poll(async () => (await scrollState(page)).left).toBe(max);
  const window = await boxOf(scroller(page));
  const added = await boxOf(blocks(page).last());
  expect(added.x).toBeGreaterThanOrEqual(window.x);
  const add = await boxOf(slot(page));
  expect(add.x + add.width).toBeLessThanOrEqual(window.x + window.width);
});

test("the graph keeps where it was scrolled to when the Builder is left and opened again", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3060]);
  await scroller(page).evaluate((element) => (element.scrollLeft = 150));
  await expect.poll(async () => (await scrollState(page)).left).toBe(150);

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Workouts" })
    .tap();
  await goToBuilder(page);
  await expect.poll(async () => (await scrollState(page)).left).toBe(150);
});

test("on a 360 × 728 screen the overview, the totals and the Undo message fit above Save", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3060, 600]);
  await blocks(page).last().tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByText("Block deleted")).toBeVisible();
  await expect(page.getByRole("slider", { name: "Part of the workout on screen" })).toBeAttached();
  const totals = await boxOf(page.getByText("Total 1:01:00"));
  const message = await boxOf(page.getByText("Block deleted"));
  expect(totals.y + totals.height).toBeLessThanOrEqual(message.y);
  // The view does not scroll.
  const extra = await page
    .locator("main")
    .evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(extra).toBeLessThanOrEqual(0);
});

/** The overview's strip and its frame, where they are on the screen. */
async function overviewBoxes(page: Page) {
  const strip = await boxOf(page.locator("[data-overview]"));
  const frame = await boxOf(page.locator("[data-overview] > div"));
  return { strip, frame };
}

test("dragging the overview's frame scrolls the graph from where it is, without a jump", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3060]);
  const { strip, frame } = await overviewBoxes(page);
  const { max } = await scrollState(page);

  // Pressing the middle of the frame moves nothing.
  const y = strip.y + strip.height / 2;
  await page.mouse.move(frame.x + frame.width / 2, y);
  await page.mouse.down();
  await page.waitForTimeout(100);
  expect((await scrollState(page)).left).toBeLessThanOrEqual(1);

  // Moving it by 40 px scrolls by 40 px of the strip's free run.
  await page.mouse.move(frame.x + frame.width / 2 + 40, y, { steps: 5 });
  await page.mouse.up();
  const expected = (40 * max) / (strip.width - frame.width);
  await expect
    .poll(async () => Math.abs((await scrollState(page)).left - expected))
    .toBeLessThanOrEqual(3);
  // The frame followed the finger.
  expect(Math.abs((await overviewBoxes(page)).frame.x - (frame.x + 40))).toBeLessThanOrEqual(2);
});

test("in 24 hours the overview's frame, at its smallest, reaches the end of the strip", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, Array<number>(8).fill(10800));
  await expect(page.getByText("Total 24:00:00")).toBeVisible();
  const overview = page.getByRole("slider", { name: "Part of the workout on screen" });
  let { strip, frame } = await overviewBoxes(page);
  expect(Math.round(frame.width)).toBe(14);
  expect(Math.abs(frame.x - strip.x)).toBeLessThanOrEqual(0.5);

  await overview.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await scrollState(page)).left).toBe((await scrollState(page)).max);
  // The frame follows on the next render.
  await expect
    .poll(async () => {
      ({ strip, frame } = await overviewBoxes(page));
      return Math.abs(frame.x + frame.width - (strip.x + strip.width));
    })
    .toBeLessThanOrEqual(0.5);
});

test("after a save empties the Builder, the next long workout opens at its start", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3060]);
  await scroller(page).evaluate((element) => (element.scrollLeft = 200));
  await expect.poll(async () => (await scrollState(page)).left).toBe(200);

  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("First");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await goToBuilder(page);
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();

  await importSteadyBlocks(page, [600, 3060]);
  await expect(page.getByText("Total 1:01:00")).toBeVisible();
  expect((await scrollState(page)).left).toBe(0);
  await expect(page.getByRole("slider", { name: "Part of the workout on screen" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 to 30:00 of 1:01:00",
  );
  await expect(page.locator("[data-overview] > div")).toHaveCSS("left", "0px");
});

test("tapping a long block in its middle leaves the graph where it is", async ({ page }) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [3600, 600]);
  await scroller(page).evaluate((element) => (element.scrollLeft = 150));
  await expect.poll(async () => (await scrollState(page)).left).toBe(150);

  await blocks(page)
    .first()
    .tap({ position: { x: 300, y: 60 } });
  await expect(sheet(page)).toHaveAccessibleName("Block 1 of 2");
  // In a browser the Escape key stands in for Android's system back.
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page).first()).toBeFocused();
  expect((await scrollState(page)).left).toBe(150);
});

test("with the Blocks button and the Undo message, the totals scroll clear of it and Save stays tappable", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [250, 3000, 600]);
  await blocks(page).last().tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByText("Block deleted")).toBeVisible();
  // On a 360 × 728 view this case runs about 18 px past the view (Elisa to decide on a fit):
  // at the bottom of the view the totals are clear of the message.
  const extra = await page
    .locator("main")
    .evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(extra).toBeLessThanOrEqual(20);
  // Before scrolling, Save and Undo take their own taps: nothing of the view is over them.
  for (const name of ["Undo", "Save workout"]) {
    const control = page.getByRole("button", { name, exact: true });
    const box = await boxOf(control);
    const hit = await page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x as number, y as number)?.closest("button")?.textContent,
      [box.x + box.width / 2, box.y + 2],
    );
    expect(hit).toContain(name);
  }
  await page.locator("main").evaluate((element) => (element.scrollTop = element.scrollHeight));
  const list = page.getByRole("button", { name: "Blocks", exact: true });
  const message = await boxOf(page.getByText("Block deleted"));
  const totals = await boxOf(page.getByText(/^Total 54:10/));
  expect(totals.y + totals.height).toBeLessThanOrEqual(message.y + 1);
  expect((await boxOf(list)).height).toBeGreaterThanOrEqual(44);
  // All of its 44 px take its own taps: the strip's slider stops above it.
  const target = await boxOf(list);
  // (Less than a px at its foot may be lost to the rounding of the scroll position.)
  for (const y of [target.y + 1, target.y + target.height - 2]) {
    const hit = await page.evaluate(
      ([x, at]) =>
        document.elementFromPoint(x as number, at as number)?.closest("button")?.textContent,
      [target.x + target.width / 2, y],
    );
    expect(hit).toBe("Blocks");
  }
  await list.tap();
  await expect(sheet(page)).toHaveAccessibleName("Blocks");
});

test("after Move later, Add block after scrolls to the new block and the + at the end", async ({
  page,
}) => {
  await openBuilder(page);
  await importSteadyBlocks(page, [600, 3600]);
  await blocks(page).first().tap();
  await sheet(page).getByRole("button", { name: "Move later" }).tap();
  await expect(sheet(page)).toHaveAccessibleName("Block 2 of 2");
  // The moved block comes on screen: the graph follows it (a smooth scroll).
  const window = await boxOf(scroller(page));
  await expect
    .poll(async () => {
      const moved = await boxOf(blocks(page).last());
      return moved.x >= window.x && moved.x + moved.width <= window.x + window.width;
    })
    .toBe(true);

  await sheet(page)
    .getByRole("button", { name: /^Add block after/ })
    .tap();
  await addBlock(page, /Recovery/);
  await expect(blocks(page)).toHaveCount(3);
  // The add wins over the focus the move asked for.
  await page.waitForTimeout(600);
  const { left, max } = await scrollState(page);
  expect(left).toBe(max);
  const add = await boxOf(slot(page));
  expect(add.x + add.width).toBeLessThanOrEqual(window.x + window.width);
});

for (const { width, height, text } of [
  { width: 360, height: 728, text: null },
  { width: 320, height: 568, text: null },
  // As with a larger text size on the phone.
  { width: 320, height: 568, text: 18 },
]) {
  const size = text ? `, ${text} px text` : "";
  test(`no time mark is cut at any scroll position, at ${width} px${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openBuilder(page);
    if (text) {
      await page.addStyleTag({
        content: `[class*="_axisLabel_"] { font-size: ${text}px !important; }`,
      });
    }
    await importSteadyBlocks(page, [1800, 1860]);
    const graph = page.getByRole("group", { name: /^Workout graph:/ });
    await expect(graph.getByText("30", { exact: true })).toBeVisible();
    // Every few px from the start to the end: the numbers that cross a side of the window,
    // and the minutes on screen that have none.
    const { wrong, positions } = await graph.evaluate(async (scroller) => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const end = scroller.scrollWidth - scroller.clientWidth;
      const wrong: string[] = [];
      let positions = 0;
      for (let left = 0; left < end + 7; left += 7) {
        scroller.scrollLeft = Math.min(left, end);
        // The scroll event and the drawing that follows it.
        await frame();
        await frame();
        const side = scroller.getBoundingClientRect();
        const numbers = [...scroller.querySelectorAll("text")];
        for (const number of numbers) {
          const box = number.getBoundingClientRect();
          if (box.left < side.left - 0.5 || box.right > side.right + 0.5) {
            wrong.push(`${number.textContent} cut at ${left}`);
          }
        }
        // The window holds 30 minutes: six numbers, or seven with a mark on each side.
        if (numbers.length < 6 || numbers.length > 7) {
          wrong.push(`${numbers.length} numbers at ${left}`);
        }
        positions += 1;
      }
      return { wrong, positions };
    });
    expect(positions).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
    // At the end, the last mark is there.
    await expect(graph.getByText("65", { exact: true })).toBeVisible();
  });
}
