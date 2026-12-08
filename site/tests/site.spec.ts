import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// Each check runs in both projects of playwright.config.ts ("closed-test" and "release"),
// unless it skips one. The pages are built from the sample settings in tests/fixtures/.
type Phase = "closed-test" | "release";
const phase = () => test.info().project.name as Phase;
const fixture = (name: string) => fileURLToPath(new URL(`fixtures/${name}.json`, import.meta.url));
const settings = (name: Phase) => JSON.parse(readFileSync(fixture(name), "utf8"));
const build = fileURLToPath(new URL("../build.mjs", import.meta.url));

/** Fails the test if the page asks anything from another origin (fonts, trackers, …). */
function onlyOwnOrigin(page: Page) {
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  const foreign: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol !== "data:" && url.origin !== own) foreign.push(request.url());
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

// The Join the test page exists only during the closed test; after the release /join/ redirects.
for (const path of ["/", "/join/", "/privacy/", "/contact/"]) {
  test.describe(path, () => {
    test.beforeEach(() => {
      test.skip(path === "/join/" && phase() === "release", "redirects after the release");
    });

    test("loads nothing from other sites", async ({ page }) => {
      const foreign = onlyOwnOrigin(page);
      await page.goto(path, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      expect(foreign).toEqual([]);
    });

    test("has no sideways scrolling from 360 to 1440 px", async ({ page }) => {
      for (const width of [360, 390, 720, 900, 1024, 1100, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `at ${width} px`).toBeLessThanOrEqual(0);
      }
    });

    test("has one h1", async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("h1")).toHaveCount(1);
    });

    test("links are at least 44 × 44 px on a phone", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      // Links inside a sentence are exempt; "Get the app" is checked by tapping (below).
      const links = page.locator(
        "a:not(li a):not(.prose p a):not(.join__lead a):not(.topbar__get):visible",
      );
      expect(await links.count()).toBeGreaterThan(0);
      for (const link of await links.all()) {
        const box = await link.boundingBox();
        const name = await link.innerText();
        expect(box?.height ?? 0, `${name}: height`).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0, `${name}: width`).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test("Get the app: the whole 44 × 44 px around its centre opens it, on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  // The link is drawn 40 px tall; a transparent layer widens the area that reacts to a tap.
  // elementFromPoint is the browser's own answer to "what would a tap here hit?".
  const misses = await page.locator(".topbar__get").evaluate((link) => {
    const box = link.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const points = [-21.5, 0, 21.5].flatMap((dx) => [-21.5, 0, 21.5].map((dy) => [dx, dy]));
    return points
      .filter(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("a") !== link)
      .map(([dx, dy]) => `${dx},${dy}`);
  });
  expect(misses).toEqual([]);
});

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

test("closed test: the Android button opens the Join the test page", async ({ page }) => {
  test.skip(phase() !== "closed-test", "closed test only");
  await page.goto("/");
  const buttons = page.getByRole("link", { name: "Join the Android test" });
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) {
    await expect(button).toHaveAttribute("href", "join/");
  }
  await expect(page.locator(".download__note")).toHaveCount(2);
  await buttons.first().click();
  await expect(page).toHaveURL(/\/join\/$/);
  await expect(page.locator("h1")).toHaveText("Help test WattFrame for Android.");
});

test("release: the Android button opens Google Play and /join/ goes home", async ({ page }) => {
  test.skip(phase() !== "release", "release only");
  const store = settings("release").download.release.href;
  await page.goto("/");
  const buttons = page.getByRole("link", { name: "Get it for Android" });
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) {
    await expect(button).toHaveAttribute("href", store);
  }
  await expect(page.getByRole("link", { name: "Join the Android test" })).toHaveCount(0);
  await expect(page.locator(".download__note")).toHaveCount(0);

  await page.goto("/join/");
  await expect(page).toHaveURL(new URL("/", page.url()).href);
  await expect(page.locator("h1")).toHaveText("Nothing on screen but the ride.");
});

test("the footer opens the Privacy and Contact pages, which show the address", async ({ page }) => {
  for (const [link, title] of [
    ["Privacy", "Privacy policy"],
    ["Contact", "Contact"],
  ]) {
    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: link }).click();
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.getByRole("link", { name: "hello@example.com" })).toHaveAttribute(
      "href",
      "mailto:hello@example.com",
    );
  }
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

// ---- The build script, run on its own (once, in the closed-test project) ------------------

