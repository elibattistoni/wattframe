import { expect, test, type Locator, type Page } from "@playwright/test";

// The device screens of R0.3 slice 8 on the browser's stand-ins: the search finds a KICKR
// CORE, a strap and a cadence sensor one after another (`devicesStandIn.ts`), and a device is
// ready a second after Connect (`engineStandIn.ts`). Real Bluetooth is checked on the phone.

const SEARCH_SCRIPT = "wattframe.standIn.devices";
const CONNECTIONS = "wattframe.standIn.connections";

/** Opens the app with an FTP already set, so Workouts shows no welcome. */
async function openProfile(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goToProfile(page);
}

async function goToProfile(page: Page) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Profile" })
    .tap();
}

const devicesSection = (page: Page) => page.getByRole("region", { name: "Devices" });

/** Waits until the sheet has finished sliding in, so its position can be used. */
const atRest = (sheet: Locator) =>
  sheet.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );

test("a trainer, a strap and a cadence sensor are added in one open sheet, and stay remembered but not connected after a restart", async ({
  page,
}) => {
  await openProfile(page);
  const section = devicesSection(page);
  await expect(section.getByRole("listitem")).toHaveText([
    /Smart trainer\s*Not added · rides use the simulated trainer\s*Add/,
    /Heart rate monitor\s*Not added · optional\s*Add/,
    /Cadence sensor\s*Not added · optional, for a trainer without cadence\s*Add/,
  ]);

  await section.getByRole("button", { name: "Add device" }).tap();
  const sheet = page.getByRole("dialog", { name: "Add device" });
  const found = sheet.getByRole("list", { name: "Devices found" });
  await expect(sheet.getByText("Searching nearby… 3 found")).toBeVisible();
  await expect(found.getByRole("listitem")).toHaveCount(3);

  await found.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await expect(found.getByRole("listitem").first()).toContainText("Connected");
  // The sheet stays open for the strap.
  await found.getByRole("button", { name: "Connect HRM-Pro 91C0" }).tap();
  await expect(found.getByRole("listitem").nth(1)).toContainText("Connected");
  await found.getByRole("button", { name: "Connect Cadence 77D1" }).tap();
  await expect(found.getByRole("listitem").last()).toContainText("Connected");
  await sheet.getByRole("button", { name: "Close" }).tap();

  await expect(
    section.getByRole("button", { name: "Smart trainer KICKR CORE 4F2A Connected" }),
  ).toBeVisible();
  await expect(
    section.getByRole("button", { name: "Heart rate monitor HRM-Pro 91C0 Connected" }),
  ).toBeVisible();
  await expect(
    section.getByRole("button", { name: "Cadence sensor Cadence 77D1 Connected" }),
  ).toBeVisible();

  // A restart: both are remembered, and nothing connects them by itself.
  await page.reload();
  await goToProfile(page);
  await expect(section.getByText("KICKR CORE 4F2A · not connected")).toBeVisible();
  await expect(section.getByText("HRM-Pro 91C0 · not connected")).toBeVisible();
  await expect(section.getByText("Cadence 77D1 · not connected")).toBeVisible();
  await expect(
    section.getByText("Connect your trainer to ride. You can build workouts without it."),
  ).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(section.getByText("KICKR CORE 4F2A · not connected")).toBeVisible();

  // Connect again from the remembered address, with no search.
  await section.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await expect(
    section.getByRole("button", { name: "Smart trainer KICKR CORE 4F2A Connected" }),
  ).toBeVisible();
});

