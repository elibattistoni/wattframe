import { expect, test, type Page } from "@playwright/test";

// Block change alerts (R0.2 slice 13, board 19 of "Android v1"): in plan mode, 5 s before a
// block change the sound plays (the stand-in counts it) and the edge of the screen pulses in
// the colour of the next block; "Block change alerts" on Profile turns both off.

const sheet = (page: Page) => page.getByRole("dialog");
const bottomBar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const edge = (page: Page) => page.getByTestId("block-change-edge");
const soundsPlayed = (page: Page) =>
  page.evaluate(() => (window as { wattframeAlertSounds?: number[] }).wattframeAlertSounds ?? []);

async function goTo(page: Page, name: string) {
  await bottomBar(page).getByRole("button", { name }).tap();
}

/** A rider with an FTP of 205 W and one planned workout: 10 min Recovery, then 10 min Tempo. */
async function openWithWorkout(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goTo(page, "Builder");
  for (const zone of [/Recovery/, /Tempo/]) {
    await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
    await sheet(page).getByRole("button", { name: zone }).tap();
    await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
    await expect(sheet(page)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("textbox", { name: "Name" }).fill("Tempo");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText("Saved · Tempo is in Planned");
}

async function startTempo(page: Page) {
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Planned workout" }).tap();
  await page
    .getByRole("list", { name: "Recent planned workouts" })
    .getByRole("button", { name: /Tempo/ })
    .tap();
  await page.getByRole("button", { name: "Start workout" }).tap();
  await expect(page.getByText("Block ends in")).toBeVisible();
}

test("5 s before the change the sound plays once and the edge pulses in the next block's colour", async ({
  page,
}) => {
  await page.clock.install();
  await openWithWorkout(page);
  await startTempo(page);

  await page.clock.runFor("09:50");
  await expect(edge(page)).toHaveCount(0);
  expect(await soundsPlayed(page)).toHaveLength(0);

  // 5 s before: the first pulse, in Tempo's green, with the sound.
  await page.clock.runFor("00:05");
  await expect(edge(page)).toHaveAttribute("data-count", /^[45]$/);
  await expect(edge(page)).toHaveCSS("--edge-colour", "#3dd68c");
  await expect(edge(page)).toHaveCSS("animation-duration", "0.6s");
  expect(await soundsPlayed(page)).toHaveLength(1);

  // The longer pulse at the change: a full second. Then the next block, and no second sound.
  await page.clock.runFor("00:05");
  await expect(edge(page)).toHaveAttribute("data-count", "0");
  await expect(edge(page)).toHaveCSS("animation-duration", "1s");
  await expect(page.getByText("Block 2 of 2")).toBeVisible();
  expect(await soundsPlayed(page)).toHaveLength(1);
  await page.clock.runFor("00:02");
  await expect(edge(page)).toHaveCount(0);
});

test("with Remove animations on, the edge stays lit for the last 5 s instead of pulsing", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await openWithWorkout(page);
  await startTempo(page);

  await page.clock.runFor("09:57");
  await expect(edge(page)).toHaveCSS("opacity", "1");
  await expect(edge(page)).toHaveCSS("animation-name", "none");
  const before = await edge(page).getAttribute("data-count");

  // Across a beat: the next second's edge, still lit.
  await page.clock.runFor(1000);
  await expect(edge(page)).not.toHaveAttribute("data-count", before ?? "");
  await expect(edge(page)).toHaveCSS("opacity", "1");

  // At the change it goes dark.
  await page.clock.runFor("00:03");
  await expect(edge(page)).toBeHidden();
  await expect(page.getByText("Block 2 of 2")).toBeVisible();
});

test("Block change alerts off on Profile: no sound and no pulse, and still off after a reload", async ({
  page,
}) => {
  await page.clock.install();
  await openWithWorkout(page);
  await goTo(page, "Profile");
  const alerts = page.getByRole("switch", { name: /Block change alerts/ });
  await expect(alerts).toContainText("Sound and screen edge 5 s before");
  await alerts.tap();
  await expect(alerts).toHaveAttribute("aria-checked", "false");

  await startTempo(page);
  await page.clock.runFor("09:57");
  await expect(page.getByText("Block ends in")).toBeVisible();
  await expect(edge(page)).toHaveCount(0);
  expect(await soundsPlayed(page)).toHaveLength(0);

  // The choice was written meanwhile: it is still off after a reload.
  await page.reload();
  await goTo(page, "Profile");
  await expect(page.getByRole("switch", { name: /Block change alerts/ })).toHaveAttribute(
    "aria-checked",
    "false",
  );
});
