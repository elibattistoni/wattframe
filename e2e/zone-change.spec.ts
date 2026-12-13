import { expect, test, type Page } from "@playwright/test";

// "Ride in" on the free Ride view: the zone tiles, "Change zone?" and "This ride so far".
// The engine's stand-in runs the ride one second at a time (src/platform/engineStandIn.ts).

/** Opens the app as a rider with an FTP of 205 W and starts a free ride with [start]'s tile. */
async function rideIn(page: Page, start: "Warm-up" | "Tempo") {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Ride" }).tap();
  await page.getByRole("tab", { name: "Free ride" }).tap();
  // The tile's radio button is hidden under it: the tile is what is tapped.
  await page.getByText(start, { exact: true }).tap();
  await expect(page.getByRole("radio", { name: new RegExp(start) })).toBeChecked();
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
}

const tiles = (page: Page) => page.getByRole("radiogroup", { name: "Ride in" });
const tile = (page: Page, name: RegExp) => tiles(page).getByRole("radio", { name });
const zoneSheet = (page: Page) => page.getByRole("dialog", { name: "Change zone?" });
const soFar = (page: Page) => page.getByRole("region", { name: "This ride so far" });

/** Waits until the ride time reads [time]: a segment is recorded one second at a time. */
async function rideUntil(page: Page, time: string) {
  await expect(page.getByText("Elapsed time").locator("..")).toContainText(time, {
    timeout: 8_000,
  });
}

/** Brings [name]'s tile to the centre with the arrow keys, as a rider would by swiping. */
async function bringToCentre(page: Page, name: RegExp) {
  await tile(page, name).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(tile(page, name)).toBeFocused();
}

/** Taps [name]'s tile, which is brought to the centre first, and confirms the change. */
async function switchTo(page: Page, name: RegExp, label: string) {
  await bringToCentre(page, name);
  await tile(page, name).tap();
  await zoneSheet(page)
    .getByRole("button", { name: `Switch to ${label}` })
    .tap();
  await expect(zoneSheet(page)).toBeHidden();
}

