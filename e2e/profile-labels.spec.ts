import { expect, test, type Page } from "@playwright/test";
import { PROFILE } from "../src/features/workouts/profileGeometry";

// The time labels under a planned workout's graph never touch, up to 24 hours (WF-71).

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).tap();

// Minutes: short ones, and the long ones whose last label ends at the drawing's edge.
const LENGTHS = [30, 66, 120, 360, 600, 960, 1002, 1200, 1440];

for (const viewport of [
  { width: 360, height: 728 },
  { width: 320, height: 568 },
]) {
  test(`a graph's time labels never touch at ${viewport.width} × ${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: /Set your FTP/ }).tap();
    await page.getByRole("textbox", { name: "FTP in watts" }).fill("205");
    await page.getByRole("button", { name: "Save 205 W" }).tap();
    for (const minutes of LENGTHS) {
      await nav(page, "Builder");
      await page.getByTestId("import-file").setInputFiles({
        name: `W${minutes}.zwo`,
        mimeType: "application/xml",
        // A block is at most 3 hours: as many as the length needs.
        buffer: Buffer.from(
          `<workout_file><name>W${minutes}</name><workout>` +
            Array.from(
              { length: Math.ceil(minutes / 180) },
              (_, index) =>
                `<SteadyState Duration="${Math.min(180, minutes - index * 180) * 60}" Power="0.65"/>`,
            ).join("") +
            `</workout></workout_file>`,
        ),
      });
      await page.getByRole("button", { name: "Save workout" }).tap();
      await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).tap();
      await expect(page.getByRole("status")).toHaveText(`Saved · W${minutes} is in Planned`);
      await page
        .getByRole("list", { name: "Planned workouts" })
        .getByRole("button", { name: new RegExp(`^W${minutes}\\b`) })
        .tap();

      const graph = page.getByRole("img", { name: /^Workout profile/ });
      // The row under the plot: 15 units below its base line (ProfileGraph.tsx).
      const labels = graph.locator(`text[y="${PROFILE.base + 15}"]`);
      await expect(labels.last()).toContainText("min");
      const boxes = await labels.evaluateAll((texts) =>
        texts.map((text) => text.getBoundingClientRect().toJSON() as DOMRect),
      );
      const right = await graph.evaluate((svg) => svg.getBoundingClientRect().right);
      const gaps = boxes.slice(1).map((box, index) => box.left - (boxes[index]?.right ?? 0));
      expect(Math.min(...gaps), `${minutes} min: gaps ${gaps.join(", ")}`).toBeGreaterThan(1);
      expect(boxes.at(-1)?.right, `${minutes} min`).toBeLessThanOrEqual(right + 0.5);
      await page.getByRole("banner").getByRole("button", { name: "Workouts" }).tap();
    }
  });
}
