import { expect, test, type Locator, type Page } from "@playwright/test";

async function openProfile(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Profile" })
    .tap();
}

const field = (page: Page) => page.getByRole("textbox", { name: "FTP in watts" });

/** Waits until the sheet has finished sliding in, so its position can be used. */
const atRest = (sheet: Locator) =>
  sheet.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );

test("sets the FTP, shows the zones, and keeps both after the app is restarted", async ({
  page,
}) => {
  await openProfile(page);
  await expect(page.getByText("Not set")).toBeVisible();

  await page.getByRole("button", { name: "Set FTP" }).tap();
  await field(page).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();

  const zones = page.getByRole("list", { name: "Power zones at 205 W FTP" });
  await expect(zones.getByRole("listitem")).toHaveText([
    "Z10–113",
    "Z2114–154",
    "Z3155–185",
    "Z4186–215",
    "Z5216–246",
    "Z6247+",
  ]);

  // A restart: the page is loaded again and reads the file.
  await openProfile(page);
  await expect(zones).toBeVisible();

  // Changing it shows the ranges before and after, and replaces the file a second time.
  await page.getByRole("button", { name: "Edit FTP" }).tap();
  await expect(page.getByText("Now 205 W")).toBeVisible();
  await field(page).fill("220");
  const preview = page.getByRole("list", { name: "Your zones at 220 W" }).getByRole("listitem");
  await expect(preview.first()).toHaveText("Z1Recovery0–113becomes0–121 W");
  await expect(preview.last()).toHaveText("Z6Anaerobic247+becomes265+ W");
  await page.getByRole("button", { name: "Save 220 W" }).tap();
  // The sheet closes only once the file is written.
  const newZones = page.getByRole("list", { name: "Power zones at 220 W FTP" });
  await expect(newZones).toBeVisible();

  await openProfile(page);
  await expect(newZones).toBeVisible();
});

test("focusing the sheet leaves it at the start of its slide", async ({ page }) => {
  await openProfile(page);
  // Hold the first frame so even a slow test runner sees the position at focus time.
  const pause = await page.addStyleTag({
    content: "dialog > section { animation-play-state: paused !important; }",
  });
  await page.getByRole("button", { name: "Set FTP" }).tap();
  const dialog = page.getByRole("dialog");
  const panel = dialog.locator("section");
  await expect(panel).toBeFocused();
  expect(await dialog.evaluate((host) => host.scrollTop)).toBe(0);
  expect(await panel.evaluate((sheet) => sheet.getBoundingClientRect().top)).toBe(
    page.viewportSize()?.height,
  );

  await pause.evaluate((style) => {
    style.parentNode?.removeChild(style);
  });
  await atRest(dialog);
  await expect(panel).toBeInViewport();
});

test("back, a tap outside and a swipe down close the sheet without saving", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Set FTP" }).tap();
  await field(page).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  const sheet = page.getByRole("dialog", { name: "Edit FTP" });

  // Back (Escape in a browser): the sheet closes and the view stays on Profile.
  await page.getByRole("button", { name: "Edit FTP" }).tap();
  await field(page).fill("300");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Edit FTP" })).toBeFocused();

  // A tap above the sheet.
  await page.getByRole("button", { name: "Edit FTP" }).tap();
  await field(page).fill("300");
  await page.touchscreen.tap(180, 20);
  await expect(sheet).toBeHidden();

  // A swipe down from the handle.
  await page.getByRole("button", { name: "Edit FTP" }).tap();
  await field(page).fill("300");
  await atRest(sheet);
  const title = await sheet.getByRole("heading", { name: "Edit FTP" }).boundingBox();
  if (!title) throw new Error("the sheet has no title");
  await page.mouse.move(180, title.y);
  await page.mouse.down();
  await page.mouse.move(180, title.y + 60, { steps: 4 });
  await page.mouse.move(180, title.y + 140, { steps: 4 });
  await page.mouse.up();
  await expect(sheet).toBeHidden();

  await expect(page.getByRole("list", { name: "Power zones at 205 W FTP" })).toBeVisible();
});

