import { expect, test, type Page } from "@playwright/test";

// The Ride ready view in plan mode and the Planned list in Pick mode (R0.2 slice 11), and
// the Ride view in plan mode (R0.2 slice 12).

const sheet = (page: Page) => page.getByRole("dialog");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const backToRide = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Ride" });
const chosen = (page: Page) => page.getByRole("region", { name: "Selected workout" });
const startWorkout = (page: Page) => page.getByRole("button", { name: "Start workout" });
/** The NOW band: the block being ridden. */
const band = (page: Page) => page.locator('[aria-current="step"]');
const nextRows = (page: Page) =>
  page.getByRole("list", { name: "Next blocks" }).getByRole("listitem");
const completedRows = (page: Page) =>
  page.getByRole("region", { name: "Completed blocks" }).getByRole("listitem");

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

  // Start rides it: the Ride view in plan mode, without the bottom bar.
  await startWorkout(page).tap();
  await expect(page.getByRole("heading", { name: "Tempo" })).toBeVisible();
  await expect(page.getByText("Block 1 of 3")).toBeVisible();
  await expect(band(page)).toHaveText(/^NOW10:00 · Z1\d+ WBlock ends in/);
  await expect(nextRows(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(bottomBar(page)).toHaveCount(0);
});

test("a planned workout is ridden block by block, and saved when its last block ends", async ({
  page,
}) => {
  await page.clock.install();
  await openWithWorkouts(page);
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await page
    .getByRole("list", { name: "Recent planned workouts" })
    .getByRole("button", { name: /Tempo/ })
    .tap();
  await startWorkout(page).tap();

  // Recovery, Tempo, Recovery: 10 minutes each at 205 W.
  await expect(band(page)).toHaveText(/^NOW10:00 · Z1\d+ WBlock ends in/);
  await expect(nextRows(page)).toHaveText([/^10:00\d+ W$/, /^10:00\d+ W$/]);
  await expect(page.getByText("Block ends in")).toBeVisible();

  await page.clock.runFor("10:02");
  await expect(page.getByText("Block 2 of 3")).toBeVisible();
  await expect(band(page)).toHaveText(/^NOW10:00 · Z3\d+ WBlock ends in/);
  await expect(nextRows(page)).toHaveCount(1);
  // The block ridden is listed below Pause, with the power ridden in it.
  await expect(completedRows(page)).toHaveText([/^Z1\d+ W10:00avg (\d+ W|—)$/]);
  await expect(page.getByText(/Target \d+ W/)).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Workout progress: 10:0\d of 30:00 done/ }),
  ).toBeVisible();

  // Paused, the workout does not move on.
  await page.getByRole("button", { name: "Pause" }).tap();
  await sheet(page).getByRole("button", { name: "Pause", exact: true }).tap();
  await expect(sheet(page).getByRole("heading", { name: "Paused" })).toBeVisible();
  const paused = await sheet(page)
    .getByText(/ done · .* left$/)
    .textContent();
  await page.clock.runFor("01:00");
  await expect(sheet(page).getByText(/ done · .* left$/)).toHaveText(paused ?? "");
  await sheet(page).getByRole("button", { name: "Resume" }).tap();
  await expect(page.getByText("Block 2 of 3")).toBeVisible();

  // After the last block the ride ends by itself and opens in Completed.
  await page.clock.runFor("20:05");
  await expect(page.getByText("Workout complete")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Tempo" })).toBeVisible();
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

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`at ${size.width} × ${size.height} the Ride view in plan mode keeps Pause in reach and nothing runs off the side`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openWithWorkouts(page);
    await saveWorkout(page, LONG_NAME, [/Recovery/, /Threshold/, /Recovery/, /Tempo/, /Recovery/]);
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: "Planned workout" }).tap();
    await page
      .getByRole("list", { name: "Recent planned workouts" })
      .getByRole("button")
      .first()
      .tap();
    await startWorkout(page).tap();

    await expect(nextRows(page)).toHaveCount(4);
    await page.screenshot({ path: `test-results/ride-plan-${size.width}.png` });
    const pause = page.getByRole("button", { name: "Pause" });
    // On the design's 360 × 728 everything fits; a shorter phone scrolls down to Pause.
    if (size.height < 728) await pause.scrollIntoViewIfNeeded();
    await expect(pause).toBeInViewport({ ratio: 1 });
    // On a phone lower than 700 px the graph goes below Pause, reached by scrolling.
    const graph = page.getByRole("img", { name: /Workout progress/ });
    if (size.height <= 700) await graph.scrollIntoViewIfNeeded();
    await expect(graph).toBeInViewport();
    // The name is cut with an ellipsis rather than run off the side.
    const name = page.getByRole("heading", { name: LONG_NAME });
    await expect(name).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}

/** Thirteen blocks, as the 1-hour ride with "3×2' Tempo" had (WF-65). */
const THIRTEEN = [
  /Recovery/,
  /Endurance/,
  /Tempo/,
  /Recovery/,
  /Tempo/,
  /Recovery/,
  /Tempo/,
  /Recovery/,
  /Threshold/,
  /Recovery/,
  /Threshold/,
  /Recovery/,
  /Recovery/,
];

