import { expect, test, type Page } from "@playwright/test";

// When each planned workout was last done and how often, on the Planned side: the Planned
// list, the Planned workout view and the Ride ready view's recent workouts (R0.2).

const sheet = (page: Page) => page.getByRole("dialog");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const startWorkout = (page: Page) => page.getByRole("button", { name: "Start workout" });
const plannedRows = (page: Page) =>
  page.getByRole("list", { name: "Planned workouts" }).getByRole("listitem");
const recentRows = (page: Page) =>
  page.getByRole("list", { name: "Recent planned workouts" }).getByRole("listitem");
/**
 * The day of the fake clock, as the app writes it. Midday, so the 30 minutes ridden never
 * cross midnight (or New Year, which would add a year to the dates).
 */
const TODAY = new Date(2026, 5, 15, 12);
const DAY = "15 Jun";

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

/**
 * A rider with an FTP of 205 W and two planned workouts, Tempo then Threshold (the newer),
 * who rides Tempo, the older, to its end from the Ride ready view's recent workouts.
 */
async function rideTheOlderWorkout(page: Page) {
  await page.clock.install({ time: TODAY });
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await saveWorkout(page, "Tempo", [/Recovery/, /Tempo/, /Recovery/]);
  await saveWorkout(page, "Threshold", [/Recovery/, /Threshold/, /Recovery/]);

  // Nothing ridden yet: newest first, and never done.
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await expect(recentRows(page)).toHaveText([/^Threshold.*Never done$/, /^Tempo.*Never done$/]);

  await recentRows(page).getByRole("button", { name: /Tempo/ }).tap();
  await startWorkout(page).tap();
  await expect(page.getByText("Block 1 of 3")).toBeVisible();
  await page.clock.runFor("30:05");
  await expect(page.getByRole("heading", { level: 1, name: "Tempo" })).toBeVisible();
}

test("the Planned list shows when a workout was done, and puts it first", async ({ page }) => {
  await rideTheOlderWorkout(page);
  await page.getByRole("button", { name: "Workouts" }).first().tap();
  await page.getByRole("tab", { name: /^Planned/ }).tap();

  // Ridden last, Tempo comes first: "Done …" in green above "Created …". Threshold was never
  // ridden: "Created …" only.
  await expect(plannedRows(page)).toHaveText([
    new RegExp(`^Tempo.*Done ${DAY}Created ${DAY}$`),
    new RegExp(`^Threshold.*min.*Created ${DAY}$`),
  ]);
  await expect(plannedRows(page).nth(1)).not.toContainText("Done");

  await page.getByRole("button", { name: /Sort/ }).tap();
  await expect(sheet(page)).toContainText(
    "Planned workouts are dated by their latest activity: last done, or created if never done.",
  );
});

test("the Planned workout view counts the rides, and Delete says they are kept", async ({
  page,
}) => {
  await rideTheOlderWorkout(page);
  await page.getByRole("button", { name: "Workouts" }).first().tap();
  await page.getByRole("tab", { name: /^Planned/ }).tap();
  await plannedRows(page)
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  await expect(page.getByRole("heading", { level: 1, name: "Tempo" })).toBeVisible();
  await expect(page.getByText(/^Created .* ·$/).locator("..")).toHaveText(
    new RegExp(`^Created ${DAY} ·Done 1× · last ${DAY}$`),
  );

  await page.getByRole("button", { name: "More actions for this workout" }).tap();
  await sheet(page)
    .getByRole("button", { name: /^Delete/ })
    .tap();
  await expect(sheet(page)).toContainText(
    "It's removed from Planned. Your completed ride of this workout stays in Completed.",
  );
});

test("the Ride ready view's recent workouts say when each was done", async ({ page }) => {
  await rideTheOlderWorkout(page);
  // A new start of the app: no workout chosen, so the recent workouts show.
  await page.reload();
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await expect(recentRows(page)).toHaveText([
    new RegExp(`^Tempo.*Done ${DAY}$`),
    /^Threshold.*Never done$/,
  ]);
});
