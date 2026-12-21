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
  await expect(page.getByRole("img", { name: "Empty workout graph" })).toBeVisible();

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
  await expect(page.getByText("Tap a block for options")).toBeVisible();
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
  await expect(page.getByRole("img", { name: "Empty workout graph" })).toBeVisible();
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

test("a one-minute warm-up is easy to tap on the five-minute axis", async ({ page }) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Warm-up/ })
    .tap();
  await tapToType(sheet(page).getByRole("textbox", { name: "Duration" }));
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  await expect(page.getByText("5 min", { exact: true })).toBeVisible();
  expect((await boxOf(blocks(page).first())).width).toBeGreaterThanOrEqual(44);
  await blocks(page).first().tap();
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
  await expect(page.getByText("1440 min", { exact: true })).toBeVisible();
  expect((await boxOf(slot(page))).width).toBeGreaterThanOrEqual(44);
  const list = page.getByRole("button", { name: "Blocks", exact: true });
  const button = await boxOf(list);
  expect(button.y + button.height).toBeLessThanOrEqual(
    (await boxOf(page.getByRole("button", { name: "Save workout" }))).y,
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
  await importSteadyBlocks(page, [600, 3000]);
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
