import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const sheet = (page: Page) => page.getByRole("dialog");
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();
const fixture = (path: string) => join(process.cwd(), "fixtures", "zwo", path);

/** Taps Import and chooses a file in the picker. */
async function importFile(page: Page, path: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import a .zwo file" }).tap();
  await (await chooser).setFiles(fixture(path));
}

/** A rider with an FTP of 205 W, in an empty Builder. */
async function emptyBuilder(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Set your FTP/ }).tap();
  await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
  await page.getByRole("button", { name: "Save 205 W" }).tap();
  await nav(page, "Builder");
}

test("a .zwo file imports as blocks, asks before it replaces them, and saves under its name", async ({
  page,
}) => {
  await emptyBuilder(page);
  const importButton = page.getByRole("button", { name: "Import a .zwo file" });
  await expect(importButton).toHaveText("Import");
  // The FTP row stays on one line at 360 px: the button ends where the row does.
  const row = await importButton.boundingBox();
  expect(row?.x ?? 0).toBeGreaterThan(250);

  await importFile(page, "imported/sweet-spot-3x12.zwo");
  await expect(page.getByRole("button", { name: /^Block 3 of 3:/ })).toBeVisible();
  await expect(page.getByText("Total 1:06:00")).toBeVisible();

  // With blocks in the Builder, the next import asks first; Cancel keeps them.
  await importFile(page, "imported/every-block.zwo");
  await expect(sheet(page).getByRole("heading", { name: "Replace your blocks?" })).toBeVisible();
  await expect(sheet(page)).toContainText("Importing “every-block.zwo”");
  await sheet(page).getByRole("button", { name: "Cancel" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Block 3 of 3:/ })).toBeVisible();

  // Still there after a restart, with its name.
  await page.reload();
  await nav(page, "Builder");
  await page.getByRole("button", { name: "Save workout" }).tap();
  await expect(sheet(page).getByRole("textbox", { name: "Name" })).toHaveValue("Sweet Spot 3×12");
  await sheet(page).getByRole("button", { name: /^Save/ }).tap();
  await expect(page.getByRole("button", { name: /^Sweet Spot 3×12/ })).toBeVisible();
});

test("a file that cannot be imported changes nothing and says why", async ({ page }) => {
  await emptyBuilder(page);
  await importFile(page, "rejected/entities.zwo");
  await expect(
    sheet(page).getByRole("heading", { name: "This file can't be imported" }),
  ).toBeVisible();
  await expect(sheet(page)).toContainText(
    "It declares a document type or entities, which WattFrame doesn't accept.",
  );
  await sheet(page).getByRole("button", { name: "OK" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add first block" })).toBeVisible();

  // The same file chosen again is read again.
  await importFile(page, "rejected/entities.zwo");
  await expect(
    sheet(page).getByRole("heading", { name: "This file can't be imported" }),
  ).toBeVisible();
});
