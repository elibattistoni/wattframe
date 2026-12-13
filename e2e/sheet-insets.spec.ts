import { expect, test } from "@playwright/test";

for (const name of ["Intervals", "Shown while riding"]) {
  test(`${name} stays above Android's buttons throughout scrolling`, async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "48px");
    });
    await page.getByRole("button", { name: /Set your FTP/ }).tap();
    await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
    await page.getByRole("button", { name: "Save 205 W" }).tap();

    const nav = page.getByRole("navigation", { name: "Main" });
    if (name === "Intervals") {
      await nav.getByRole("button", { name: "Builder" }).tap();
      await page.getByRole("button", { name: "Add first block" }).tap();
      await page.getByRole("button", { name: /^Intervals/ }).tap();
    } else {
      await nav.getByRole("button", { name: "Profile" }).tap();
      await page.getByRole("button", { name: /Shown while riding/ }).tap();
    }

    const dialog = page.getByRole("dialog", { name });
    const panel = dialog.locator(":scope > section");
    await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    for (const height of [728, 420]) {
      await page.setViewportSize({ width: 360, height });
      const room = await panel.evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(room).toBeGreaterThan(0);
      expect(await panel.evaluate((el) => el.scrollTop)).toBe(0);
      for (const top of [0, room / 2, room]) {
        const bottom = await panel.evaluate((el, y) => {
          el.scrollTop = y;
          return el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
        }, top);
        expect(Math.round(bottom)).toBe(height - 48);
      }

      const last =
        name === "Intervals"
          ? dialog.getByRole("button", { name: "Add intervals" })
          : dialog.getByRole("switch").last();
      await expect(last).toBeInViewport({ ratio: 1 });
      expect(await last.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
        height - 48,
      );
      await panel.evaluate((el) => (el.scrollTop = 0));
    }
  });
}
