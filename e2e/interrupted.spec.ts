import { expect, test, type Page } from "@playwright/test";
import { STORE_KEY } from "../src/platform/engineStandIn";
import { interruptedRide, recordedRide } from "../src/test/recordedRide";

// In a browser the engine is the stand-in: an interrupted ride is a stored ride with no end,
// put there before the app opens, as the phone finds a ride without an end file at launch.
// The real case (the app stopped during a ride) needs the phone.

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();

const interrupted = interruptedRide(
  [
    { seconds: 10 * 60, watts: 160 },
    { seconds: 60, watts: 0, state: "paused" },
    { seconds: 20 * 60 + 18, watts: 230 },
  ],
  { startedWallMs: at(8, 18, 42), name: "Free ride" },
);
const completed = recordedRide([{ seconds: 40 * 60, watts: 120 }], {
  startedWallMs: at(2, 18),
  name: "Easy spin",
});

const sheet = (page: Page) => page.getByRole("dialog", { name: "Your last ride was interrupted" });

async function launch(page: Page) {
  // In 2026, the rides' year: a ride of another year is written with its year. The timers
  // keep running.
  await page.clock.setFixedTime(new Date(2026, 11, 9, 12));
  // Only the first load plants the rides: a reload finds what the app left.
  await page.addInitScript(
    ([key, text]) => {
      if (sessionStorage.getItem("planted") !== null) return;
      sessionStorage.setItem("planted", "1");
      localStorage.setItem(key, text);
    },
    [STORE_KEY, JSON.stringify([completed, interrupted])] as const,
  );
  await page.goto("/");
}

test("at launch the sheet offers the interrupted ride, and fits a small phone", async ({
  page,
}) => {
  await launch(page);
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByText("Free ride · Tue 8 Dec, 18:42")).toBeVisible();
  await expect(
    sheet(page).getByText(
      "WattFrame was closed during the ride. 30:18 were recorded and are safe.",
    ),
  ).toBeVisible();
  for (const name of ["Save what was recorded", "Discard ride"]) {
    await expect(sheet(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  // No text runs out of its box.
  const overflowing = await sheet(page)
    .locator("p, h2, button")
    .evaluateAll((elements) => elements.filter((el) => el.scrollWidth > el.clientWidth).length);
  expect(overflowing).toBe(0);
});

test("Save what was recorded opens the ride, which is then listed in Completed", async ({
  page,
}) => {
  await launch(page);
  await sheet(page).getByRole("button", { name: "Save what was recorded" }).tap();
  await expect(page.getByRole("heading", { level: 1, name: "Free ride" })).toBeAttached();
  await expect(page.getByText("Ride saved")).toBeVisible();
  await expect(page.getByText("· in Completed")).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Workouts" }).tap();
  const rows = page.getByRole("list", { name: "Completed workouts" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveText(/Free ride.*Tue 8 Dec/);

  // The next launch has nothing to offer.
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Planned/ })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test("Discard ride asks first, then removes the ride", async ({ page }) => {
  await launch(page);
  await sheet(page).getByRole("button", { name: "Discard ride" }).tap();
  const confirm = page.getByRole("dialog", { name: "Discard this ride?" });
  await expect(
    confirm.getByText("30:18 of riding will not be saved.", { exact: false }),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Discard", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);

  await page.getByRole("tab", { name: /^Completed/ }).tap();
  await expect(
    page.getByRole("list", { name: "Completed workouts" }).getByRole("listitem"),
  ).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Planned/ })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test("system back closes the sheet and decides nothing: it comes back at the next launch", async ({
  page,
}) => {
  await launch(page);
  await expect(sheet(page)).toBeVisible();
  // Escape stands in for Android's system back.
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await page.reload();
  await expect(sheet(page)).toBeVisible();
});

test("the sheet at launch shows no focus mark before the first key", async ({ page }) => {
  await launch(page);
  await expect(sheet(page)).toBeVisible();
  // The sheet took the focus itself, which Chromium counts as keyboard focus at launch.
  const panel = sheet(page).locator("section");
  await expect(panel).toBeFocused();
  expect(await panel.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  await expect(panel).toHaveCSS("outline-style", "none");

  // With a keyboard, the sheet shows where the focus is.
  await page.keyboard.press("Shift");
  await expect(panel).toBeFocused();
  await expect(panel).toHaveCSS("outline-style", "solid");
});
