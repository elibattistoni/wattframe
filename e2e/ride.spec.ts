import { expect, test, type Page } from "@playwright/test";

// In a browser the engine's stand-in (src/platform/engineStandIn.ts) runs the ride: one
// second at a time, with a simulated rider who follows the target within a few seconds.

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

async function goTo(page: Page, destination: string) {
  await mainNav(page).getByRole("button", { name: destination }).tap();
}

/**
 * Opens the app as a rider with an FTP of 205 W, on the Ride tab's Free ride. The first time
 * the Ride ready view opens on Planned workout.
 */
async function openRide(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
  await goTo(page, "Ride");
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Planned workout");
  await page.getByRole("tab", { name: "Free ride" }).tap();
}

/** The live power: the first value of the ride view, a number or "—". */
const power = (page: Page) => page.locator("dd").first().locator("span").first();

/** The Ride view's own Pause, not the one on "Pause or end?". */
const pauseButton = (page: Page) => page.getByRole("main").getByRole("button", { name: "Pause" });

/** Pause, then Pause on "Pause or end?": the Paused sheet opens. */
async function pauseRide(page: Page) {
  await pauseButton(page).tap();
  await page
    .getByRole("dialog", { name: "Pause or end?" })
    .getByRole("button", { name: "Pause" })
    .tap();
  await expect(page.getByRole("dialog", { name: "Paused" })).toBeVisible();
}

test("Free ride starts a ride in a zone, without the bottom bar", async ({ page }) => {
  await openRide(page);

  await expect(page.getByRole("tab", { name: "Free ride" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("radio", { name: /Warm-up/ })).toBeChecked();
  await expect(page.getByText("Power ramps up · 10 min, 92→154 W")).toBeVisible();
  await expect(page.getByText("186–215 W")).toBeVisible();

  await page.getByText("Threshold").tap();
  await expect(page.getByRole("radio", { name: /Threshold/ })).toBeChecked();

  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(page.getByText("Target 200 W")).toBeVisible();
  await expect(page.getByText("Z4 Threshold")).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);
  // The simulated rider follows the trainer: the power climbs towards 200 W.
  await expect
    .poll(async () => Number(await power(page).textContent()), { timeout: 8000 })
    .toBeGreaterThan(180);
  await expect(page.getByText("Elapsed time").locator("+ dd")).not.toHaveText("0:00");

  // System back does nothing to the ride: a note says how to stop it.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Use Pause to stop the ride")).toBeVisible();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(page.getByText("Use Pause to stop the ride")).toBeHidden({ timeout: 5000 });
});

test("Pause, then Resume: the ride time stands still while paused", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Elapsed time").locator("+ dd")).toHaveText("0:02", {
    timeout: 5000,
  });

  await pauseButton(page).tap();
  const ask = page.getByRole("dialog", { name: "Pause or end?" });
  await expect(ask.getByText(/^Free ride · 0:0\d$/)).toBeVisible();
  await ask.getByRole("button", { name: "Pause" }).tap();
  const paused = page.getByRole("dialog", { name: "Paused" });
  await expect(paused).toBeVisible();
  await expect(ask).toHaveCount(0);

  const stoppedAt = await paused.getByText(/ done$/).textContent();
  await page.waitForTimeout(2200);
  await expect(paused.getByText(/ done$/)).toHaveText(stoppedAt ?? "");

  await paused.getByRole("button", { name: "Resume" }).tap();
  await expect(paused).toHaveCount(0);
  await expect(pauseButton(page)).toBeFocused();
  await expect(page.getByText("Elapsed time").locator("+ dd")).not.toHaveText(
    (stoppedAt ?? "").replace(" done", ""),
    { timeout: 3000 },
  );
});

test("the Paused sheet cannot be closed with back, a tap outside or a swipe", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await pauseRide(page);
  const paused = page.getByRole("dialog", { name: "Paused" });

  await page.keyboard.press("Escape");
  await expect(paused).toBeVisible();
  // A tap above the sheet, on the dimmed view.
  await page.touchscreen.tap(180, 40);
  await expect(paused).toBeVisible();
  // A swipe down from its title.
  const title = await paused.getByRole("heading", { name: "Paused" }).boundingBox();
  if (title) {
    await page.mouse.move(title.x + 10, title.y + 5);
    await page.mouse.down();
    await page.mouse.move(title.x + 10, title.y + 300, { steps: 8 });
    await page.mouse.up();
  }
  await expect(paused).toBeVisible();
  await expect(paused.getByRole("button", { name: "Resume" })).toBeInViewport({ ratio: 1 });
  // The view behind cannot be used.
  await expect(pauseButton(page)).not.toBeFocused();
  await paused.getByRole("button", { name: "Resume" }).tap();
});

