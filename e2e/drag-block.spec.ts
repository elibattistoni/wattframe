import { expect, test, type Locator, type Page } from "@playwright/test";

const blocks = (page: Page) => page.getByRole("button", { name: /^Block \d+ of \d+:/ });
const scroller = (page: Page) => page.getByRole("group", { name: /^Workout graph:/ });
const chip = (page: Page) => page.locator("[data-drag-chip]");
const lifted = (page: Page) => page.locator("[data-lifted]");
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
/** The minutes of the blocks, in order: every block of these workouts has its own. */
const order = (page: Page) =>
  blocks(page).evaluateAll((all) =>
    all.map((each) => Number(/(\d+):00$/.exec(each.ariaLabel ?? "")?.[1])),
  );
const scrolledTo = (page: Page) => scroller(page).evaluate((element) => element.scrollLeft);

async function middleOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Real touches, as the browser gets them from the screen: it may scroll with them. */
async function finger(page: Page) {
  const client = await page.context().newCDPSession(page);
  let at = { x: 0, y: 0 };
  const send = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", points = [at]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  return {
    async down(point: { x: number; y: number }) {
      at = point;
      await send("touchStart");
    },
    /** Slides to `x` in steps, as a finger does. */
    async slideTo(x: number, steps = 12) {
      const from = at.x;
      for (let step = 1; step <= steps; step++) {
        at = { ...at, x: from + ((x - from) * step) / steps };
        await send("touchMove");
        await page.waitForTimeout(16);
      }
    },
    second: () => send("touchStart", [at, { x: at.x + 30, y: at.y }]),
    /** Another finger, on the header: outside the graph. */
    secondOutside: () => send("touchStart", [at, { x: 180, y: 30 }]),
    up: () => send("touchEnd", []),
    cancel: () => send("touchCancel", []),
  };
}

/** Opens the Builder at 205 W with zone blocks of these minutes. */
async function openWorkout(page: Page, minutes: number[]) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goToBuilder(page);
  const steady = minutes.map(
    (each, index) => `<SteadyState Duration="${each * 60}" Power="${0.5 + index * 0.1}"/>`,
  );
  await page.getByTestId("import-file").setInputFiles({
    name: "blocks.zwo",
    mimeType: "application/xml",
    buffer: Buffer.from(
      `<workout_file><name>Blocks</name><workout>${steady.join("")}</workout></workout_file>`,
    ),
  });
  await expect(blocks(page)).toHaveCount(minutes.length);
}

async function goToBuilder(page: Page) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Builder" })
    .tap();
}

