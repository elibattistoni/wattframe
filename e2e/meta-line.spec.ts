import { expect, test, type Locator, type Page } from "@playwright/test";

// A workout's line, "Endurance · 24 min · FTP 205 W", may take two lines next to "Pick
// another", but it breaks only after a "·" (WF-70).

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();

/** Saves a workout of steady blocks, imported as a .zwo file, from an empty Builder. */
async function saveImported(page: Page, name: string, power: number, durations: number[]) {
  const xml = durations
    .map((seconds) => `<SteadyState Duration="${seconds}" Power="${power}"/>`)
    .join("");
  await nav(page, "Builder");
  await page.getByTestId("import-file").setInputFiles({
    name: `${name}.zwo`,
    mimeType: "application/xml",
    buffer: Buffer.from(
      `<workout_file><name>${name}</name><workout>${xml}</workout></workout_file>`,
    ),
  });
  await page.getByRole("button", { name: "Save workout" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByRole("status")).toHaveText(`Saved · ${name} is in Planned`);
}

/**
 * Each part is on one line, inside its container, and the dot is level with the first line.
 * A part carries the "·" after it, so a line can only break after a "·".
 */
async function expectWholeParts(line: Locator, parts: string[]) {
  await expect(line).toHaveText(parts.join(" · "));
  await expect(line.locator("[data-zone] + span > span")).toHaveText(
    parts.map((part, place) => (place < parts.length - 1 ? `${part} ·` : part)),
  );
  const found = await line.evaluate((element) => {
    const right = element.getBoundingClientRect().right;
    const dot = element.querySelector("[data-zone]")?.getBoundingClientRect();
    // One span for each part.
    const boxes = [...element.querySelectorAll("[data-zone] + span > span")].map((part) => [
      ...part.getClientRects(),
    ]);
    const first = boxes[0]?.[0];
    return {
      lines: boxes.map((rects) => rects.length),
      outside: boxes.flat().filter((box) => box.right > right + 0.5).length,
      dotOnFirstLine: !!dot && !!first && dot.top >= first.top && dot.bottom <= first.bottom,
    };
  });
  expect(found).toEqual({ lines: parts.map(() => 1), outside: 0, dotOnFirstLine: true });
}

for (const viewport of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`a workout's line breaks only after a "·" at ${viewport.width} × ${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: /Set your FTP/ }).tap();
    await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
    await page.getByRole("button", { name: "Save 205 W" }).tap();
    // The longest category names, one workout of 24 hours and one of 24 minutes.
    await saveImported(page, "Short", 0.65, [1440]);
    await saveImported(page, "Long", 0.65, Array<number>(8).fill(10800));

    const workouts = [
      { name: "Short", parts: ["Endurance", "24 min"] },
      { name: "Long", parts: ["Endurance", "1440 min"] },
    ];
    const recent = (name: string) =>
      page
        .getByRole("list", { name: "Recent planned workouts" })
        .getByRole("button", { name: new RegExp(`^${name}`) });
    const chosen = page.getByRole("region", { name: "Selected workout" });
    await nav(page, "Ride");
    await page.getByRole("tab", { name: "Planned workout" }).tap();
    // The rows of the recent list, while none is chosen.
    for (const { name, parts } of workouts) {
      await expectWholeParts(recent(name).locator("[data-zone]").locator(".."), parts);
    }
    await recent("Short").tap();
    for (const { name, parts } of workouts) {
      if (name !== "Short") {
        await page.getByRole("button", { name: "Pick another" }).tap();
        await page
          .getByRole("list", { name: "Planned workouts" })
          .getByRole("button", { name: new RegExp(`^${name}`) })
          .tap();
      }
      await expect(chosen.getByRole("heading")).toHaveText(name);
      await expectWholeParts(chosen.locator("p"), [...parts, "FTP 205 W"]);
    }

    // The workout's own view writes the same line.
    await nav(page, "Workouts");
    await page
      .getByRole("list", { name: "Planned workouts" })
      .getByRole("button", { name: /^Long/ })
      .tap();
    await expectWholeParts(page.locator("p").filter({ has: page.locator("[data-zone]") }), [
      "Endurance",
      "1440 min",
      "FTP 205 W",
    ]);
  });
}