test("Discard asks first, then opens the Ride ready view on Free ride", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  // The warm-up: its target rises from 92 W over 10 minutes; a few seconds in it is near it.
  await expect(page.getByText(/^Target (9\d|10\d) W$/)).toBeVisible();
  await pauseRide(page);

  await page.getByRole("button", { name: "Discard ride" }).tap();
  const ask = page.getByRole("dialog", { name: "Discard this ride?" });
  await expect(ask.getByText(/of riding will not be saved/)).toBeVisible();
  await ask.getByRole("button", { name: "Keep ride" }).tap();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Paused" })).toBeVisible();

  await page.getByRole("button", { name: "Discard ride" }).tap();
  await page
    .getByRole("dialog", { name: "Discard this ride?" })
    .getByRole("button", { name: "Discard" })
    .tap();
  await expect(page.getByRole("button", { name: "Start free ride" })).toBeVisible();
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Free ride");
  await expect(page.getByRole("heading", { name: "Free ride" })).toBeFocused();
  await expect(page.getByText("Ride saved")).toHaveCount(0);
  await expect(mainNav(page)).toBeVisible();
});

test("End and save lands on the ride's Completed view with its message", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  // A few seconds ridden, so the ride has a summary to show.
  await expect(page.getByText(/^Target (9\d|10\d) W$/)).toBeVisible();
  await page.waitForTimeout(3_000);
  await pauseButton(page).tap();
  await page
    .getByRole("dialog", { name: "Pause or end?" })
    .getByRole("button", { name: "End and save" })
    .tap();

  await expect(page.getByRole("heading", { level: 1, name: "Free ride" })).toBeVisible();
  await expect(page.getByText("Workout complete")).toBeVisible();
  await expect(page.getByText("saved in Completed")).toBeVisible();
  await expect(page.getByRole("region", { name: "Summary" })).toBeVisible();
  await expect(page.getByText("Ride saved")).toHaveCount(0);
  await expect(mainNav(page)).toHaveCount(0);

  // ‹ Workouts: the Completed list, with the ride on it.
  await page.getByRole("button", { name: /Workouts/ }).tap();
  await expect(page.getByRole("tab", { name: "Completed 1", selected: true })).toBeVisible();
  // The list reads the new ride again; its row then gets the focus.
  await expect(
    page
      .getByRole("list", { name: "Completed workouts" })
      .getByRole("button", { name: /Free ride/ }),
  ).toBeFocused();
  await expect(mainNav(page)).toBeVisible();
});

test("+ raises the target by 5 W; crossing a zone limit changes the zone without asking", async ({
  page,
}) => {
  await openRide(page);
  // Z4 at 205 W FTP: 186–215 W; the tile starts at 200 W.
  await page.getByText("Threshold").tap();
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Target 200 W")).toBeVisible();

  const plus = page.getByRole("button", { name: "Increase target by 5 watts" });
  for (let tap = 0; tap < 4; tap++) await plus.tap();
  await expect(page.getByText("Target 220 W")).toBeVisible();
  await expect(page.getByText("Z5 VO2max")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Decrease target by 5 watts" }).tap();
  await expect(page.getByText("Target 215 W")).toBeVisible();
  await expect(page.getByText("Z4 Threshold")).toBeVisible();
});

test("a ride put on hold by leaving the app says so and resumes with Resume", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();

  // The page goes out of sight, as when the rider switches app, and comes back.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(
    page.getByText("WattFrame was interrupted · Resume when you are ready"),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Resume" }).tap();
  await expect(pauseButton(page)).toBeVisible();
});

test("without an FTP, Start asks for it first and starts nothing", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  await expect(page.getByText("Power ramps up · 10 min, 45→75% FTP")).toBeVisible();

  await page.getByRole("button", { name: "Start free ride" }).tap();
  const sheet = page.getByRole("dialog", { name: "Set your FTP" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await sheet.getByRole("button", { name: "Save 205 W" }).tap();

  await expect(sheet).toBeHidden();
  await expect(page.getByText("Power ramps up · 10 min, 92→154 W")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start free ride" })).toBeVisible();
  await expect(page.getByText("Riding", { exact: true })).toHaveCount(0);
});

/**
 * The mode saved in ride.json, read where Capacitor keeps the app's files in a browser
 * (IndexedDB "Disc"), or null while there is none.
 */
function savedMode(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string | null>((resolve) => {
        const open = indexedDB.open("Disc");
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const read = open.result
            .transaction("FileStorage", "readonly")
            .objectStore("FileStorage")
            .getAll();
          read.onerror = () => resolve(null);
          read.onsuccess = () => {
            const file = (read.result as { path: string; content?: string }[]).find((entry) =>
              entry.path.endsWith("/ride.json"),
            );
            resolve(file?.content ? (JSON.parse(file.content) as { mode: string }).mode : null);
          };
        };
      }),
  );
}

async function restartOnRide(page: Page) {
  await page.goto("/");
  await goTo(page, "Ride");
}

