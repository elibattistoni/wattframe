import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const blocks = (page: Page) => page.getByRole("button", { name: /^Block \d+ of \d+:/ });
const slot = (page: Page) => page.getByRole("button", { name: "Add block after the last one" });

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

test("a warm-up is added at 92 → 154 W for 10:00, drawn as a ramp, and kept after a restart", async ({
  page,
}) => {
  await openBuilder(page);
  await page.getByRole("button", { name: "Add first block" }).tap();
  await settled(page);

  // Every block type is in reach without scrolling: warm-up first, cool-down last.
  for (const name of [/^Warm-up/, /^Cool-down/]) {
    const tile = await boxOf(sheet(page).getByRole("button", { name }));
    expect(tile.height).toBeGreaterThanOrEqual(44);
    expect(tile.y + tile.height).toBeLessThanOrEqual(728);
  }

  await sheet(page)
    .getByRole("button", { name: /^Warm-up/ })
    .tap();
  await expect(sheet(page).getByRole("heading", { name: "Warm-up" })).toBeVisible();
  await expect(
    sheet(page).getByRole("img", { name: "Preview: ramp from 92 to 154 watts over 10:00" }),
  ).toBeVisible();
  await expect(sheet(page).getByRole("textbox", { name: "Start power in watts" })).toHaveValue(
    "92 W",
  );
  await expect(sheet(page).getByRole("textbox", { name: "End power in watts" })).toHaveValue(
    "154 W",
  );
  await expect(sheet(page).getByRole("textbox", { name: "Duration" })).toHaveValue("10:00");

  // The sheet fits the screen, and its controls are big enough to tap.
  await settled(page);
  const section = await boxOf(sheet(page).locator("section"));
  expect(section.y).toBeGreaterThan(0);
  expect(Math.round(section.y + section.height)).toBe(728);
  for (const name of [/^Decrease start/, /^Increase end/, /^Increase duration/, "Add warm-up"]) {
    const control = await boxOf(sheet(page).getByRole("button", { name }));
    expect(control.height).toBeGreaterThanOrEqual(44);
    expect(control.y + control.height).toBeLessThanOrEqual(728);
  }

  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page)).toHaveAccessibleName("Block 1 of 1: Warm-up, 92 to 154 W, 10:00");
  const ramp = page.locator("g[data-ramp='warm-up'] polygon");
  await expect(ramp).toHaveCount(1);
  // A slope: the left edge is lower than the right one.
  const points = (await ramp.getAttribute("points"))?.split(" ").map((point) => point.split(","));
  expect(Number(points?.[1]?.[1])).toBeGreaterThan(Number(points?.[2]?.[1]));
  await expect(slot(page)).toBeFocused();

  await page.goto("/");
  await goToBuilder(page);
  await expect(blocks(page)).toHaveAccessibleName("Block 1 of 1: Warm-up, 92 to 154 W, 10:00");
});

test("a workout with a warm-up and a cool-down is saved and shown with both ramps", async ({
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
  await sheet(page)
    .getByRole("button", { name: /Threshold/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);

  await slot(page).tap();
  await sheet(page)
    .getByRole("button", { name: /^Cool-down/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add cool-down" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(blocks(page)).toHaveCount(3);

  await page.getByRole("button", { name: "Save workout" }).tap();
  // The name comes from the main block: the warm-up and the cool-down are left out.
  await expect(sheet(page).getByRole("textbox")).toHaveValue("10′ Threshold");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  const row = page.getByRole("button", { name: /^10′ Threshold/ });
  await expect(row.locator("g[data-ramp] polygon")).toHaveCount(2);
  const colours = await row
    .locator("stop")
    .evaluateAll((stops) => stops.map((stop) => getComputedStyle(stop).stopColor));
  expect(colours).toHaveLength(4);
  expect(colours[0]).not.toBe(colours[1]);
  expect(colours.slice(2)).toEqual([colours[1], colours[0]]);
  await row.tap();
  await expect(page.getByText("Threshold · 30 min · FTP 205 W")).toBeVisible();
  await expect(page.getByText("10:00 · 92→154 W")).toBeVisible();
  await expect(page.getByText("10:00 · 133→82 W")).toBeVisible();
  await expect(page.locator("g[data-ramp] polygon")).toHaveCount(2);
});
