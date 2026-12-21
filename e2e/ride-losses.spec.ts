import { expect, test, type Page } from "@playwright/test";

// Devices lost during a ride (R0.3 slice 10), played on the browser's stand-ins with a window
// event (src/platform/standInEvents.ts). Real losses are checked on the phone.

const KICKR = { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" };
const STRAP = { id: "E1:22:33:44:91:C0", name: "HRM-Pro 91C0" };

type Mode = "free" | "plan";
const MODES: Mode[] = ["free", "plan"];
const SIZES = [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
];

const play = (page: Page, detail: object) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("wattframe.standIn", { detail: d }));
  }, detail);
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const value = (page: Page, label: string) =>
  page.getByRole("main").locator("dt", { hasText: label }).locator("+ dd").first();
const graph = (page: Page) => page.getByRole("img", { name: /Workout progress/ });

async function addBlock(page: Page, zone: RegExp) {
  await page.getByRole("button", { name: /^Add (first block|block after the last one)$/ }).tap();
  await page.getByRole("dialog").getByRole("button", { name: zone }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A ride in the mode given, the trainer and the strap connected and four values shown. */
async function ride(page: Page, mode: Mode, connections: object = {}) {
  await page.addInitScript(
    (devices) => {
      localStorage.setItem("wattframe.standIn.connections", devices);
      localStorage.setItem("wattframe.standIn.devices", JSON.stringify({ permission: "granted" }));
    },
    JSON.stringify({ trainer: KICKR, heartRate: STRAP, ...connections }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await button(page, "Save 205 W").tap();

  await page.getByRole("button", { name: /Open devices$/ }).tap();
  const devices = page.getByRole("dialog", { name: "Devices" });
  await devices.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await devices.getByRole("button", { name: "Connect HRM-Pro 91C0" }).tap();
  await expect(devices.getByText("Connected", { exact: true })).toHaveCount(2);
  await devices.getByRole("button", { name: "Close" }).tap();

  const nav = page.getByRole("navigation", { name: "Main" });
  if (mode === "plan") {
    await nav.getByRole("button", { name: "Builder" }).tap();
    for (const zone of [/Recovery/, /Threshold/, /Tempo/]) await addBlock(page, zone);
    await button(page, "Save workout").tap();
    await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Losses");
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByText("Saved · Losses is in Planned")).toBeVisible();
  }
  await nav.getByRole("button", { name: "Ride" }).tap();
  await page.getByRole("tab", { name: mode === "plan" ? "Planned workout" : "Free ride" }).tap();
  if (mode === "plan")
    await page
      .getByRole("list", { name: "Recent planned workouts" })
      .getByRole("button")
      .first()
      .tap();
  await page.getByRole("button", { name: /^Start / }).tap();
  await expect(button(page, "Pause")).toBeVisible();
  if (mode === "free") {
    // A fourth value, as a planned ride has from the start.
    await button(page, "Shown while riding").tap();
    await page.getByRole("switch", { name: "Average power in zone" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  }
}

/** Nothing is cut off at the side, and each button can be reached and is whole. */
async function allInReach(page: Page, buttons: string[], scroll: boolean) {
  for (const name of buttons) {
    if (scroll) await button(page, name).scrollIntoViewIfNeeded();
    // Scrolled to, a button can be a fraction of a pixel short.
    await expect(button(page, name)).toBeInViewport({ ratio: scroll ? 0.99 : 1 });
  }
  const overflow = await page
    .getByRole("main")
    .evaluate((main) => main.scrollWidth - main.clientWidth);
  expect(overflow).toBe(0);
  const cut = await page
    .locator("main dd")
    .evaluateAll((all) =>
      all.filter((dd) => dd.scrollWidth > dd.clientWidth).map((dd) => dd.textContent),
    );
  expect(cut).toEqual([]);
}

for (const mode of MODES) {
  for (const size of SIZES) {
    const small = size.height < 728;
    const shot = (page: Page, name: string) =>
      page.screenshot({ path: `test-results/loss-${mode}-${size.width}-${name}.png` });

    test(`${mode}, ${size.width} × ${size.height}: the trainer is lost and comes back`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await ride(page, mode);
      await play(page, { lose: "trainer" });

      await expect(page.getByRole("alert")).toContainText("Trainer connection lost");
      await expect(page.getByRole("alert")).toContainText("reconnecting…");
      await expect(value(page, "Power")).toHaveText("—");
      await expect(value(page, "Cadence")).toHaveText("—");
      await expect(value(page, "Heart rate")).toHaveText(/^\d+bpm$/);
      await expect(page.getByText("No data from trainer")).toBeVisible();
      await expect(graph(page)).toHaveCount(0);
      await shot(page, "lost");
      await allInReach(page, ["Resume", "End and save"], small);

      await button(page, "Resume").tap();
      await expect(page.getByText("The trainer is not connected yet.")).toBeVisible();
      await shot(page, "lost-refused");
      await allInReach(page, ["Devices", "Resume", "End and save"], small);

      await play(page, { back: "trainer" });
      await expect(page.getByText("Trainer reconnected")).toBeVisible();
      await expect(value(page, "Cadence")).toHaveText(/rpm$/);
      await expect(page.getByText(/W after Resume$/)).toBeVisible();
      await shot(page, "back");
      await button(page, "Resume").tap();
      await expect(button(page, "Pause")).toBeVisible();
      if (mode === "plan") await expect(graph(page)).toBeVisible();
    });

    test(`${mode}, ${size.width} × ${size.height}: only the strap is lost`, async ({ page }) => {
      await page.setViewportSize(size);
      await ride(page, mode);
      await play(page, { lose: "heart_rate" });

      await expect(page.getByText("Heart rate monitor disconnected")).toBeVisible();
      await expect(value(page, "Heart rate")).toHaveText("—");
      await expect(value(page, "Cadence")).toHaveText(/rpm$/);
      await expect(graph(page)).toHaveCount(0);
      await shot(page, "strap");
      await allInReach(page, ["Pause"], small);
      await play(page, { back: "heart_rate" });
      await expect(page.getByText("Heart rate monitor disconnected")).toHaveCount(0);
    });

    test(`${mode}, ${size.width} × ${size.height}: the trainer refuses control`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await ride(page, mode);
      await play(page, { control: "refuse" });

      await expect(page.getByRole("alert")).toContainText("Trainer control unavailable");
      await expect(value(page, "Cadence")).toHaveText(/rpm$/);
      await button(page, "Resume").tap();
      await expect(page.getByText(/refused control again/)).toBeVisible();
      await shot(page, "control");
      await allInReach(page, ["Resume", "End and save"], small);

      await play(page, { control: "grant" });
      await button(page, "Resume").tap();
      await expect(button(page, "Pause")).toBeVisible();
    });
  }
}

test("plan, 360 × 728: a ride on hold fits without scrolling, also with a refused Resume", async ({
  page,
}) => {
  const hidden = () =>
    page.getByRole("main").evaluate((main) => main.scrollHeight - main.clientHeight);
  await ride(page, "plan");
  await play(page, { lose: "trainer" });
  await button(page, "Resume").tap();
  await expect(button(page, "Devices")).toBeVisible();
  expect(await hidden()).toBe(0);
  await play(page, { back: "trainer" });
  await button(page, "Resume").tap();
  await expect(button(page, "Pause")).toBeVisible();
  await play(page, { control: "refuse" });
  await button(page, "Resume").tap();
  await expect(page.getByText(/refused control again/)).toBeVisible();
  expect(await hidden()).toBe(0);
});

test("plan, 320 × 568: a hold shows its reason even from below Pause", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await ride(page, "plan");
  // Two of the four values are below Pause on this phone: scroll down to them.
  const main = page.getByRole("main");
  await main.evaluate((element) => (element.scrollTop = element.scrollHeight));
  expect(await main.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  await play(page, { lose: "trainer" });
  await expect(page.getByRole("alert")).toContainText("Trainer connection lost");
  expect(await main.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
});

test("Bluetooth goes off during a ride: the notice says so, and the ride ends and saves", async ({
  page,
}) => {
  await ride(page, "plan");
  await play(page, { bluetooth: "off" });
  await expect(page.getByRole("alert")).toContainText(/Paused at .* · Bluetooth is off/);
  await expect(value(page, "Heart rate")).toHaveText("—");
  await page.screenshot({ path: "test-results/loss-bluetooth.png" });
  await button(page, "End and save").tap();
  await expect(button(page, "End and save")).toHaveCount(0);
  await expect(page.getByText("saved in Completed")).toBeVisible();
});

for (const size of SIZES) {
  test(`${size.width} × ${size.height}: the Paused sheet leads to Devices, and back returns to it`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await ride(page, "free");
    await button(page, "Pause").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Pause", exact: true }).tap();
    const paused = page.getByRole("dialog", { name: "Paused" });
    await expect(paused).toBeVisible();
    await play(page, { bluetooth: "off" });
    await expect(paused.getByRole("alert")).toContainText("Bluetooth is off");
    await paused.evaluate((sheet) =>
      Promise.all(sheet.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await page.screenshot({ path: `test-results/loss-paused-${size.width}.png` });
    for (const name of ["Resume", "End and save", "Discard ride", "Devices"])
      await expect(paused.getByRole("button", { name })).toBeInViewport({ ratio: 1 });

    const opener = paused.getByRole("button", { name: "Devices" });
    await opener.tap();
    const devices = page.getByRole("dialog", { name: "Devices" });
    await devices.getByRole("button", { name: "Turn on Bluetooth" }).tap();
    await expect(devices.getByText("Connected", { exact: true })).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(devices).toHaveCount(0);
    await expect(paused).toBeVisible();
    await expect(opener).toBeFocused();
    await expect(paused.getByRole("alert")).toHaveCount(0);
    await paused.getByRole("button", { name: "Resume" }).tap();
    await expect(button(page, "Pause")).toBeVisible();
  });
}

for (const answer of ["grant", "refuse"] as const) {
  test(`Devices open over the Paused sheet while Resume waits (${answer}): one back, focus on the pill`, async ({
    page,
  }) => {
    await ride(page, "free");
    await button(page, "Pause").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Pause", exact: true }).tap();
    const paused = page.getByRole("dialog", { name: "Paused" });
    await expect(paused).toBeVisible();
    await play(page, { control: answer });
    // Both taps in one go: the trainer answers a second after Resume.
    await paused.evaluate((sheet) => {
      const named = (name: string) =>
        [...sheet.querySelectorAll("button")].find((b) => b.textContent.trim() === name);
      named("Resume")?.click();
      named("Devices")?.focus();
      named("Devices")?.click();
    });
    const devices = page.getByRole("dialog", { name: "Devices" });
    await expect(devices).toBeVisible();
    await expect(paused).toHaveCount(0);
    await expect(devices).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(devices).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Open devices$/ })).toBeFocused();
    await expect(button(page, answer === "grant" ? "Pause" : "Resume")).toBeVisible();
  });
}

for (const mode of MODES) {
  test(`${mode}: a trainer without cadence gives Cadence's place to another value`, async ({
    page,
  }) => {
    await ride(page, mode, { trainerWithoutCadence: true });
    await expect(page.locator("main dt", { hasText: "Cadence" })).toHaveCount(0);
    await button(page, "Shown while riding").tap();
    const sheet = page.getByRole("dialog", { name: "Shown while riding" });
    await expect(sheet.getByText("Unavailable")).toBeVisible();
    await expect(sheet.getByRole("switch", { name: "Cadence" })).toHaveCount(0);
    await page.screenshot({ path: `test-results/loss-no-cadence-${mode}.png` });
    await sheet.getByRole("switch", { name: "Energy" }).tap();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(value(page, "Energy")).toBeVisible();
    await allInReach(page, ["Pause"], false);
  });
}