test("Device details shows the trainer, disconnects it and forgets it across a restart", async ({
  page,
}) => {
  await page.addInitScript((key) => {
    // Only on the first load: the test forgets the trainer, and the restart must see that.
    if (sessionStorage.getItem("seeded") === null) {
      sessionStorage.setItem("seeded", "yes");
      localStorage.setItem(
        key,
        JSON.stringify({ trainer: { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" } }),
      );
    }
  }, CONNECTIONS);
  await openProfile(page);
  const section = devicesSection(page);
  await section.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await section.getByRole("button", { name: "Smart trainer KICKR CORE 4F2A Connected" }).tap();

  const details = page.getByRole("dialog", { name: "KICKR CORE 4F2A" });
  await expect(details.getByRole("definition")).toHaveText(["Power, cadence", "Yes"]);
  await details.getByRole("button", { name: "Disconnect" }).tap();
  await expect(details.getByRole("status")).toHaveText("Not connected");
  await expect(details.getByRole("definition")).toHaveText([
    "Known once connected",
    "Known once connected",
  ]);
  await details.getByRole("button", { name: "Forget device" }).tap();
  await expect(details).toHaveCount(0);
  await expect(section.getByText("Not added · rides use the simulated trainer")).toBeVisible();

  await page.reload();
  await goToProfile(page);
  await expect(section.getByText("Not added · rides use the simulated trainer")).toBeVisible();
});

test("after a refused permission, Open Android settings and back starts the search", async ({
  page,
}) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, JSON.stringify({ answer: "refuse" })),
    SEARCH_SCRIPT,
  );
  await openProfile(page);
  await devicesSection(page).getByRole("button", { name: "Add device" }).tap();

  const sheet = page.getByRole("dialog", { name: "Add device" });
  await expect(sheet.getByText("WattFrame can’t look for your trainer")).toBeVisible();
  await expect(sheet.getByText("In settings: Permissions › Nearby devices › Allow.")).toBeVisible();
  await sheet.getByRole("button", { name: "Open Android settings" }).tap();
  await expect(sheet.getByRole("listitem").first()).toContainText("KICKR CORE 4F2A");
});

test("Not now closes the permission sheet, and Add asks nothing again", async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, JSON.stringify({ permission: "refused" })),
    SEARCH_SCRIPT,
  );
  await openProfile(page);
  await devicesSection(page).getByRole("button", { name: "Add device" }).tap();
  const sheet = page.getByRole("dialog", { name: "Add device" });
  await sheet.getByRole("button", { name: "Not now" }).tap();
  await expect(sheet).toHaveCount(0);

  await devicesSection(page).getByRole("button", { name: "Add device" }).tap();
  await expect(sheet.getByText("Permission needed")).toBeVisible();
});

test("with Bluetooth off, Turn on Bluetooth starts the search", async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, JSON.stringify({ bluetooth: "off" })),
    SEARCH_SCRIPT,
  );
  await openProfile(page);
  await devicesSection(page).getByRole("button", { name: "Add device" }).tap();

  const sheet = page.getByRole("dialog", { name: "Add device" });
  await expect(sheet.getByText("Bluetooth is switched off on this phone")).toBeVisible();
  await sheet.getByRole("button", { name: "Turn on Bluetooth" }).tap();
  await expect(sheet.getByRole("listitem").first()).toContainText("KICKR CORE 4F2A");
});

test("a build without real devices shows no Devices and a one-step welcome", async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, JSON.stringify({ available: false })),
    CONNECTIONS,
  );
  await page.goto("/");
  await expect(
    page.getByText("One thing to set up before you build your first workout."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Connect your trainer/ })).toHaveCount(0);

  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goToProfile(page);
  await expect(page.getByRole("heading", { name: "While riding" })).toBeVisible();
  await expect(devicesSection(page)).toHaveCount(0);
});

test("the first launch connects the trainer, and its step says so", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Connect your trainer/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Add device" });
  await sheet.getByRole("button", { name: "Connect KICKR CORE 4F2A" }).tap();
  await expect(sheet.getByRole("listitem").first()).toContainText("Connected");
  await sheet.getByRole("button", { name: "Close" }).tap();

  await expect(
    page.getByRole("button", { name: "Connect your trainer Done: KICKR CORE 4F2A" }),
  ).toBeVisible();
  // The welcome stays until the FTP is set: the trainer is not needed to build workouts.
  await expect(page.getByRole("heading", { name: "Welcome to WattFrame" })).toBeVisible();
});

