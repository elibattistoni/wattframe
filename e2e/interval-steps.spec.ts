import { expect, test, type Page } from "@playwright/test";

// Rounds of 2 to 6 steps (WF-67), and intervals saved before it with a work and a recovery.
// The Intervals sheet cannot make a round of three steps yet, so the workout's stored file is
// changed instead.

const sheet = (page: Page) => page.getByRole("dialog");
const goTo = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();

/** A rider with an FTP of 205 W and one planned workout, "Rounds", with these blocks stored. */
async function openWithStored(page: Page, blocks: unknown[]) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goTo(page, "Builder");
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Intervals/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add intervals" }).tap();
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Rounds");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText("Saved · Rounds is in Planned");

  const changed = await page.evaluate(
    (stored) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("Disc");
        open.onerror = () => reject(new Error("no database"));
        open.onsuccess = () => {
          const files = open.result
            .transaction("FileStorage", "readwrite")
            .objectStore("FileStorage");
          const read = files.getAll();
          read.onsuccess = () => {
            const entries = (read.result as { path: string; content?: string }[]).filter((entry) =>
              /\/workout-[^/]*\.json$/.test(entry.path),
            );
            for (const entry of entries) {
              const file = JSON.parse(entry.content ?? "{}") as object;
              files.put({ ...entry, content: JSON.stringify({ ...file, blocks: stored }) });
            }
            files.transaction.oncomplete = () => resolve(entries.length);
          };
        };
      }),
    blocks,
  );
  expect(changed).toBe(1);
  await page.goto("/");
}

test("intervals saved with a work and a recovery open unchanged", async ({ page }) => {
  await openWithStored(page, [
    {
      type: "intervals",
      work: { power: 189 / 205, seconds: 720 },
      recovery: { power: 103 / 205, seconds: 240 },
      repeats: 3,
    },
  ]);
  await page.getByRole("button", { name: /^Rounds/ }).tap();
  await expect(page.getByText("Threshold · 48 min · FTP 205 W")).toBeVisible();
  await expect(page.getByText("Intervals · 3 rounds")).toBeVisible();
  await expect(page.getByText("12:00 at 189 W")).toBeVisible();
  await expect(page.getByText("4:00 at 103 W")).toBeVisible();
  await expect(page.locator("g[data-intervals='3'] rect[data-zone]")).toHaveCount(6);
});

test("a ride with rounds of three steps counts the rounds, and Blocks names each step", async ({
  page,
}) => {
  await page.clock.install();
  await openWithStored(page, [
    {
      type: "intervals",
      steps: [
        { power: 225 / 205, seconds: 60 },
        { power: 190 / 205, seconds: 120 },
        { power: 105 / 205, seconds: 120 },
      ],
      repeats: 2,
    },
  ]);
  await page.getByRole("button", { name: /^Rounds/ }).tap();
  for (const step of ["1:00 at 225 W", "2:00 at 190 W", "2:00 at 105 W"]) {
    await expect(page.getByText(step)).toBeVisible();
  }
  const zones = page.locator("g[data-intervals='2'] rect[data-zone]");
  expect(
    await zones.evaluateAll((bars) => bars.map((bar) => bar.getAttribute("data-zone"))),
  ).toEqual(["5", "4", "1", "5", "4", "1"]);

  await page.getByRole("button", { name: "Start workout" }).tap();
  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(page.getByText("Block 1 of 1 · round 1 of 2")).toBeVisible();
  // Its third step, from 3:00 to 5:00, is still round 1; the fourth starts round 2.
  await page.clock.runFor("03:30");
  await expect(page.getByText("Block 1 of 1 · round 1 of 2")).toBeVisible();
  await page.clock.runFor("02:00");
  await expect(page.getByText("Block 1 of 1 · round 2 of 2")).toBeVisible();

  await page.clock.runFor("04:35");
  await expect(page.getByText("Workout complete")).toBeVisible();
  const rows = page.getByRole("table", { name: "Blocks" }).getByRole("row");
  await expect(rows).toHaveCount(7);
  for (const [index, text] of [
    /VO2max\s*1 of 2 · 1:00/,
    /Threshold\s*1 of 2 · 2:00/,
    /Recovery\s*1 of 2 · 2:00/,
    /VO2max\s*2 of 2 · 1:00/,
    /Threshold\s*2 of 2 · 2:00/,
    /Recovery\s*2 of 2 · 2:00/,
  ].entries()) {
    await expect(rows.nth(index + 1)).toHaveText(text);
  }
});
