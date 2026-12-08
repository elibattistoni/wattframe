import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const pages = ["/", "/join/"];

/** Fails the test if the page asks anything from another origin (fonts, trackers, …). */
function onlyOwnOrigin(page: Page) {
  const foreign: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol !== "data:" && url.origin !== "http://localhost:4311") {
      foreign.push(request.url());
    }
  });
  return foreign;
}

test.describe("first screen", () => {
  for (const size of [
    { width: 1440, height: 800 },
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    test(`the workout profile is visible at ${size.width} × ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/");
      const box = await page.locator(".profile").boundingBox();
      expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(size.height);
    });
  }
});

for (const path of pages) {
  test(`${path} loads nothing from other sites`, async ({ page }) => {
    const foreign = onlyOwnOrigin(page);
    await page.goto(path, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    expect(foreign).toEqual([]);
  });

  test(`${path} has no sideways scrolling from 360 to 1440 px`, async ({ page }) => {
    for (const width of [360, 390, 720, 900, 1024, 1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `at ${width} px`).toBeLessThanOrEqual(0);
    }
  });

  test(`${path} has one h1`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("h1")).toHaveCount(1);
  });

  test(`${path}: links are at least 44 px tall on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    // Links inside a sentence are exempt; "Get the app" is drawn 40 px with a 44 px tap area.
    const links = page.locator("a:not(li a):not(.topbar__get):visible");
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      expect(box?.height ?? 0, await link.innerText()).toBeGreaterThanOrEqual(44);
    }
  });
}

test("home page: one h2 per block", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main h2")).toHaveText([
    "Build it in minutes.",
    "Then just ride.",
    "Or ride free.",
    "See what you did.",
    "Get WattFrame.",
  ]);
});

test("the Android button opens the Join the test page during the closed test", async ({ page }) => {
  await page.goto("/");
  const buttons = page.getByRole("link", { name: "Join the Android test" });
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) {
    await expect(button).toHaveAttribute("href", "join/");
  }
  await buttons.first().click();
  await expect(page.locator("h1")).toHaveText("Help test WattFrame for Android.");
});

test("iPhone and iPad are text, not a link or a button", async ({ page }) => {
  await page.goto("/");
  const soon = page.locator(".soon");
  await expect(soon).toHaveCount(2);
  for (const item of await soon.all()) {
    await expect(item).toContainText("Coming soon");
    expect(await item.evaluate((el) => el.closest("a, button") === null)).toBe(true);
    await expect(item.locator("a, button, [tabindex]")).toHaveCount(0);
  }
});

test("app pictures are hidden from screen readers", async ({ page }) => {
  await page.goto("/");
  for (const image of await page.locator("img").all()) {
    await expect(image).toHaveAttribute("alt", "");
    expect(await image.evaluate((el) => el.closest("[aria-hidden=true]") !== null)).toBe(true);
  }
  await expect(page.getByRole("img", { name: /pyramid through all six zones/ })).toBeVisible();
});

test("keyboard focus shows the app's focus ring", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement ?? document.body);
    return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
  });
  expect(outline).toBe("solid 2px rgb(138, 180, 255)");
});

test("a build for publishing is refused while addresses are missing", () => {
  const build = fileURLToPath(new URL("../build.mjs", import.meta.url));
  expect(() => execFileSync(process.execPath, [build, "--publish"], { stdio: "pipe" })).toThrow(
    /not ready to publish/,
  );
});
