import { expect, test, type Locator, type Page } from "@playwright/test";

// The Ride alerts sheet and Profile's "Alerts over other apps are off" (R0.3 slice 11) on the
// browser's stand-ins: what Android allows is scripted in local storage
// (`alertSoundStandIn.ts`), and a remembered KICKR CORE makes the ride a real-trainer one
// (`engineStandIn.ts`). Android's own dialog is checked on an emulator and the phone.

const NOTIFICATIONS = "wattframe.standIn.notifications";
const CONNECTIONS = "wattframe.standIn.connections";
const KICKR = { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" };

interface Script {
  askable: boolean;
  permission: "granted" | "prompt" | "denied";
  enabled: boolean;
  answer?: "allow" | "refuse";
}

const ANDROID_13_NEVER_ASKED: Script = { askable: true, permission: "prompt", enabled: false };

/**
 * Seeds what Android allows and, unless `simulated`, a remembered trainer, on the first load
 * only: the stand-in keeps what the rider changes, and a reload must see that.
 */
async function seed(page: Page, script: Script, simulated = false) {
  await page.addInitScript(
    ({ keys, script, trainer }) => {
      if (sessionStorage.getItem("seeded") !== null) return;
      sessionStorage.setItem("seeded", "yes");
      localStorage.setItem(keys.notifications, JSON.stringify(script));
      if (trainer !== null) localStorage.setItem(keys.connections, JSON.stringify({ trainer }));
    },
    {
      keys: { notifications: NOTIFICATIONS, connections: CONNECTIONS },
      script,
      trainer: simulated ? null : KICKR,
    },
  );
}

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const goTo = (page: Page, name: string) => mainNav(page).getByRole("button", { name }).tap();
const calls = (page: Page) =>
  page.evaluate(
    () => (window as { wattframeNotificationCalls?: string[] }).wattframeNotificationCalls ?? [],
  );
const rideAlerts = (page: Page) => page.getByRole("dialog", { name: "Ride alerts" });
const alertsOff = (page: Page) => page.getByText("Alerts over other apps are off");

/** Opens the app with an FTP, connects the remembered trainer, and opens Free ride. */
async function openFreeRide(page: Page, simulated = false) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  if (!simulated) {
    await goTo(page, "Profile");
    await page.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
    await expect(
      page.getByRole("button", { name: "Smart trainer KICKR CORE 4F2A Connected" }),
    ).toBeVisible();
  }
  await goTo(page, "Ride");
  await page.getByRole("tab", { name: "Free ride" }).tap();
}

/** Pause, then Discard: back on the Ride ready view. */
async function discardRide(page: Page) {
  await page.getByRole("main").getByRole("button", { name: "Pause" }).tap();
  await page
    .getByRole("dialog", { name: "Pause or end?" })
    .getByRole("button", { name: "Pause" })
    .tap();
  await page.getByRole("button", { name: "Discard ride" }).tap();
  await page
    .getByRole("dialog", { name: "Discard this ride?" })
    .getByRole("button", { name: "Discard" })
    .tap();
  await expect(page.getByRole("button", { name: "Start free ride" })).toBeVisible();
}

test("the Ride alerts sheet's items start where its other text starts", async ({ page }) => {
  await seed(page, ANDROID_13_NEVER_ASKED);
  await openFreeRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  const left = async (item: Locator) => (await item.boundingBox())?.x;
  const note = await left(rideAlerts(page).getByText("Your ride is recorded either way"));
  expect(note).toBeDefined();
  expect(await left(rideAlerts(page).getByRole("listitem").first())).toBe(note);
});