for (const name of ["Add device", "Add device · permission", "KICKR CORE 4F2A"]) {
  test(`${name}: the last control is above Android's buttons at 360 × 728, with no bounce`, async ({
    page,
  }) => {
    if (name === "Add device · permission") {
      await page.addInitScript(
        (key) => localStorage.setItem(key, JSON.stringify({ permission: "refused" })),
        SEARCH_SCRIPT,
      );
    }
    if (name === "KICKR CORE 4F2A") {
      await page.addInitScript(
        (key) =>
          localStorage.setItem(
            key,
            JSON.stringify({ trainer: { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" } }),
          ),
        CONNECTIONS,
      );
    }
    await openProfile(page);
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "48px");
    });
    const section = devicesSection(page);
    if (name === "KICKR CORE 4F2A") {
      await section.getByRole("button", { name: /Smart trainer KICKR CORE 4F2A/ }).tap();
    } else {
      await section.getByRole("button", { name: "Add device" }).tap();
    }

    const dialog = page.getByRole("dialog", { name: name.split(" · ")[0] });
    const panel = dialog.locator(":scope > section");
    // The sheet slides in once: its top does not move after the slide.
    await atRest(panel);
    if (name === "Add device") await expect(dialog.getByRole("listitem")).toHaveCount(2);
    await atRest(panel);
    const top = await panel.evaluate((el) => el.getBoundingClientRect().top);
    await page.waitForTimeout(300);
    expect(await panel.evaluate((el) => el.getBoundingClientRect().top)).toBe(top);

    const last =
      name === "Add device"
        ? dialog.getByText(/Don’t see your device\?/)
        : name === "Add device · permission"
          ? dialog.getByText("In settings: Permissions › Nearby devices › Allow.")
          : dialog.getByRole("button", { name: "Forget device" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(await last.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
      728 - 48,
    );
  });
}

test("a trainer that doesn't answer: the row says why, and the keyboard focus stays on Connect", async ({
  page,
}) => {
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          trainer: { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" },
          noAnswer: true,
        }),
      ),
    CONNECTIONS,
  );
  await openProfile(page);
  const section = devicesSection(page);
  const connect = section.getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  await connect.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("button", { name: /KICKR CORE 4F2A Connecting/ })).toBeFocused();
  await expect(section.getByRole("status").first()).toHaveText(/It didn’t answer/);
  await expect(connect).toBeFocused();

  // The same in Add device: Connect, Connecting…, then Connect again with the reason.
  await section.getByRole("button", { name: "Add device" }).tap();
  const sheet = page.getByRole("dialog", { name: "Add device" });
  const again = sheet.getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  await again.focus();
  await page.keyboard.press("Enter");
  // The standing's wrapper takes the focus (`tabIndex` -1), with "Connecting…" in it.
  const standing = sheet.getByRole("listitem").first().locator('[tabindex="-1"]');
  await expect(standing).toHaveText("Connecting…");
  await expect(standing).toBeFocused();
  await expect(sheet.getByRole("listitem").first().getByRole("status")).toHaveText(
    /It didn’t answer/,
  );
  await expect(again).toBeFocused();
});

/** Whether [element]'s text reaches past its own box: a long word that does not wrap. */
const spills = (element: Locator) => element.evaluate((el) => el.scrollWidth > el.clientWidth);

test("a long name in one word wraps at 320 px, in Device details and in the first launch", async ({
  page,
}) => {
  const long = "KICKR".padEnd(64, "X");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(
    ([key, name]) =>
      localStorage.setItem(key, JSON.stringify({ trainer: { id: "C4:7C:8D:6A:4F:2A", name } })),
    [CONNECTIONS, long] as const,
  );
  await page.goto("/");
  const done = page.getByText(`Done: ${long}`);
  await expect(done).toBeVisible();
  expect(await spills(done)).toBe(false);

  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await goToProfile(page);
  await devicesSection(page)
    .getByRole("button", { name: new RegExp(`Smart trainer ${long}`) })
    .tap();

  const details = page.getByRole("dialog", { name: long });
  await atRest(details.locator(":scope > section"));
  const title = details.getByRole("heading", { name: long });
  expect(await spills(title)).toBe(false);
  const titleBox = await title.boundingBox();
  const closeBox = await details.getByRole("button", { name: "Close" }).boundingBox();
  expect((titleBox?.x ?? 0) + (titleBox?.width ?? 0)).toBeLessThanOrEqual(closeBox?.x ?? 0);
});