test("holding a block lifts it, and it moves where it is dropped", async ({ page }) => {
  await openWorkout(page, [5, 6, 7, 8]);
  const touch = await finger(page);
  const from = await middleOf(blocks(page).first());
  await touch.down(from);
  await expect(chip(page)).toHaveText("Block 1 of 4 · drag to move");
  await expect(lifted(page)).toBeVisible();

  // 10.2 px a minute: 100 px on, the 5-minute block is past the second one.
  await touch.slideTo(from.x + 100);
  await expect(chip(page)).toHaveText("Place 3 of 4 · starts at 13:00");
  // The page and the graph stay still under the finger.
  expect(await scrolledTo(page)).toBe(0);
  await touch.up();

  await expect(page.getByRole("status")).toHaveText("Block moved to place 3 of 4Undo");
  expect(await order(page)).toEqual([6, 7, 5, 8]);
  await expect(lifted(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(blocks(page).nth(2)).toBeFocused();

  // It is saved like any change, and Undo takes it back.
  await page.reload();
  await goToBuilder(page);
  expect(await order(page)).toEqual([6, 7, 5, 8]);
  await expect(undo(page)).toHaveCount(0);

  await touch.down(await middleOf(blocks(page).nth(1)));
  await expect(lifted(page)).toBeVisible();
  await touch.slideTo(60);
  await touch.up();
  await expect.poll(() => order(page)).toEqual([7, 6, 5, 8]);
  await undo(page).tap();
  await expect.poll(() => order(page)).toEqual([6, 7, 5, 8]);
});

test("a finger that moves at once scrolls the graph, and lifts nothing", async ({ page }) => {
  await openWorkout(page, [20, 21, 22]);
  const touch = await finger(page);
  await touch.down(await middleOf(scroller(page)));
  await touch.slideTo(80);
  await page.waitForTimeout(500);
  await expect(lifted(page)).toHaveCount(0);
  await touch.up();
  expect(await scrolledTo(page)).toBeGreaterThan(60);
  expect(await order(page)).toEqual([20, 21, 22]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("near an edge the graph scrolls on, to the end of a long workout and back", async ({
  page,
}) => {
  await openWorkout(page, [10, 20, 30, 15]);
  const touch = await finger(page);
  await touch.down(await middleOf(blocks(page).first()));
  await expect(lifted(page)).toBeVisible();
  await touch.slideTo(340);
  await expect(page.locator("[data-scrolling-edge=end]")).toBeVisible();
  await expect(chip(page)).toHaveText("Place 4 of 4 · starts at 1:05:00", { timeout: 15_000 });
  // At the end there is nothing left to scroll to.
  await expect(page.locator("[data-scrolling-edge]")).toHaveCount(0, { timeout: 15_000 });

  await touch.slideTo(40);
  await expect(page.locator("[data-scrolling-edge=start]")).toBeVisible();
  await expect.poll(() => scrolledTo(page), { timeout: 15_000 }).toBe(0);
  await expect(chip(page)).toHaveText("Place 1 of 4 · starts at 0:00");
  await touch.slideTo(200);
  await expect(chip(page)).toHaveText("Place 2 of 4 · starts at 20:00");
  await touch.up();
  await expect.poll(() => order(page)).toEqual([20, 10, 30, 15]);
});

test("a drop leaves the graph where it is, also after the Builder was left", async ({ page }) => {
  await openWorkout(page, [10, 11, 12, 30]);
  await scroller(page).evaluate((element) => (element.scrollLeft = 100));
  const touch = await finger(page);
  const from = await middleOf(blocks(page).nth(1));
  await touch.down(from);
  await expect(lifted(page)).toBeVisible();
  await touch.slideTo(from.x + 80);
  await touch.up();
  await expect.poll(() => order(page)).toEqual([10, 12, 11, 30]);
  expect(await scrolledTo(page)).toBe(100);

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Workouts" })
    .tap();
  await goToBuilder(page);
  await expect.poll(() => scrolledTo(page)).toBe(100);
});

test("dropped where it was, or let go without moving, nothing changes and nothing opens", async ({
  page,
}) => {
  await openWorkout(page, [5, 6, 7]);
  const touch = await finger(page);
  const from = await middleOf(blocks(page).nth(1));
  for (const away of [0, 60]) {
    await touch.down(from);
    await expect(lifted(page)).toBeVisible();
    if (away) {
      await touch.slideTo(from.x + away);
      await touch.slideTo(from.x);
      await expect(chip(page)).toHaveText("Place 2 of 3 · starts at 5:00");
    }
    await touch.up();
    await expect(lifted(page)).toHaveCount(0);
    expect(await order(page)).toEqual([5, 6, 7]);
    await expect(undo(page)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  // A tap still opens the block's sheet.
  await blocks(page).nth(1).tap();
  await expect(page.getByRole("dialog")).toHaveAccessibleName("Block 2 of 3");
});

test("system back, a second finger or an interrupted touch puts the block back", async ({
  page,
}) => {
  await openWorkout(page, [5, 6, 7]);
  const touch = await finger(page);
  const from = await middleOf(blocks(page).first());
  const ways = {
    // Escape stands in for Android's back in a browser.
    back: () => page.keyboard.press("Escape"),
    second: () => touch.second(),
    secondOutside: () => touch.secondOutside(),
    cancel: () => touch.cancel(),
  };
  for (const [name, interrupt] of Object.entries(ways)) {
    await touch.down(from);
    await expect(lifted(page)).toBeVisible();
    await touch.slideTo(from.x + 90);
    await interrupt();
    await expect(lifted(page)).toHaveCount(0);
    if (name !== "cancel") {
      // The finger is still down: it no longer does anything.
      await touch.up();
    }
    await expect(page.getByRole("heading", { level: 1, name: "New workout" })).toBeVisible();
    expect(await order(page)).toEqual([5, 6, 7]);
    await expect(undo(page)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("a mouse can drag a block too, and a drop opens no sheet", async ({ page }) => {
  await openWorkout(page, [5, 6, 7]);
  const from = await middleOf(blocks(page).first());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await expect(lifted(page)).toBeVisible();
  await page.mouse.move(from.x + 150, from.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual([6, 7, 5]);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Let go outside the graph, the next click is an ordinary one.
  const again = await middleOf(blocks(page).first());
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await expect(lifted(page)).toBeVisible();
  await page.mouse.move(again.x + 150, 120, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual([7, 5, 6]);
  await blocks(page).last().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveAccessibleName("Block 3 of 3");
});