test("the view opens on the tab chosen last, also after a restart", async ({ page }) => {
  await openRide(page);
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await expect(page.getByRole("heading", { name: "Choose a workout" })).toBeVisible();
  // The choice is written in the background: the restart waits until it is on the phone.
  await expect.poll(() => savedMode(page)).toBe("plan");

  await restartOnRide(page);
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Planned workout");

  await page.getByRole("tab", { name: "Free ride" }).tap();
  await expect.poll(() => savedMode(page)).toBe("free");
  await restartOnRide(page);
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Free ride");
});

for (const size of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`at ${size.width} × ${size.height} Start is in reach without scrolling, and the last tile can be chosen`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openRide(page);

    await expect(page.getByRole("button", { name: "Start free ride" })).toBeInViewport({
      ratio: 1,
    });
    // The tiles scroll under the pinned Start bar.
    await page.getByText("Anaerobic").scrollIntoViewIfNeeded();
    await page.getByText("Anaerobic").tap();
    await expect(page.getByRole("radio", { name: /Anaerobic/ })).toBeChecked();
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
  test(`at ${size.width} × ${size.height} the Ride view has Pause in reach, and nothing runs off the side`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openRide(page);
    await page.getByRole("button", { name: "Start free ride" }).tap();

    await expect(pauseButton(page)).toBeInViewport({ ratio: 1 });
    const plus = page.getByRole("button", { name: "Increase target by 5 watts" });
    await plus.scrollIntoViewIfNeeded();
    await expect(plus).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    await pauseRide(page);
    for (const name of ["Resume", "End and save", "Discard ride"]) {
      await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    }
  });
}

for (const size of [
  { width: 320, height: 568 },
  { width: 360, height: 728 },
  { width: 412, height: 915 },
]) {
  test(`at ${size.width} × ${size.height} Pause stays put when the power and the target reach three digits`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openRide(page);
    await page.getByText("Recovery").tap();
    await page.getByRole("button", { name: "Start free ride" }).tap();
    const minus = page.getByRole("button", { name: "Decrease target by 5 watts" });
    const plus = page.getByRole("button", { name: "Increase target by 5 watts" });
    // From the top of the ride's own section: a tap may scroll the view (main), which moves
    // Pause on the screen but not in the layout.
    const pauseY = () =>
      pauseButton(page).evaluate(
        (button) =>
          button.getBoundingClientRect().y -
          (button.closest("section")?.getBoundingClientRect().y ?? 0),
      );
    const target = page.getByText(/^Target \d+ W$/);
    // Whether the watts sit on a line of their own, under "Target".
    const watts = () =>
      target.evaluate((line) => {
        const label = document.createRange();
        label.selectNodeContents(line.firstChild as Node);
        const strong = line.querySelector("strong") as HTMLElement;
        return strong.getBoundingClientRect().top >= label.getBoundingClientRect().bottom - 1
          ? "own line"
          : "same line";
      });

    // Two digits: the target at 85 W, and the rider follows it.
    for (let tap = 0; tap < 4; tap++) await minus.tap();
    await expect(target).toHaveText("Target 85 W");
    await expect.poll(async () => power(page).textContent(), { timeout: 8000 }).toMatch(/^\d\d$/);
    const before = await pauseY();

    // Three digits for both: 155 W, and the power climbs past 100 W.
    for (let tap = 0; tap < 14; tap++) await plus.tap();
    await expect(target).toHaveText("Target 155 W");
    await expect.poll(async () => power(page).textContent(), { timeout: 8000 }).toMatch(/^\d\d\d$/);
    expect(await pauseY()).toBe(before);
    // Under 360 px the watts always take their own line; from 360 px they stay beside "Target".
    expect(await watts()).toBe(size.width < 360 ? "own line" : "same line");
    // The view scrolls inside main, so overflow is measured there, not on the page.
    const overflow = await page
      .getByRole("main")
      .evaluate((main) => main.scrollWidth - main.clientWidth);
    expect(overflow).toBe(0);
  });
}

test("with a real trainer remembered but not connected, nothing connects by itself and Start waits", async ({
  page,
}) => {
  // What a debug build remembers after the rider's Connect (R0.3 slice 7), in the stand-in's
  // storage. Nothing connects it by itself: only the rider's Connect does (slice 8's screens).
  await page.addInitScript(() => {
    localStorage.setItem(
      "wattframe.standIn.connections",
      JSON.stringify({ trainer: { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 5A1B" } }),
    );
  });
  await openRide(page);
  // Not the simulated trainer, so no line about it, and no fallback to it.
  await expect(page.getByText("Simulated trainer", { exact: true })).toHaveCount(0);
  const start = page.getByRole("button", { name: "Start free ride" });
  await expect(page.getByText("Connect your trainer to start.")).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(page.getByText("Connect your trainer to start.")).toBeVisible();
  await expect(start).toBeDisabled();
});
