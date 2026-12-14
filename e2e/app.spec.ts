import { expect, test, type Page } from "@playwright/test";

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

/** Opens the app as a rider who has set an FTP, so the welcome of a new rider is past. */
async function openAsRider(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
}

test("opens on a dark screen in the design's typefaces, with nothing fetched from outside", async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL ?? "").origin;
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const inline = ["data:", "blob:", "about:"].includes(url.protocol);
    if (!inline && url.origin !== appOrigin) outside.push(request.url());
  });

  await page.goto("/");

  const title = page.getByRole("heading", { name: "Welcome to WattFrame" });
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS("font-family", /Space Grotesk/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(15, 17, 20)");

  // The bundled fonts are really loaded. document.fonts.check() is not enough: it is also
  // true for a family that was never registered, when the browser shows a fallback.
  const loaded = await page.evaluate(async () => {
    const faces = async (font: string, text: string) =>
      (await document.fonts.load(font, text)).map(
        (face) => `${face.family.replace(/["']/g, "")}: ${face.status}`,
      );
    return {
      display: await faces('600 24px "Space Grotesk"', "Welcome to WattFrame"),
      body: await faces('400 14px "Inter"', "Build a workout"),
    };
  });
  expect(loaded.display).toContain("Space Grotesk: loaded");
  expect(loaded.body).toContain("Inter: loaded");

  // Nothing is fetched from another origin: the app works offline.
  expect(outside).toEqual([]);
});

test("the bottom bar switches between the four destinations", async ({ page }) => {
  await page.goto("/");
  const nav = mainNav(page);

  await expect(nav.getByRole("button")).toHaveText(["Workouts", "Builder", "Ride", "Profile"]);
  await expect(nav.getByRole("button", { name: "Workouts" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await nav.getByRole("button", { name: "Ride" }).tap();
  // The first time, the Ride ready view opens on Planned workout.
  await expect(page.getByRole("tab", { selected: true })).toHaveText("Planned workout");

  await nav.getByRole("button", { name: "Profile" }).tap();
  await expect(nav.getByRole("button", { name: "Profile" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("the Planned and Completed tabs show their empty states", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("tab", { name: "Completed" }).tap();
  await expect(page.getByRole("heading", { name: "No completed rides yet" })).toBeVisible();

  await page.getByRole("button", { name: "Go to Ride" }).tap();
  await expect(mainNav(page).getByRole("button", { name: "Ride" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("Open the Builder opens the Builder, and back returns to Workouts", async ({ page }) => {
  await openAsRider(page);

  await page.getByRole("button", { name: "Open the Builder" }).tap();
  await expect(mainNav(page).getByRole("button", { name: "Builder" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // In a browser the Escape key stands in for Android's system back.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "No planned workouts yet" })).toBeVisible();
});

test("fits a small phone: no sideways scroll, bars in view, touch targets at least 44 px", async ({
  page,
}) => {
  await openAsRider(page);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  const viewport = page.viewportSize();
  const nav = await mainNav(page).boundingBox();
  expect(nav && viewport && Math.round(nav.y + nav.height)).toBe(viewport?.height);

  for (const control of await page.getByRole("button").all()) {
    const box = await control.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
});

test("with the keyboard: the focus follows the view, and Tab stops on the panel's text", async ({
  page,
}) => {
  await openAsRider(page);

  // From the selected tab, Tab goes to the panel (its text), then to its button.
  await page.getByRole("tab", { name: "Planned" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tabpanel", { name: "Planned" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Open the Builder" })).toBeFocused();

  // The title that takes the focus is not visible, so the view shows the focus mark.
  const view = page.getByRole("main");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "New workout" })).toBeFocused();
  await expect(view).toHaveCSS("outline-style", "solid");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: "Workouts" })).toBeFocused();
  await expect(view).toHaveCSS("outline-style", "solid");

  // It clears when Tab moves to the next control.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tab", { name: "Planned" })).toBeFocused();
  await expect(view).toHaveCSS("outline-style", "none");
});

test("a tap shows no focus mark on the view", async ({ page }) => {
  await page.goto("/");

  await mainNav(page).getByRole("button", { name: "Profile" }).tap();

  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeFocused();
  await expect(page.getByRole("main")).toHaveCSS("outline-style", "none");
});

test("a change of view before any touch or key shows no focus mark on the view", async ({
  page,
}) => {
  // As when the page loads again with a ride on: the app changes the view itself, and
  // Chromium counts the title's focus as keyboard focus because nothing was used yet.
  await page.goto("/");
  // A click sent from a script: no touch and no key reach the page.
  await mainNav(page).getByRole("button", { name: "Profile" }).dispatchEvent("click");

  const title = page.getByRole("heading", { level: 1, name: "Profile" });
  await expect(title).toBeFocused();
  expect(await title.evaluate((h1) => h1.matches(":focus-visible"))).toBe(true);
  await expect(page.getByRole("main")).toHaveCSS("outline-style", "none");

  // The first key brings it back.
  await page.keyboard.press("Shift");
  await expect(page.getByRole("main")).toHaveCSS("outline-style", "solid");
});

test("keeps clear of a camera cutout or a bar at the side", async ({ page }) => {
  await page.goto("/");
  // What Capacitor sets on Android when something covers a side of the screen.
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-area-inset-left", "30px");
    document.documentElement.style.setProperty("--safe-area-inset-right", "20px");
  });

  const width = page.viewportSize()?.width ?? 0;
  const nav = await mainNav(page).boundingBox();
  expect(nav?.x).toBe(30);
  expect(nav && nav.x + nav.width).toBe(width - 20);
  const brand = await page.getByText("WattFrame", { exact: true }).boundingBox();
  expect(brand?.x).toBeGreaterThanOrEqual(30);
});
