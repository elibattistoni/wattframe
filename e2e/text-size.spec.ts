import { expect, test, type Page } from "@playwright/test";
import { STORE_KEY } from "../src/platform/engineStandIn";
import { recordedRide } from "../src/test/recordedRide";

// The smallest text (WF-12): 13 px, 12 px only for badges (bold) and bottom-bar labels,
// and graph labels at least 11 px on a 360 px screen. Graphs scale with the screen, so on a
// 320 px screen their labels are smaller; the rest of the text keeps its size.

const sheet = (page: Page) => page.getByRole("dialog");
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const zoneLists = (page: Page) => page.getByRole("list", { name: /^Power zones/ });

async function goTo(page: Page, name: string) {
  await nav(page).getByRole("button", { name }).tap();
}

async function setFtp(page: Page) {
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
}

/** Opens a block type from the Builder's empty slot: the sheet stays open. */
async function openBlockType(page: Page, type: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await sheet(page).getByRole("button", { name: type }).tap();
}

/**
 * Every text on the page that is too small, as "size · text". Text in a closed sheet or
 * hidden for screen readers only has no size on the screen and is left out. An SVG text is
 * measured as drawn: its size times the graph's scale.
 */
async function tooSmall(page: Page, view: string): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  const found = await page.evaluate(() => {
    const checkGraphs = window.innerWidth >= 360;
    const small: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent?.trim();
      const element = node.parentElement;
      if (!text || !element) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") continue;
      const size = parseFloat(style.fontSize);
      if (element instanceof SVGGraphicsElement) {
        const scale = element.getScreenCTM();
        const drawn = scale ? size * Math.hypot(scale.a, scale.b) : size;
        if (checkGraphs && drawn < 11) small.push(`${drawn.toFixed(1)} px graph · ${text}`);
      } else if (size < 13) {
        // 12 px is for badges (bold) and the bottom bar's labels.
        const badge = Number(style.fontWeight) >= 700 || element.closest('nav[aria-label="Main"]');
        if (size < 12 || !badge) small.push(`${size} px · ${text}`);
      }
    }
    return small;
  });
  return found.map((line) => `${view}: ${line}`);
}

/** Free ride, the Builder with each block type, a planned ride and Profile. */
async function walkTheApp(page: Page): Promise<string[]> {
  const small: string[] = [];
  await page.goto("/");
  small.push(...(await tooSmall(page, "first launch")));
  await setFtp(page);

  await goTo(page, "Builder");
  await openBlockType(page, /Endurance/);
  small.push(...(await tooSmall(page, "zone block sheet")));
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await openBlockType(page, /^Warm-up/);
  small.push(...(await tooSmall(page, "warm-up sheet")));
  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  await openBlockType(page, /^Intervals/);
  small.push(...(await tooSmall(page, "intervals sheet")));
  await sheet(page).getByRole("button", { name: "Add intervals" }).tap();
  await page.getByRole("button", { name: "Add block after the last one" }).tap();
  small.push(...(await tooSmall(page, "add block sheet")));
  await sheet(page)
    .getByRole("button", { name: /^Cool-down/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add cool-down" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  small.push(...(await tooSmall(page, "Builder")));
  await page.getByRole("button", { name: "Save workout" }).tap();
  small.push(...(await tooSmall(page, "save sheet")));
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Tempo");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  await goTo(page, "Workouts");
  small.push(...(await tooSmall(page, "Planned")));
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  small.push(...(await tooSmall(page, "planned workout")));
  await page.getByRole("button", { name: "Start workout" }).tap();
  small.push(...(await tooSmall(page, "Ride ready, planned")));
  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(page.getByRole("img", { name: /^Workout progress/ })).toBeVisible();
  small.push(...(await tooSmall(page, "planned ride")));
  await page.getByRole("main").getByRole("button", { name: "Pause" }).tap();
  small.push(...(await tooSmall(page, "Pause or end?")));
  await sheet(page)
    .getByRole("button", { name: /End and save/ })
    .tap();
  await expect(page.getByRole("region", { name: "Summary" })).toBeVisible();
  small.push(...(await tooSmall(page, "completed ride")));

  await page.goto("/");
  await goTo(page, "Profile");
  small.push(...(await tooSmall(page, "Profile")));
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  small.push(...(await tooSmall(page, "Ride ready, free")));
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  small.push(...(await tooSmall(page, "free ride")));
  await page.getByText("Recovery", { exact: true }).tap();
  small.push(...(await tooSmall(page, "Change zone?")));
  return small;
}

test("no text is smaller than the smallest size on a 360 px screen", async ({ page }) => {
  expect(await walkTheApp(page)).toEqual([]);
});

test("a completed ride's charts and Completed list keep the smallest size", async ({ page }) => {
  const at = new Date(2026, 11, 6, 9).getTime();
  const ride = recordedRide(
    [
      {
        seconds: 600,
        watts: 120,
        heartRate: 115,
        cadence: 86,
        target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
      },
      {
        seconds: 900,
        watts: 140,
        heartRate: 128,
        cadence: 88,
        target: { watts: 140, label: "Z2" },
      },
    ],
    { startedWallMs: at, ftp: 205, name: "Free ride" },
  );
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [
    STORE_KEY,
    JSON.stringify([ride]),
  ] as const);
  await page.goto("/");
  await setFtp(page);
  await page.getByRole("tab", { name: "Completed 1" }).tap();
  const small = await tooSmall(page, "Completed");
  await page
    .getByRole("list", { name: "Completed workouts" })
    .getByRole("button", { name: /Free ride/ })
    .tap();
  await expect(page.getByRole("img", { name: /^Cadence over time/ })).toBeVisible();
  small.push(...(await tooSmall(page, "completed free ride")));
  expect(small).toEqual([]);
});

test.describe("on a 320 px screen", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("no text is smaller than the smallest size", async ({ page }) => {
    expect(await walkTheApp(page)).toEqual([]);
  });

  test("each zone's watt range stays beside its own badge", async ({ page }) => {
    await page.goto("/");
    await setFtp(page);
    for (const view of ["Builder", "Profile"]) {
      await goTo(page, view);
      await page.evaluate(() => document.fonts.ready);
      const overrun = await zoneLists(page).evaluate((list) =>
        [...list.querySelectorAll("li")].flatMap((item) => {
          const range = item.lastElementChild?.getBoundingClientRect();
          const room = item.getBoundingClientRect();
          return range && range.right > room.right + 0.5
            ? [`${item.textContent}: ${(range.right - room.right).toFixed(1)} px over`]
            : [];
        }),
      );
      expect(overrun, view).toEqual([]);
    }
  });
});