test.describe("build script", () => {
  let folder = "";
  test.beforeEach(() => {
    test.skip(phase() !== "closed-test", "runs once");
    folder = mkdtempSync(join(tmpdir(), "wattframe-site-"));
  });
  test.afterEach(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  /** Runs build.mjs with a settings object; returns its output, or throws with it. */
  const runInto = (out: string, config: object, ...flags: string[]) => {
    const file = join(folder, "config.json");
    writeFileSync(file, JSON.stringify(config));
    return execFileSync(process.execPath, [build, "--config", file, "--out", out, ...flags], {
      stdio: "pipe",
      encoding: "utf8",
    });
  };
  const run = (config: object, ...flags: string[]) =>
    runInto(join(folder, "out"), config, ...flags);
  const withAddress = (name: "group" | "privacy", value: string) => {
    const config = settings("closed-test");
    if (name === "group") config.join.group = value;
    else config.links.privacy = value;
    return config;
  };

  test("publishing is refused while an address is missing, and writes nothing", () => {
    for (const value of ["", "   "]) {
      expect(() => run(withAddress("group", value), "--publish"), `"${value}"`).toThrow(
        /not ready to publish: no address yet for group/,
      );
      expect(existsSync(join(folder, "out"))).toBe(false);
    }
  });

  test("a draft build asks search engines not to list it; a complete build does not", () => {
    const pages = [
      "index.html",
      join("join", "index.html"),
      join("privacy", "index.html"),
      join("contact", "index.html"),
    ];
    const robots = () =>
      pages.map((page) =>
        readFileSync(join(folder, "out", page), "utf8").includes('name="robots"'),
      );
    run(withAddress("group", ""));
    expect(robots()).toEqual([true, true, true, true]);
    run(settings("closed-test"));
    expect(robots()).toEqual([false, false, false, false]);
  });

  test("publishing works once every address is set", () => {
    expect(run(settings("closed-test"), "--publish")).toMatch(/built/);
    expect(run(settings("release"), "--publish")).toMatch(/built/);
  });

  test("the contact email must be a plain address, and publishing needs it", () => {
    for (const email of [
      "mailto:a@example.com",
      "a@example.com?subject=hi",
      "a b@example.com",
      "a..b@example.com",
      ".a@example.com",
      "a@-example.com",
      "a@example-.com",
    ]) {
    expect(run({ ...settings("closed-test"), email: "a.b+c@sub.my-site.example" })).toMatch(
      /built/,
    );
      expect(() => run({ ...settings("closed-test"), email }), email).toThrow(/"email" must be/);
    }
    expect(() => run({ ...settings("closed-test"), email: "" }, "--publish")).toThrow(
      /no address yet for email/,
    );
  });

  test("addresses other than https:, mailto: or a path inside the site are refused", () => {
    for (const value of [
      "javascript:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "http://example.com/",
      "data:text/html,hi",
      "//example.com/",
      "/privacy/",
      "../privacy/",
      "%2e%2e/privacy/",
      "join/%2E%2E/%2e%2e/privacy/",
    ]) {
      expect(() => run(withAddress("privacy", value)), JSON.stringify(value)).toThrow(
        /address for "privacy"/,
      );
    }
  });

  test("--out never replaces the settings, a link to them, or files it did not write", () => {
    // Only temporary folders here, so a broken guard could never delete real files. The
    // folder holding the settings stands in for the repository and the sources (same rule).
    expect(() => runInto(folder, settings("closed-test"))).toThrow(/refused/);
    expect(existsSync(join(folder, "config.json"))).toBe(true);
    const other = join(folder, "other");
    mkdirSync(other);
    writeFileSync(join(other, "keep.txt"), "keep");
    expect(() => runInto(other, settings("closed-test"))).toThrow(/holds keep.txt/);
    expect(existsSync(join(other, "keep.txt"))).toBe(true);
    // A symbolic link to the settings' folder is the same folder: refused.
    symlinkSync(folder, join(folder, "link"));
    expect(() => runInto(join(folder, "link"), settings("closed-test"))).toThrow(/refused/);
    // A folder this script wrote can be built again, until someone adds a file of their own.
    run(settings("closed-test"));
    expect(run(settings("closed-test"))).toMatch(/built/);
    writeFileSync(join(folder, "out", "CNAME"), "example.com");
    expect(() => run(settings("closed-test"))).toThrow(/holds CNAME/);
    expect(existsSync(join(folder, "out", "CNAME"))).toBe(true);
  });
});
