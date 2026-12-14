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
 * The only places 12 px text is allowed: bold in ZoneBadge, ZoneFill and the Workouts row's
 * "New" badge, and in the bottom bar's labels. A 12 px text anywhere else fails, bold or not.
 * The build names CSS module classes "_badge_<hash>", so they are matched by that part.
 */
const BADGES = '[class*="_badge_"], [class*="_fill_"], [class*="_nameLine_"] > [class*="_new_"]';
const BOTTOM_BAR = 'nav[aria-label="Main"]';

/**
 * Every text on the page that is too small, as "size · text". Text in a closed sheet, or
 * hidden for screen readers only, isn't on the screen and is left out. An SVG text is
 * measured as drawn: its size times the graph's scale.
 */
async function tooSmall(page: Page, view: string): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  const found = await page.evaluate(
    ([badges, bottomBar]) => {
      const checkGraphs = window.innerWidth >= 360;
      const small: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const text = node.textContent?.trim();
        const element = node.parentElement;
        if (!text || !element || element.closest(".visually-hidden")) continue;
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
          const bold = Number(style.fontWeight) >= 700;
          const allowed = (bold && element.closest(badges)) || element.closest(bottomBar);
          if (size < 12 || !allowed) small.push(`${size} px · ${text}`);
        }
      }
      return small;
    },
    [BADGES, BOTTOM_BAR] as const,
  );
  return found.map((line) => `${view}: ${line}`);
}

/**
 * Every graph label that is cut by its graph's edge or runs into another label, as
 * "cut · text" or "text over text". A label's ink (its letters and digits) is about the middle
 * 60 % of its box, so two labels count as touching only where that part meets.
 */
async function labelClashes(page: Page, view: string): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  const found = await page.evaluate(() => {
    const clashes: string[] = [];
    for (const graph of document.querySelectorAll("svg")) {
      const frame = graph.getBoundingClientRect();
      if (frame.width < 2 || getComputedStyle(graph).visibility === "hidden") continue;
      const labels = [...graph.querySelectorAll("text")].flatMap((label) => {
        const text = label.textContent?.trim();
        const box = label.getBoundingClientRect();
        if (!text || box.width < 1) return [];
        const ink = box.height * 0.2;
        return [
          { text, left: box.left, right: box.right, top: box.top + ink, bottom: box.bottom - ink },
        ];
      });
      for (const label of labels) {
        if (label.left < frame.left - 0.5 || label.right > frame.right + 0.5) {
          clashes.push(`cut · ${label.text}`);
        }
      }
      labels.forEach((one, index) => {
        for (const other of labels.slice(index + 1)) {
          const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
          const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
          // Over 1 px: a label's box has a little room beside its first and last letter.
          if (across > 1 && down > 0.5) clashes.push(`${one.text} over ${other.text}`);
        }
      });
    }
    return clashes;
  });
  return found.map((line) => `${view}: ${line}`);
}

/** Both checks: no text too small, no graph label cut or run into another. */
async function problems(page: Page, view: string): Promise<string[]> {
  return [...(await tooSmall(page, view)), ...(await labelClashes(page, view))];
}

