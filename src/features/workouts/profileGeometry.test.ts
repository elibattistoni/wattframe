import { expect, test } from "vitest";
import type { Block } from "../../domain/workout";
import { profileBoxes, profileTicks, PROFILE } from "./profileGeometry";

const block = (power: number, seconds: number): Block => ({ type: "steady", power, seconds });

test("a 66 minute workout has a mark every 10 minutes, up to 60, as on the board", () => {
  const ticks = profileTicks(66 * 60);
  expect(ticks.map((tick) => tick.minutes)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  // The board puts 10 min at x 82.2.
  expect(ticks[1]?.x).toBeCloseTo(82.2, 1);
});

test("never more than seven marks, short or long", () => {
  for (const minutes of [1, 12, 30, 45, 66, 90, 135, 180, 300, 600]) {
    const ticks = profileTicks(minutes * 60);
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(ticks[0]?.minutes).toBe(0);
  }
  expect(profileTicks(30 * 60).map((tick) => tick.minutes)).toEqual([0, 5, 10, 15, 20, 25, 30]);
});

test("the blocks fill the plot from its left to its right edge", () => {
  const boxes = profileBoxes([block(0.5, 600), block(1, 1200)]);
  expect(boxes[0]?.x).toBe(PROFILE.left);
  const last = boxes[1];
  expect((last?.x ?? 0) + (last?.width ?? 0) + 1).toBeCloseTo(PROFILE.right, 5);
});