test("before the first real ride the Ride alerts sheet explains, Continue asks Android, and the ride starts", async ({
  page,
}) => {
  await seed(page, { ...ANDROID_13_NEVER_ASKED, answer: "allow" });
  await openFreeRide(page);
  // Profile says nothing yet: the sheet does the asking.
  await goTo(page, "Profile");
  await expect(alertsOff(page)).toHaveCount(0);
  await goTo(page, "Ride");

  await page.getByRole("button", { name: "Start free ride" }).tap();
  const sheet = rideAlerts(page);
  await expect(sheet.getByText("Asked once, before your first ride")).toBeVisible();
  await expect(sheet.getByText("Your ride in the notification bar")).toBeVisible();
  await expect(sheet.getByText(/The sound uses the media volume/)).toBeVisible();
  await expect(sheet.getByText(/not even a lost trainer/)).toBeVisible();
  // No ride yet: the sheet comes first.
  await expect(page.getByText("Recording")).toHaveCount(0);

  await sheet.getByRole("button", { name: "Continue" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("Recording")).toBeVisible();
  expect(await calls(page)).toEqual(["ask"]);

  // Asked once: the next start asks nothing.
  await discardRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(rideAlerts(page)).toHaveCount(0);
  expect(await calls(page)).toEqual(["ask"]);
});

test("Not now starts the ride without Android's dialog, and Profile then says alerts are off", async ({
  page,
}) => {
  await seed(page, ANDROID_13_NEVER_ASKED);
  await openFreeRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await rideAlerts(page).getByRole("button", { name: "Not now" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  expect(await calls(page)).toEqual([]);

  await discardRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(rideAlerts(page)).toHaveCount(0);
  await discardRide(page);

  await goTo(page, "Profile");
  await expect(alertsOff(page)).toBeVisible();
  await expect(page.getByText("Notifications are blocked in Android settings")).toBeVisible();
  await expect(
    page.getByRole("switch", {
      name: /Block change alerts\s*In the app only: sound and screen edge/,
    }),
  ).toBeVisible();
  // Android's settings, where the rider turns them on: back in the app, the row is gone.
  await page.getByRole("button", { name: "Open settings" }).tap();
  await expect(alertsOff(page)).toHaveCount(0);
  await expect(
    page.getByRole("switch", { name: /Block change alerts\s*Sound and screen edge 5 s before/ }),
  ).toBeVisible();
  expect(await calls(page)).toEqual(["settings"]);
});

test("system back closes the sheet without a ride, and it comes again at the next start", async ({
  page,
}) => {
  await seed(page, ANDROID_13_NEVER_ASKED);
  await openFreeRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(rideAlerts(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rideAlerts(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start free ride" })).toBeVisible();
  await expect(page.getByText("Recording")).toHaveCount(0);

  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(rideAlerts(page)).toBeVisible();
});

test("a ride on the simulated trainer asks nothing", async ({ page }) => {
  await seed(page, ANDROID_13_NEVER_ASKED, true);
  await openFreeRide(page, true);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(rideAlerts(page)).toHaveCount(0);
});

test("Android 12 asks nothing; with notifications turned off there, Profile says so", async ({
  page,
}) => {
  await seed(page, { askable: false, permission: "granted", enabled: false });
  await openFreeRide(page);
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(rideAlerts(page)).toHaveCount(0);
  await discardRide(page);

  await goTo(page, "Profile");
  await expect(alertsOff(page)).toBeVisible();
});

test("a refused permission asks nothing again, and Profile says alerts are off before any ride", async ({
  page,
}) => {
  await seed(page, { askable: true, permission: "denied", enabled: false });
  await openFreeRide(page);
  await goTo(page, "Profile");
  await expect(alertsOff(page)).toBeVisible();
  await goTo(page, "Ride");
  await page.getByRole("button", { name: "Start free ride" }).tap();
  await expect(page.getByText("Recording")).toBeVisible();
  await expect(rideAlerts(page)).toHaveCount(0);
});

test("a planned workout's first real ride gets the sheet too", async ({ page }) => {
  await seed(page, ANDROID_13_NEVER_ASKED);
  await openFreeRide(page);
  await goTo(page, "Builder");
  await page.getByRole("button", { name: "Add first block" }).tap();
  const add = page.getByRole("dialog");
  await add.getByRole("button", { name: /Tempo/ }).tap();
  await add.getByRole("button", { name: "Add block", exact: true }).tap();
  await page.getByRole("button", { name: "Save workout" }).tap();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Tempo");
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).tap();
  await page
    .getByRole("list", { name: "Planned workouts" })
    .getByRole("button", { name: /^Tempo/ })
    .tap();
  await page.getByRole("button", { name: "Start workout" }).tap();

  await page.getByRole("button", { name: "Start workout" }).tap();
  await rideAlerts(page).getByRole("button", { name: "Not now" }).tap();
  await expect(page.getByText("Block 1 of 1")).toBeVisible();
});