/** Free ride, the Builder with each block type, a planned ride and Profile. */
async function walkTheApp(page: Page): Promise<string[]> {
  const small: string[] = [];
  await page.goto("/");
  small.push(...(await problems(page, "first launch")));
  await setFtp(page);

  await goTo(page, "Builder");
  await openBlockType(page, /Endurance/);
  small.push(...(await problems(page, "zone block sheet")));
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await openBlockType(page, /^Warm-up/);
  small.push(...(await problems(page, "warm-up sheet")));
  await sheet(page).getByRole("button", { name: "Add warm-up" }).tap();
  await openBlockType(page, /^Intervals/);
  small.push(...(await problems(page, "intervals sheet")));
  await sheet(page).getByRole("button", { name: "Add intervals" }).tap();
  await page.getByRole("button", { name: "Add block after the last one" }).tap();
  small.push(...(await problems(page, "add block sheet")));
  await sheet(page)
    .getByRole("button", { name: /^Cool-down/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add cool-down" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  small.push(...(await problems(page, "Builder")));
  await page.getByRole("button", { name: "Save workout" }).tap();
  small.push(...(await problems(page, "save sheet")));
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Tempo");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();

  await goTo(page, "Workouts");
  small.push(...(await problems(page, "Planned")));
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  small.push(...(await problems(page, "planned workout")));
  await page.getByRole("button", { name: "Start workout" }).tap();
  small.push(...(await problems(page, "Ride ready, planned")));
  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(page.getByRole("img", { name: /^Workout progress/ })).toBeVisible();
  small.push(...(await problems(page, "planned ride")));
  await page.getByRole("main").getByRole("button", { name: "Pause" }).tap();
  small.push(...(await problems(page, "Pause or end?")));
  await sheet(page)
    .getByRole("button", { name: /End and save/ })
    .tap();
  await expect(page.getByRole("region", { name: "Summary" })).toBeVisible();
  small.push(...(await problems(page, "completed ride")));

  await page.goto("/");
  await goTo(page, "Profile");
  small.push(...(await problems(page, "Profile")));
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  small.push(...(await problems(page, "Ride ready, free")));
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  small.push(...(await problems(page, "free ride")));
  await page.getByText("Recovery", { exact: true }).tap();
  // The sheet closes itself after five seconds: measure it while it is open.
  await expect(sheet(page)).toBeVisible();
  small.push(...(await problems(page, "Change zone?")));
  await expect(sheet(page)).toBeVisible();
  return small;
}

test("no text is smaller than the smallest size, no graph label cut or overlapping, on a 360 px screen", async ({
  page,
}) => {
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
  const small = await problems(page, "Completed");
  await page
    .getByRole("list", { name: "Completed workouts" })
    .getByRole("button", { name: /Free ride/ })
    .tap();
  await expect(page.getByRole("img", { name: /^Cadence over time/ })).toBeVisible();
  small.push(...(await problems(page, "completed free ride")));
  expect(small).toEqual([]);
});

/** A .zwo file made here, chosen in the Builder's import picker. */
async function importWorkout(page: Page, name: string, steps: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import a .zwo file" }).tap();
  await (
    await chooser
  ).setFiles({
    name: `${name}.zwo`,
    mimeType: "application/xml",
    buffer: Buffer.from(
      `<workout_file><name>${name}</name><sportType>bike</sportType><workout>${steps}</workout></workout_file>`,
    ),
  });
}

/** Saves the Builder's blocks under the imported name and opens them in Planned. */
async function saveAndOpen(page: Page, name: string) {
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("button", { name: /^Save/ }).tap();
  await goTo(page, "Workouts");
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .tap();
  await expect(page.getByRole("img", { name: /^Workout profile/ })).toBeVisible();
}

/**
 * Graphs whose labels sat at the limit of their room (Codex, PR #52): two interval blocks
 * side by side, a workout whose last time label is near the graph's end, and two completed
 * rides, one with a sprint that stretches the power scale.
 */
async function graphsAtTheLimit(page: Page): Promise<string[]> {
  const small: string[] = [];
  const at = new Date(2026, 11, 6, 9).getTime();
  const sprint = recordedRide(
    [
      { seconds: 600, watts: 150, target: { watts: 150, label: "Z2" } },
      { seconds: 15, watts: 650 },
      { seconds: 300, watts: 140 },
    ],
    { startedWallMs: at, ftp: 205, name: "Sprint ride" },
  );
  // 20:35: the last time label, "20 min", is 7 units from the chart's end.
  const long = recordedRide([{ seconds: 1235, watts: 140, target: { watts: 140, label: "Z2" } }], {
    startedWallMs: at + 86_400_000,
    ftp: 205,
    name: "Steady ride",
  });
  // 2:06:22: "120 min" centred just short of where it would end at its tick instead.
  const longer = recordedRide(
    [{ seconds: 7582, watts: 140, target: { watts: 140, label: "Z2" } }],
    {
      startedWallMs: at + 2 * 86_400_000,
      ftp: 205,
      name: "Long ride",
    },
  );
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [
    STORE_KEY,
    JSON.stringify([sprint, long, longer]),
  ] as const);
  await page.goto("/");
  await setFtp(page);

  await goTo(page, "Builder");
  // Two 9:45 interval blocks side by side, each "Intervals · 3 rounds", and 5:30 steady.
  const rounds =
    '<IntervalsT Repeat="3" OnDuration="150" OffDuration="45" OnPower="1" OffPower="0.5"/>';
  await importWorkout(
    page,
    "Two sets",
    `${rounds}${rounds}<SteadyState Duration="330" Power="0.7"/>`,
  );
  await expect(page.getByText("Total 25:00")).toBeVisible();
  small.push(...(await problems(page, "Builder, two interval blocks")));

  // 2:04:30: the last time label, "120 min", is 11.5 units from the graph's end.
  await importWorkout(page, "Long", '<SteadyState Duration="7470" Power="0.6"/>');
  await sheet(page).getByRole("button", { name: "Replace" }).tap();
  await expect(page.getByText("Total 2:04:30")).toBeVisible();
  await saveAndOpen(page, "Long");
  small.push(...(await problems(page, "planned workout, 2:04:30")));

  for (const name of ["Sprint ride", "Steady ride", "Long ride"]) {
    // A workout's or a ride's own view has no bottom bar.
    await page.goto("/");
    await goTo(page, "Workouts");
    await page.getByRole("tab", { name: /^Completed/ }).tap();
    await page
      .getByRole("list", { name: "Completed workouts" })
      .getByRole("button", { name: new RegExp(name) })
      .tap();
    await expect(page.getByRole("img", { name: /^Cadence over time/ })).toBeVisible();
    small.push(...(await problems(page, name)));
  }
  return small;
}

test("graph labels at the limit of their room stay whole and apart", async ({ page }) => {
  expect(await graphsAtTheLimit(page)).toEqual([]);
});

test.describe("on a 320 px screen", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("no text is smaller than the smallest size, no graph label cut or overlapping", async ({
    page,
  }) => {
    expect(await walkTheApp(page)).toEqual([]);
  });

  test("graph labels at the limit of their room stay whole and apart", async ({ page }) => {
    expect(await graphsAtTheLimit(page)).toEqual([]);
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