for (const size of [
  { width: 360, height: 728 },
  { width: 412, height: 915 },
]) {
  test(`at ${size.width} × ${size.height} the controls stay low as readings and history change`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    // Tapping a moving tile can make Playwright scroll the page before we measure it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await rideIn(page, "Tempo");
    const inset = size.height > 800 ? 48 : 0;
    await page.evaluate(async (bottom) => {
      document.documentElement.style.setProperty("--safe-area-inset-bottom", `${bottom}px`);
      await document.fonts.ready;
    }, inset);
    const pause = page.getByRole("button", { name: "Pause" });
    const checkControls = async () => {
      await expect(pause).toBeInViewport({ ratio: 1 });
      await expect(tiles(page)).toBeInViewport({ ratio: 1 });
      const row = await tiles(page).evaluate((element) => element.getBoundingClientRect());
      const gap = size.height - inset - row.y - row.height;
      expect(gap).toBeGreaterThanOrEqual(16);
      expect(gap).toBeLessThanOrEqual(44);
      return pause.evaluate((element) => element.getBoundingClientRect().y);
    };
    const before = await checkControls();
    await page.getByRole("button", { name: "Shown while riding" }).tap();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("switch", { name: "Average power in zone" }).tap();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(page.getByText("Average power in zone")).toBeVisible();
    const all = await checkControls();
    expect(Math.abs(all - before)).toBeLessThan(8);
    await expect(page.getByText("Elapsed time").locator("..")).not.toContainText("0:00");
    await switchTo(page, /Threshold/, "Z4 Threshold");
    await expect(soFar(page)).toBeVisible();
    expect(await checkControls()).toBeCloseTo(all, 0);
    await expect(soFar(page)).not.toBeInViewport();
    await expect(page.getByText("Target 200 W")).toBeVisible({ timeout: 6_000 });
    await switchTo(page, /Endurance/, "Z2 Endurance");
    const segments = soFar(page).getByRole("listitem");
    await expect(segments).toHaveCount(2, { timeout: 6_000 });
    expect(await checkControls()).toBeCloseTo(all, 0);

    // An interruption must show its reason even while the rider is reading history.
    await soFar(page).scrollIntoViewIfNeeded();
    await expect(segments.last()).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("Recording")).not.toBeInViewport();
    for (const value of ["hidden", "visible"]) {
      await page.evaluate((visibility) => {
        Object.defineProperty(document, "visibilityState", {
          value: visibility,
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, value);
    }
    await expect(page.getByText(/WattFrame was interrupted/)).toBeInViewport({ ratio: 1 });
    const resume = page.getByRole("button", { name: "Resume" });
    const end = page.getByRole("button", { name: "End and save" });
    await expect(resume).toBeInViewport({ ratio: 1 });
    await expect(end).toBeInViewport({ ratio: 1 });
    const bottom = await end.evaluate((element) => element.getBoundingClientRect().bottom);
    expect(size.height - inset - bottom).toBeGreaterThanOrEqual(16);
    expect(size.height - inset - bottom).toBeLessThanOrEqual(44);
    await expect(soFar(page)).not.toBeInViewport();
    await resume.tap();
    expect(await checkControls()).toBeCloseTo(all, 0);
    await soFar(page).scrollIntoViewIfNeeded();
    await expect(segments.last()).toBeInViewport({ ratio: 1 });
  });
}

test("a zone tile asks first, the target moves to the zone, and the segments ended are listed newest first", async ({
  page,
}) => {
  await rideIn(page, "Tempo");
  await expect(page.getByText("Target 170 W")).toBeVisible();
  await expect(tile(page, /Tempo/)).toHaveAttribute("aria-checked", "true");
  await expect(soFar(page)).toHaveCount(0);
  await rideUntil(page, "0:03");

  await bringToCentre(page, /Threshold/);
  await tile(page, /Threshold/).tap();
  const sheet = zoneSheet(page);
  await expect(sheet.getByText("You tapped Z4 Threshold")).toBeVisible();
  await expect(sheet.getByText("170 W")).toBeVisible();
  await expect(sheet.getByText("200 W")).toBeVisible();
  await sheet.getByRole("button", { name: "Switch to Z4 Threshold" }).tap();
  await expect(sheet).toBeHidden();

  // The target gets there over 3 s; the tile and the zone follow.
  await expect(page.getByText("Target 200 W")).toBeVisible({ timeout: 6_000 });
  await expect(page.getByText("Z4 Threshold", { exact: true })).toBeVisible();
  await expect(tile(page, /Threshold/)).toHaveAttribute("aria-checked", "true");
  await expect(soFar(page).getByRole("listitem")).toHaveText([/Tempo.*avg \d+ W/]);

  await rideUntil(page, "0:08");
  await switchTo(page, /Endurance/, "Z2 Endurance");
  await expect(page.getByText("Target 135 W")).toBeVisible({ timeout: 6_000 });
  await expect(soFar(page).getByRole("listitem")).toHaveText([/Threshold/, /Tempo/]);
});

test("without a tap the sheet closes after 5 s, and the ride goes on in its zone", async ({
  page,
}) => {
  await rideIn(page, "Tempo");
  await bringToCentre(page, /VO2max/);
  await tile(page, /VO2max/).tap();
  await expect(
    zoneSheet(page).getByText(/Closes in \d s · you keep riding Z3 Tempo/),
  ).toBeVisible();
  await expect(zoneSheet(page)).toBeHidden({ timeout: 7_000 });
  await expect(page.getByText("Target 170 W")).toBeVisible();
  await expect(tile(page, /Tempo/)).toHaveAttribute("aria-checked", "true");
});

test("both ramp names and descriptions fit inside their tiles at the loop boundary", async ({
  page,
}) => {
  await rideIn(page, "Warm-up");
  await page.evaluate(() => document.fonts.ready);
  for (const label of ["Power ramps up", "Power ramps down"]) {
    const ramp = tiles(page).getByText(label, { exact: true });
    const fits = await ramp.evaluate((detail) => {
      const button = detail.closest("button");
      const row = detail.closest('[role="radiogroup"]');
      const name = button?.querySelector("strong");
      if (!button || !row || !name) return false;
      const tile = button.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (tile.top < bounds.top || tile.bottom > bounds.bottom) return false;
      // Measure the text itself, since it can overflow a correctly sized box.
      return [name, detail].every((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        const text = range.getBoundingClientRect();
        return (
          text.left >= tile.left &&
          text.right <= tile.right &&
          text.top >= tile.top &&
          text.bottom <= tile.bottom
        );
      });
    });
    expect(fits, label).toBe(true);
  }
});

test("a swipe looks through the tiles and opens nothing; the row loops", async ({ page }) => {
  await rideIn(page, "Tempo");
  const row = tiles(page);
  const box = await row.boundingBox();
  if (!box) throw new Error("no tile row");
  const centre = box.x + box.width / 2;
  const middle = async () => {
    // The tile whose centre is nearest the middle of the row.
    const names = await row.getByRole("radio").evaluateAll((items, at) => {
      const by = items.map((item) => {
        const rect = item.getBoundingClientRect();
        return { name: item.textContent ?? "", far: Math.abs(rect.left + rect.width / 2 - at) };
      });
      by.sort((a, b) => a.far - b.far);
      return by[0]?.name ?? "";
    }, centre);
    return names;
  };
  await expect.poll(middle).toContain("Tempo");

  // Two tiles to the left: Z5 comes to the centre.
  await page.mouse.move(centre, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(centre - 128, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(centre - 256, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(middle).toContain("VO2max");
  await expect(zoneSheet(page)).toHaveCount(0);

  // Past the cool-down comes the warm-up.
  await page.mouse.move(centre, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(centre - 384, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(middle).toContain("Warm-up");
  await expect(zoneSheet(page)).toHaveCount(0);
});

test("Tab after a swipe brings the marked tile back to the centre", async ({ page }) => {
  await rideIn(page, "Tempo");
  const row = tiles(page);
  const box = await row.boundingBox();
  if (!box) throw new Error("no tile row");
  const centre = box.x + box.width / 2;
  await page.mouse.move(centre, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(centre - 512, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();

  await page.getByRole("button", { name: "Increase target by 5 watts" }).focus();
  await page.keyboard.press("Tab");
  const marked = tile(page, /Tempo/);
  await expect(marked).toBeFocused();
  await expect
    .poll(async () => {
      const rect = await marked.boundingBox();
      return rect ? Math.round(Math.abs(rect.x + rect.width / 2 - centre)) : -1;
    })
    .toBeLessThan(2);
});

test("a press held on a tile beside the centre still opens its sheet", async ({ page }) => {
  await rideIn(page, "Tempo");
  const box = await tile(page, /Threshold/).boundingBox();
  if (!box) throw new Error("no Threshold tile");
  // The visible part of the tile, at the right edge of the row.
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(zoneSheet(page).getByText("You tapped Z4 Threshold")).toBeVisible();
});

test("with Chrome's focus highlight on, a held press still opens its sheet", async ({ page }) => {
  // "Show a quick highlight on the focused object" makes a mouse's focus match :focus-visible.
  await page.addInitScript(() => {
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (this: Element, selector: string) {
      return selector === ":focus-visible" || matches.call(this, selector);
    };
  });
  await rideIn(page, "Tempo");
  const box = await tile(page, /Threshold/).boundingBox();
  if (!box) throw new Error("no Threshold tile");
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(zoneSheet(page).getByText("You tapped Z4 Threshold")).toBeVisible();
});

test("after Cancel from the keyboard the focused tile stays in view", async ({ page }) => {
  await rideIn(page, "Tempo");
  const box = await tiles(page).boundingBox();
  if (!box) throw new Error("no tile row");
  const centre = box.x + box.width / 2;
  await page.getByRole("button", { name: "Increase target by 5 watts" }).focus();
  await page.keyboard.press("Tab");
  await expect(tile(page, /Tempo/)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(zoneSheet(page).getByText("You tapped Z5 VO2max")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(zoneSheet(page)).toBeHidden();

  const focused = tile(page, /VO2max/);
  await expect(focused).toBeFocused();
  await page.waitForTimeout(600);
  const rect = await focused.boundingBox();
  expect(rect && Math.round(Math.abs(rect.x + rect.width / 2 - centre))).toBeLessThan(2);
});

test("the arrow keys move along the row, and Enter opens the sheet", async ({ page }) => {
  await rideIn(page, "Tempo");
  await tile(page, /Tempo/).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tile(page, /Threshold/)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(tile(page, /Warm-up/)).toBeFocused();
  // The row loops.
  await page.keyboard.press("ArrowLeft");
  await expect(tile(page, /Cool-down/)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(zoneSheet(page).getByText("You tapped Cool-down")).toBeVisible();
  await zoneSheet(page).getByRole("button", { name: "Cancel" }).tap();
  await expect(zoneSheet(page)).toBeHidden();
});

test("when the warm-up ends the view says so and holds its power; the warm-up is listed", async ({
  page,
}) => {
  await page.clock.install();
  await rideIn(page, "Warm-up");
  await expect(tile(page, /Warm-up/)).toHaveAttribute("aria-checked", "true");
  await page.evaluate(() => document.fonts.ready);
  const pauseTop = () =>
    page.getByRole("button", { name: "Pause" }).evaluate((el) => el.getBoundingClientRect().top);
  const before = await pauseTop();
  await page.clock.runFor("10:05");
  await expect(page.getByRole("status").getByText("Warm-up done · holding 154 W")).toBeVisible();
  expect(await pauseTop()).toBeCloseTo(before, 0);
  await expect(page.getByText("Target 154 W")).toBeVisible();
  await expect(tile(page, /Endurance/)).toHaveAttribute("aria-checked", "true");
  await expect(soFar(page).getByRole("listitem")).toHaveText([/Warm-up.*10:0\d.*92→154 W/]);
});

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`at ${size.width} × ${size.height} the tiles and the sheet fit, and nothing runs off the side`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await rideIn(page, "Tempo");
    await expect(page.getByText("Recording")).toBeInViewport({ ratio: 1 });
    await tile(page, /Tempo/).scrollIntoViewIfNeeded();
    await expect(tile(page, /Tempo/)).toBeInViewport({ ratio: 1 });
    await tile(page, /Threshold/).tap();
    for (const name of ["Switch to Z4 Threshold", "Cancel"]) {
      await expect(zoneSheet(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    }
    const confirm = zoneSheet(page).getByRole("button", { name: "Switch to Z4 Threshold" });
    const bar = zoneSheet(page).getByTestId("zone-countdown");
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect(confirm).toHaveCSS("height", "60px");
    // Measure both in the same frame, even while the sheet is sliding up.
    const gap = await bar.evaluate((line) => {
      const button = line.previousElementSibling;
      if (!(button instanceof HTMLButtonElement)) throw new Error("Expected Switch before bar");
      return line.getBoundingClientRect().top - button.getBoundingClientRect().bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(8);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}
