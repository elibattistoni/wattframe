import { expect, test } from "@playwright/test";

test("opens on a dark screen with the app name in the design's typeface", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://localhost:4173")) outside.push(request.url());
  });

  await page.goto("/");

  const name = page.getByRole("heading", { level: 1, name: "WattFrame" });
  await expect(name).toBeVisible();
  await expect(name).toHaveCSS("font-family", /Space Grotesk/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(15, 17, 20)");

  // The bundled fonts are really loaded, not a fallback.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('600 30px "Space Grotesk"'))).toBe(true);
  expect(await page.evaluate(() => document.fonts.check('400 14px "Inter"'))).toBe(true);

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
