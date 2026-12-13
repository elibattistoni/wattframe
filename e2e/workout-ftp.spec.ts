import { expect, test, type Locator, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();

async function replaceFtp(field: Locator, watts: string) {
  await field.tap();
  await expect
    .poll(() =>
      field.evaluate(
        (input: HTMLInputElement) =>
          input.selectionStart === 0 &&
          input.selectionEnd === input.value.length &&
          input.value !== "",
      ),
    )
    .toBe(true);
  await field.pressSequentially(watts);
  await expect(field).toHaveValue(watts);
}

/** A rider with an FTP of 205 W, in the Builder with one Threshold block (200 W). */
async function builderWithBlock(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await nav(page, "Builder");
  await page.getByRole("button", { name: "Add first block" }).tap();
  await sheet(page)
    .getByRole("button", { name: /Threshold/ })
    .tap();
  await sheet(page).getByRole("button", { name: "Add block", exact: true }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Block 1 of 1:.*200 W/ })).toBeVisible();
}

test("a custom FTP gives the workout other watts, and a Profile change leaves it", async ({
  page,
}) => {
  await builderWithBlock(page);

  await page.getByRole("button", { name: "Edit workout FTP" }).tap();
  await expect(sheet(page).getByRole("heading", { name: "Workout FTP" })).toBeVisible();
  await sheet(page)
    .getByRole("radio", { name: /^Custom, only for this workout/ })
    .check();
  const field = sheet(page).getByRole("textbox", { name: "Custom FTP in watts" });
  await replaceFtp(field, "220");
  const zones = sheet(page).getByRole("list", { name: "Zones in this workout at 220 W" });
  await expect(zones.getByRole("listitem").first()).toContainText("0–113");
  await expect(zones.getByRole("listitem").first()).toContainText("0–121 W");
  await sheet(page).getByRole("button", { name: "Apply 220 W" }).tap();
  await expect(sheet(page)).toHaveCount(0);

  // 200 W at 205 W is 97.56 % of the FTP: 215 W at 220 W.
  await expect(page.getByRole("button", { name: /^Block 1 of 1:.*215 W/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Power zones at 220 W FTP" })).toBeVisible();

  // Still there after a restart.
  await page.reload();
  await nav(page, "Builder");
  await expect(page.getByRole("button", { name: /^Block 1 of 1:.*215 W/ })).toBeVisible();

  await page.getByRole("button", { name: "Save workout" }).tap();
  await sheet(page).getByRole("button", { name: /^Save/ }).tap();
  await page.getByRole("button", { name: /^10′ Threshold/ }).tap();
  await expect(page.getByText(/FTP 220 W/)).toBeVisible();
  await expect(page.getByText("10:00 · 215 W")).toBeVisible();

  // The Profile FTP changes; the workout keeps its own.
  await page.getByRole("button", { name: "Workouts" }).tap();
  await nav(page, "Profile");
  await page.getByRole("button", { name: "Edit FTP" }).tap();
  await replaceFtp(sheet(page).getByRole("textbox", { name: "FTP in watts" }), "250");
  await sheet(page).getByRole("button", { name: "Save 250 W" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await nav(page, "Workouts");
  await page.getByRole("button", { name: /^10′ Threshold/ }).tap();
  await expect(page.getByText(/FTP 220 W/)).toBeVisible();
  await expect(page.getByText("10:00 · 215 W")).toBeVisible();
});