for (const size of [
  { width: 360, height: 728, top: 0, bottom: 0 },
  { width: 320, height: 568, top: 0, bottom: 0 },
  // Android's bars take room from the screen: what is left decides the layout, not the screen.
  { width: 360, height: 800, top: 24, bottom: 48 },
  { width: 360, height: 740, top: 24, bottom: 48 },
]) {
  const bars = size.top + size.bottom > 0 ? `, bars ${size.top} + ${size.bottom}` : "";
  test(`at ${size.width} × ${size.height}${bars} a 13-block workout has the NOW band, the Next row, power and Pause on one screen`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    await page.setViewportSize({ width: size.width, height: size.height });
    await openWithWorkouts(page);
    await page.evaluate(({ top, bottom }) => {
      document.documentElement.style.setProperty("--safe-area-inset-top", `${top}px`);
      document.documentElement.style.setProperty("--safe-area-inset-bottom", `${bottom}px`);
    }, size);
    await saveWorkout(page, "Thirteen", THIRTEEN);
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: "Planned workout" }).tap();
    await page
      .getByRole("list", { name: "Recent planned workouts" })
      .getByRole("button", { name: /^Thirteen/ })
      .tap();
    await startWorkout(page).tap();
    await expect(nextRows(page)).toHaveCount(12);

    const pause = page.getByRole("button", { name: "Pause" });
    const onOneScreen = async () => {
      // Nothing scrolled: the first screen as the ride opens it.
      expect(await page.evaluate(() => document.querySelector("main")?.scrollTop ?? 0)).toBe(0);
      await expect(page.getByText("Power", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(band(page)).toBeInViewport({ ratio: 1 });
      await expect(pause).toBeInViewport({ ratio: 1 });
      // Above Android's navigation bar.
      const bottom = await pause.evaluate((button) => button.getBoundingClientRect().bottom);
      expect(bottom).toBeLessThanOrEqual(size.height - size.bottom);
    };
    await onOneScreen();
    // The row itself is in view; its blocks run on past the edge, to be swiped.
    await expect(page.getByRole("list", { name: "Next blocks" }).locator("..")).toBeInViewport({
      ratio: 1,
    });
    // The graph has its place above Pause only on the design's height.
    if (size.height - size.top - size.bottom >= 728) {
      await expect(page.getByRole("img", { name: /Workout progress/ })).toBeInViewport({
        ratio: 1,
      });
    }
    // The room left above Pause (specs section 8: about 7 px at 360 × 728, about 9 at 320 × 568).
    const spare = await pause.evaluate(
      (button) =>
        button.parentElement?.previousElementSibling?.getBoundingClientRect().height ?? -1,
    );
    test.info().annotations.push({ type: "spare height", description: `${spare} px` });
    expect(spare).toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: `test-results/ride-plan-13-${size.width}-${size.height}.png` });

    // Near the end: blocks completed below Pause, and on the last block no Next row.
    await page.clock.runFor("01:50:30");
    await expect(page.getByText("Block 12 of 13")).toBeVisible();
    await expect(nextRows(page)).toHaveCount(1);
    await onOneScreen();
    await page.clock.runFor("10:00");
    await expect(page.getByText("Block 13 of 13")).toBeVisible();
    await expect(page.getByRole("list", { name: "Next blocks" })).toHaveCount(0);
    await onOneScreen();
    await expect(completedRows(page)).toHaveCount(12);
    await page.screenshot({
      path: `test-results/ride-plan-13-last-${size.width}-${size.height}.png`,
    });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}

for (const size of [
  { width: 320, height: 568 },
  { width: 360, height: 728 },
  { width: 412, height: 915 },
]) {
  test(`at ${size.width} × ${size.height} a planned ride's values stay inside the screen, also "Workout left" over an hour`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await page.getByRole("button", { name: /Set your FTP/ }).tap();
    await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
    await page.getByRole("button", { name: "Save 205 W" }).tap();
    // Seven 10-minute blocks: "Workout left" starts at 1:09:5x.
    await saveWorkout(
      page,
      "Long",
      Array.from({ length: 7 }, () => /Tempo/),
    );
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: "Planned workout" }).tap();
    await page
      .getByRole("list", { name: "Recent planned workouts" })
      .getByRole("button")
      .first()
      .tap();
    await startWorkout(page).tap();

    const workoutLeft = page.getByText("Workout left", { exact: true }).locator("+ dd");
    await expect(workoutLeft).toHaveText(/^1:09:\d\d$/);
    // Every value, the time included, fits its own box and the screen: none is cut or spills.
    const spills = await page.locator("main dd").evaluateAll((values) =>
      values.flatMap((value) => {
        const box = value.getBoundingClientRect();
        return value.scrollWidth > value.clientWidth || box.right > window.innerWidth
          ? [`${value.textContent}: ${value.scrollWidth} px in ${value.clientWidth}`]
          : [];
      }),
    );
    expect(spills).toEqual([]);
    // Two columns at every width ("Ride v2", WF-66): the power row no longer shares its width.
    const columns = await page
      .getByText("Workout left", { exact: true })
      .evaluate(
        (label) =>
          getComputedStyle(label.closest("dl") as HTMLElement).gridTemplateColumns.split(" ")
            .length,
      );
    expect(columns).toBe(2);
  });
}
