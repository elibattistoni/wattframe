import { expect, test, type Locator, type Page } from "@playwright/test";

// The device status pill, the Devices sheet and the Ride ready view's trainer notice (R0.3
// slice 9), on the browser's stand-ins. Real Bluetooth is checked on the phone.

const SEARCH_SCRIPT = "wattframe.standIn.devices";
const CONNECTIONS = "wattframe.standIn.connections";
const KICKR = { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" };
const STRAP = { id: "E1:22:33:44:91:C0", name: "HRM-Pro 91C0" };
const SENSOR = { id: "D0:11:22:33:77:D1", name: null };

async function open(page: Page, connections: object = {}, search: object = {}) {
  await page.addInitScript(
    ([c, cv, s, sv]) => {
      localStorage.setItem(c, cv);
      localStorage.setItem(s, sv);
    },
    [
      CONNECTIONS,
      JSON.stringify(connections),
      SEARCH_SCRIPT,
      JSON.stringify({ permission: "granted", ...search }),
    ] as const,
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
}

const goTo = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();
const pill = (page: Page) => page.getByRole("button", { name: /Open devices$/ });
const sheetOf = (page: Page) => page.getByRole("dialog", { name: "Devices" });
const atRest = (sheet: Locator) =>
  sheet.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );

for (const tab of ["Planned workout", "Free ride"]) {
  test(`${tab}: Start waits for the trainer, which Connect in the notice reaches through the sheet`, async ({
    page,
  }) => {
    await open(page, { trainer: KICKR });
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: tab }).tap();
    const panel = page.getByRole("tabpanel", { name: tab });
    const start = panel.getByRole("button", { name: /^Start / });
    await expect(start).toBeDisabled();
    await expect(panel.getByText("Trainer not connected")).toBeVisible();

    await panel.getByRole("button", { name: "Connect", exact: true }).tap();
    await sheetOf(page).getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
    await expect(sheetOf(page).getByRole("listitem").first()).toContainText("Connected");
    await sheetOf(page).getByRole("button", { name: "Close" }).tap();
    await expect(panel.getByText("Trainer not connected")).toHaveCount(0);
    // The notice and its Connect are gone: the pill has the focus.
    await expect(pill(page)).toBeFocused();
    await expect(pill(page)).toHaveAccessibleName(/Trainer connected\./);
    if (tab === "Free ride") await expect(start).toBeEnabled();
  });

  test(`${tab}: with no trainer added the ride is a labelled demo`, async ({ page }) => {
    await open(page);
    await goTo(page, "Ride");
    await page.getByRole("tab", { name: tab }).tap();
    const panel = page.getByRole("tabpanel", { name: tab });
    await expect(panel.getByText("Simulated trainer", { exact: true })).toBeInViewport({
      ratio: 1,
    });
  });
}

test("a build without real devices has no pill, and its rides are labelled", async ({ page }) => {
  await open(page, { available: false });
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  const panel = page.getByRole("tabpanel", { name: "Free ride" });
  await expect(panel.getByText("Simulated trainer", { exact: true })).toBeVisible();
  await expect(pill(page)).toHaveCount(0);
});

test("Bluetooth off: turning it on connects nothing until the rider does", async ({ page }) => {
  await open(page, { trainer: KICKR }, { bluetooth: "off" });
  await expect(pill(page)).toHaveAccessibleName(
    "Bluetooth off. Trainer not connected. Heart rate monitor not connected. Open devices",
  );
  await pill(page).tap();
  const sheet = sheetOf(page);
  await expect(sheet.getByText("Bluetooth is off", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Turn on Bluetooth" }).tap();
  await expect(sheet.getByText("Bluetooth is on", { exact: true })).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(sheet.getByRole("button", { name: "Connect KICKR CORE 4F2A" })).toBeVisible();
});

test("Bluetooth off: both Ride tabs say so instead of asking to pedal, and open Devices", async ({
  page,
}) => {
  await open(page, { trainer: KICKR }, { bluetooth: "off" });
  await goTo(page, "Ride");
  for (const tab of ["Planned workout", "Free ride"]) {
    await page.getByRole("tab", { name: tab }).tap();
    const panel = page.getByRole("tabpanel", { name: tab });
    await expect(panel.getByText("Bluetooth is off")).toBeVisible();
    await expect(panel.getByText(/Pedal to wake it/)).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /^Start / })).toBeDisabled();
    await panel.getByRole("button", { name: "Devices", exact: true }).tap();
    await sheetOf(page).getByRole("button", { name: "Close" }).tap();
  }
});

