import { expect, test } from "@playwright/test";

test("opens on a dark screen with the app name in the design's typeface", async ({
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

  const name = page.getByRole("heading", { level: 1, name: "WattFrame" });
  await expect(name).toBeVisible();
  await expect(name).toHaveCSS("font-family", /Space Grotesk/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(15, 17, 20)");

  // The bundled fonts are really loaded. document.fonts.check() is not enough: it is also
  // true for a family that was never registered, when the browser shows a fallback.
  const loaded = await page.evaluate(async () => {
    const faces = async (font: string, text: string) =>
      (await document.fonts.load(font, text)).map(
        (face) => `${face.family.replace(/["']/g, "")}: ${face.status}`,
      );
    return {
      display: await faces('600 30px "Space Grotesk"', "WattFrame"),
      body: await faces('400 14px "Inter"', "Build a workout"),
    };
  });
  expect(loaded.display).toContain("Space Grotesk: loaded");
  expect(loaded.body).toContain("Inter: loaded");

  // Nothing is fetched from another origin: the app works offline.
  expect(outside).toEqual([]);
});

test("fits a small phone without scrolling sideways", async ({ page }) => {
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
