import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const planned = (page: Page) => page.getByRole("list", { name: "Planned workouts" });
const rows = (page: Page) => planned(page).getByRole("listitem");

/** Where a control is on the screen. */
async function boxOf(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("the control is not on the screen");
  return box;
}

async function goTo(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();
}

/** Opens the app as a rider with an FTP of 205 W. */
async function openAsRider(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
}

/** Adds a block in a zone to the Builder, with the values the sheet starts from. */
async function addBlock(page: Page, zone: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await sheet(page).getByRole("button", { name: zone }).tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
}

/** Builds Z1, Z4, Z1 (10 minutes each) and opens the Save workout sheet. */
async function buildAndOpenSave(page: Page) {
  await openAsRider(page);
  await goTo(page, "Builder");
  await addBlock(page, /Recovery/);
  await addBlock(page, /Threshold/);
  await addBlock(page, /Recovery/);
  await page.getByRole("button", { name: "Save workout" }).tap();
  await expect(sheet(page).getByRole("heading", { name: "Save workout" })).toBeVisible();
}

test("a built workout is saved, listed as new, and still there after a restart", async ({
  page,
}) => {
  await buildAndOpenSave(page);
  const name = sheet(page).getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("10′ Threshold");
  await expect(name).toBeFocused();
  await expect(sheet(page).getByRole("definition")).toHaveText(["30:00", "3", "205 W"]);

  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  // The Planned list opens with the workout marked, and says where it went.
  await expect(page.getByRole("tab", { name: "Planned 1" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("10′ Threshold");
  await expect(rows(page).first()).toContainText("New");
  await expect(rows(page).first()).toContainText("Threshold · 30 min");
  await expect(rows(page).first()).toContainText(/Created \d{1,2} [A-Z][a-z]{2}$/);
  await expect(page.getByRole("status")).toHaveText("Saved · 10′ Threshold is in Planned");

  // The Builder starts again empty.
  await goTo(page, "Builder");
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save workout" })).toHaveCount(0);

  // After a restart the workout is listed, no longer as new.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("10′ Threshold");
  await expect(rows(page).first()).not.toContainText("New");
  await expect(page.getByRole("status")).toHaveText("");
  await goTo(page, "Builder");
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();
});

test("the name is typed with the keyboard open, and the done key saves", async ({ page }) => {
  await buildAndOpenSave(page);
  const name = sheet(page).getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();

  // The keyboard takes the lower part of the screen: about 300 of the 728 px.
  const height = 420;
  await page.setViewportSize({ width: 360, height });
  const section = sheet(page).locator("section");
  // The sheet follows the smaller screen and ends where the keyboard begins.
  await expect
    .poll(async () => {
      const now = await boxOf(section);
      return Math.round(now.y + now.height);
    })
    .toBe(height);
  const box = await boxOf(section);
  expect(box.y).toBeGreaterThan(0);
  // The field being typed in is in the space that is left.
  const field = await boxOf(name);
  expect(field.y).toBeGreaterThanOrEqual(box.y);
  expect(field.y + field.height).toBeLessThanOrEqual(height);

  await name.press("ControlOrMeta+a");
  await page.keyboard.type("Tuesday threshold");
  await page.keyboard.press("Enter");

  await expect(page.getByRole("status")).toHaveText("Saved · Tuesday threshold is in Planned");
  await expect(rows(page).first()).toContainText("Tuesday threshold");
});

test("the list fits a small phone: a long name is cut, the date stays, the message sits above the bar", async ({
  page,
}) => {
  await buildAndOpenSave(page);
  const long = "A very long name for a workout that does not fit on one line";
  await sheet(page).getByRole("textbox", { name: "Name" }).fill(long);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(rows(page)).toHaveCount(1);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const row = await boxOf(rows(page).first());
  expect(row.x).toBe(0);
  expect(row.width).toBe(360);

  // The shape on the left, 56 × 30 with its base line inside; the tallest part (Z6, 29 px)
  // fits above the line.
  const thumb = await boxOf(rows(page).first().locator("[aria-hidden]").first());
  expect(thumb.x).toBe(16);
  expect(thumb.width).toBe(56);
  expect(Math.round(thumb.height)).toBe(30);

  // The name is cut on one line; "New" and the date are whole and inside the row.
  const name = rows(page).first().getByText(long);
  await expect(name).toHaveCSS("text-overflow", "ellipsis");
  expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  for (const text of ["New", /^Created /]) {
    const part = await boxOf(rows(page).first().getByText(text));
    expect(part.x + part.width).toBeLessThanOrEqual(360 - 16);
    expect(
      await rows(page)
        .first()
        .getByText(text)
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
  }
  // The category and the duration stay on one line.
  const meta = await boxOf(
    rows(page)
      .first()
      .getByText(/Threshold · 30 min/),
  );
  expect(meta.height).toBeLessThan(24);

  // The message floats above the bottom bar, inside the screen.
  const message = await boxOf(page.getByRole("status").locator("div").first());
  const bar = await boxOf(page.getByRole("navigation", { name: "Main" }));
  expect(message.x).toBe(16);
  expect(message.width).toBe(328);
  expect(message.y + message.height).toBeLessThanOrEqual(bar.y);
});

test("Save workout sits at the bottom of the Builder, and the sheet fits the screen", async ({
  page,
}) => {
  await openAsRider(page);
  await goTo(page, "Builder");
  await addBlock(page, /Endurance/);

  const save = await boxOf(page.getByRole("button", { name: "Save workout" }));
  const bar = await boxOf(page.getByRole("navigation", { name: "Main" }));
  expect(save.x).toBe(16);
  expect(save.width).toBe(328);
  expect(save.height).toBe(50);
  expect(Math.round(bar.y - (save.y + save.height))).toBe(12);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(728);

  await page.getByRole("button", { name: "Save workout" }).tap();
  const section = sheet(page).locator("section");
  await section.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const box = await boxOf(section);
  expect(box.y).toBeGreaterThan(0);
  expect(Math.round(box.y + box.height)).toBe(728);
  expect(await section.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
    true,
  );
  for (const name of ["Cancel", "Save"]) {
    const button = await boxOf(sheet(page).getByRole("button", { name, exact: true }));
    expect(button.height).toBeGreaterThanOrEqual(44);
  }
  // System back closes the sheet and saves nothing.
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await goTo(page, "Workouts");
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
});

test("the Undo message sits above Save workout and the Builder still fits the screen", async ({
  page,
}) => {
  await openAsRider(page);
  await goTo(page, "Builder");
  await addBlock(page, /Recovery/);
  await addBlock(page, /Threshold/);
  const main = page.locator("main");
  const fits = () => main.evaluate((element) => element.scrollHeight <= element.clientHeight);
  const message = page.getByRole("status").locator("div").first();

  await page.getByRole("button", { name: /^Block 2 of 2/ }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();

  // On a 360 × 728 view the message fits: nothing scrolls, and Save workout stays where it was.
  expect(await fits()).toBe(true);
  const save = await boxOf(page.getByRole("button", { name: "Save workout" }));
  const bar = await boxOf(page.getByRole("navigation", { name: "Main" }));
  expect(Math.round(bar.y - (save.y + save.height))).toBe(12);
  const box = await boxOf(message);
  expect(box.x).toBe(16);
  expect(box.width).toBe(328);
  expect(Math.round(save.y - (box.y + box.height))).toBe(12);
  // It covers nothing that is written: the total is above it.
  const total = await boxOf(page.getByText(/^Total /).locator(".."));
  expect(box.y).toBeGreaterThanOrEqual(total.y + total.height);

  // With the last block deleted there is no Save workout: the message sits above the bar.
  await page.getByRole("button", { name: /^Block 1 of 1/ }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save workout" })).toHaveCount(0);
  expect(await fits()).toBe(true);
  const alone = await boxOf(message);
  expect(Math.round(bar.y - (alone.y + alone.height))).toBe(12);
});

test("on a shorter screen the view scrolls under the message: the total is never covered for good", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await openAsRider(page);
  await goTo(page, "Builder");
  await addBlock(page, /Recovery/);
  await addBlock(page, /Threshold/);
  await page.getByRole("button", { name: /^Block 2 of 2/ }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete block/ })
    .tap();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();

  // The longer message: putting the block back fails, because the browser's storage refuses
  // every write from now on.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("The storage is full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText("The block could not be put backTry again");

  const main = page.locator("main");
  const message = page.getByRole("status").locator("div").first();
  const bar = await boxOf(page.getByRole("navigation", { name: "Main" }));
  // Save workout and the message stay in sight, at the bottom of the view.
  const save = await boxOf(page.getByRole("button", { name: "Save workout" }));
  expect(Math.round(bar.y - (save.y + save.height))).toBe(12);
  const box = await boxOf(message);
  expect(Math.round(save.y - (box.y + box.height))).toBe(12);

  // Scrolled to the end, the total is above the message.
  await main.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(async () => {
    const total = await boxOf(page.getByText(/^Total /).locator(".."));
    const shown = await boxOf(message);
    // Under a pixel to spare: the view's heights and its scroll are whole pixels (a view
    // 422.6 px tall reports 423), so the end of the scroll can stop short of the layout's.
    expect(total.y + total.height).toBeLessThan(shown.y + 1);
  }).toPass();
});
