import { expect, test, type Page } from "@playwright/test";

// In a browser the engine's stand-in (src/platform/engineStandIn.ts) runs the ride: one
// second at a time, with a simulated rider who follows the target within a few seconds.

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

async function goTo(page: Page, destination: string) {
  await mainNav(page).getByRole("button", { name: destination }).tap();
}

/** Opens the app as a rider with an FTP of 205 W, on the Ride tab. */
async function openRide(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
  await goTo(page, "Ride");
}

/** The live power: the first value of the ride view, a number or "—". */
const power = (page: Page) => page.locator("dd").first().locator("span").first();

test("the Ride tab opens on Free ride, starts a ride in a zone and discards it", async ({
  page,
}) => {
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
  await expect(page.getByText("Riding", { exact: true })).toBeVisible();
  await expect(page.getByText("200 W")).toBeVisible();
  // The simulated rider follows the trainer: the power climbs towards 200 W.
  await expect
    .poll(async () => Number(await power(page).textContent()), { timeout: 8000 })
    .toBeGreaterThan(180);

  // The ride keeps running while the rider is elsewhere, and is shown again on return.
  await goTo(page, "Workouts");
  await goTo(page, "Ride");
  await expect(page.getByText("Riding", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start free ride" })).toHaveCount(0);

  await page.getByRole("button", { name: "Discard ride" }).tap();
  await expect(page.getByRole("button", { name: "Start free ride" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Free ride" })).toBeFocused();
});

test("the warm-up starts as a ramp from 92 W", async ({ page }) => {
  await openRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();

  await expect(page.getByText("Riding", { exact: true })).toBeVisible();
  // The target rises over the 10 minutes, from 92 W; a few seconds in it is still near it.
  await expect(page.getByText(/^(9\d|10\d) W$/)).toBeVisible();
  await page.getByRole("button", { name: "Discard ride" }).tap();
});

test("without an FTP, Start asks for it first and starts nothing", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "Ride");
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
  await expect(page.getByRole("heading", { name: "Planned workout" })).toBeVisible();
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