test("the pill is there during a ride, and its sheet leaves the ride alone", async ({ page }) => {
  await open(page, { trainer: KICKR });
  await pill(page).tap();
  await sheetOf(page).getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await expect(sheetOf(page).getByRole("listitem").first()).toContainText("Connected");
  await sheetOf(page).getByRole("button", { name: "Close" }).tap();
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  await page.getByRole("button", { name: "Start free ride" }).tap();
  const notNow = page.getByRole("button", { name: "Not now" });
  const pause = page.getByRole("button", { name: "Pause" });
  await expect(pause.or(notNow)).toBeVisible();
  if (await notNow.isVisible()) await notNow.tap();
  await expect(pause).toBeVisible();

  await pill(page).tap();
  await expect(sheetOf(page).getByRole("button", { name: "Manage devices" })).toHaveCount(0);
  await sheetOf(page).getByRole("button", { name: "Close" }).tap();
  await expect(pause).toBeVisible();
});

test("Manage devices goes to Profile, and the Builder's workout is still there after", async ({
  page,
}) => {
  await open(page);
  await goTo(page, "Builder");
  await page.getByRole("button", { name: "Add first block" }).tap();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Endurance/ })
    .tap();
  await page.getByRole("dialog").getByRole("button", { name: "Add block", exact: true }).tap();
  const block = page.getByRole("button", { name: /^Block 1 of 1/ });
  await expect(block).toBeVisible();

  await pill(page).tap();
  await sheetOf(page).getByRole("button", { name: "Manage devices" }).tap();
  await expect(page.getByRole("region", { name: "Devices" })).toBeVisible();
  await goTo(page, "Builder");
  await expect(block).toBeVisible();
});

for (const width of [360, 320]) {
  test(`at ${width} px the pill with four icons fits beside the name, and the sheet's last button is in reach`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 360 ? 728 : 640 });
    await open(page, { trainer: KICKR, heartRate: STRAP, cadence: SENSOR }, { bluetooth: "off" });
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "48px"),
    );
    const edges = (element: Locator) =>
      element.evaluate((el) => {
        const { left, right, height } = el.getBoundingClientRect();
        return { left, right, height };
      });
    const target = await edges(pill(page));
    const name = await edges(page.getByText("WattFrame", { exact: true }));
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.right).toBeLessThanOrEqual(width);
    expect(name.right).toBeLessThanOrEqual(target.left);

    await pill(page).tap();
    const panel = sheetOf(page).locator(":scope > section");
    await atRest(panel);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const manage = sheetOf(page).getByRole("button", { name: "Manage devices" });
    await manage.scrollIntoViewIfNeeded();
    await expect(manage).toBeInViewport({ ratio: 1 });
    expect(await manage.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      (width === 360 ? 728 : 640) - 48,
    );
  });
}

test("with text at 130 %, the pill, the notice's Connect and Start stay on a 360 px screen", async ({
  page,
}) => {
  await open(page, { trainer: KICKR, heartRate: STRAP, cadence: SENSOR });
  // Android scales every text in the web view; here the type scale's tokens are.
  await page.evaluate(() => {
    const root = document.documentElement;
    for (const name of [
      "display",
      "number",
      "title",
      "header",
      "label",
      "body",
      "detail",
      "field",
      "badge",
    ]) {
      const token = getComputedStyle(root).getPropertyValue(`--text-${name}`);
      root.style.setProperty(
        `--text-${name}`,
        token.replace(/([\d.]+)px/, (_, size: string) => `${Number(size) * 1.3}px`),
      );
    }
  });
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
  const panel = page.getByRole("tabpanel", { name: "Free ride" });
  const connect = panel.getByRole("button", { name: "Connect", exact: true });
  for (const control of [pill(page), connect, panel.getByRole("button", { name: /^Start / })]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(await page.getByRole("main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(
    0,
  );

  await connect.tap();
  const section = sheetOf(page).locator(":scope > section");
  await atRest(section);
  expect(await section.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const manage = sheetOf(page).getByRole("button", { name: "Manage devices" });
  await manage.scrollIntoViewIfNeeded();
  await expect(manage).toBeInViewport({ ratio: 1 });
});