test("the sheet fits a small phone: everything in view, the view behind switched off", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Set FTP" }).tap();
  const sheet = page.getByRole("dialog", { name: "Set your FTP" });
  await field(page).fill("205");
  await field(page).blur();
  await atRest(sheet);

  const viewport = page.viewportSize();
  // The dialog covers the screen; the sheet is the panel at its bottom.
  const panel = sheet.locator("section");
  const box = await panel.boundingBox();
  if (!box || !viewport) throw new Error("no sheet");
  expect(Math.round(box.y + box.height)).toBe(viewport.height);
  expect(box.y).toBeGreaterThanOrEqual(viewport.height * 0.1);
  // Nothing inside the sheet needs scrolling.
  expect(await panel.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);

  for (const control of await sheet.getByRole("button").all()) {
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }

  // The view behind the sheet cannot be used: a tap on its button changes nothing, and Tab
  // from the last control of the sheet does not reach it.
  await sheet.getByRole("button", { name: "Save 205 W" }).focus();
  await page.keyboard.press("Tab");
  const outside = await page.evaluate(() => {
    const dialog = document.querySelector("dialog");
    const focused = document.activeElement;
    return focused !== null && focused !== document.body && !dialog?.contains(focused);
  });
  expect(outside).toBe(false);
  expect(
    await page.evaluate(() => {
      const behind = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Set FTP",
      );
      behind?.focus();
      return document.activeElement === behind;
    }),
  ).toBe(false);
});

test("if the browser closes the dialog by itself, the app follows", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Set FTP" }).tap();
  const sheet = page.getByRole("dialog", { name: "Set your FTP" });
  await expect(sheet).toBeVisible();

  // A request to close that does not arrive as a key press, as on the phone.
  await sheet.evaluate((dialog) => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Set FTP" }).tap();
  await expect(sheet).toBeVisible();
  // The browser closing it for good, as it does on a second request in a row.
  await sheet.evaluate((dialog: HTMLDialogElement) => dialog.close());
  await expect(page.locator("dialog")).toHaveCount(0);

  // The app is in step: the button opens the sheet again, and back does not leave Profile.
  await page.getByRole("button", { name: "Set FTP" }).tap();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set FTP" })).toBeVisible();
});

test("a new rider is welcomed until the FTP is set", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to WattFrame" })).toBeVisible();

  // "Not now" keeps the welcome, also after a restart.
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Not now" }).tap();
  // The focus is back on the step that opened the sheet.
  await expect(page.getByRole("button", { name: /Set your FTP/ })).toBeFocused();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to WattFrame" })).toBeVisible();

  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await field(page).fill("200");
  const zones = page.getByRole("list", { name: "Your zones at 200 W" }).getByRole("listitem");
  await expect(zones.first()).toHaveText("Z1Recovery0–110 W");
  await expect(zones.last()).toHaveText("Z6Anaerobic241+ W");
  await page.getByRole("button", { name: "Save 200 W" }).tap();

  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
  // The step that opened the sheet is gone: the focus goes to the list that replaced it.
  await expect(page.locator("dialog")).toHaveCount(0);
  const planned = page.getByRole("tabpanel", { name: "Planned 0" });
  await expect(planned).toBeFocused();
  // After a tap the focus shows no mark; after the keyboard it does, as everywhere.
  await expect(planned).toHaveCSS("outline-style", "none");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
});

test("the name is saved and is still there after a restart", async ({ page }) => {
  await openProfile(page);
  await expect(page.getByText("No name yet")).toBeVisible();

  await page.getByRole("button", { name: "Add name" }).tap();
  const name = page.getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();
  await name.fill("Elisa");
  await page.keyboard.press("Enter");

  const section = page.getByRole("region", { name: "Name" });
  await expect(section.getByText("Elisa")).toBeVisible();

  await openProfile(page);
  await expect(section.getByText("Elisa")).toBeVisible();
  await expect(section.getByRole("button", { name: "Edit name" })).toBeVisible();
});

test("a name of 40 characters ending in an emoji is typed, kept whole and read back", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Add name" }).tap();
  const name = page.getByRole("textbox", { name: "Name" });
  const full = `🚴${"x".repeat(38)}🚴`;

  // Typed key by key, as on a phone; the 41st character is not taken.
  await name.pressSequentially(`${full}y`);
  await expect(name).toHaveValue(full);
  await page.keyboard.press("Enter");

  const section = page.getByRole("region", { name: "Name" });
  await expect(section.getByText(full)).toBeVisible();
  await expect(section.getByText("🚴", { exact: true })).toBeVisible();

  await openProfile(page);
  await expect(section.getByText(full)).toBeVisible();
  await expect(section.getByText("🚴", { exact: true })).toBeVisible();
});
