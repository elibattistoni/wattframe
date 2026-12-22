import { expect, test } from "vitest";
import type { Block } from "../../domain/workout";
import { profileBoxes, profileLabels, profileTicks, PROFILE } from "./profileGeometry";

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

test("on a 24 hour workout the number that would touch the last label is left out", () => {
  expect(profileLabels(1440 * 60).map((label) => label.text)).toEqual([
    "0",
    "240",
    "480",
    "720",
    "960",
    "1440 min",
  ]);
  // Its mark stays.
  expect(profileTicks(1440 * 60)).toHaveLength(7);
});

test("a 66 minute workout keeps all its numbers", () => {
  expect(profileLabels(66 * 60).map((label) => label.text)).toEqual([
    "0",
    "10",
    "20",
    "30",
    "40",
    "50",
    "60 min",
  ]);
});

test("on a 2 hour workout 100 gives way to 120 min", () => {
  expect(profileLabels(120 * 60).map((label) => label.text)).toEqual([
    "0",
    "20",
    "40",
    "60",
    "80",
    "120 min",
  ]);
});

test("up to 24 hours, at most one number is left out, never the last", () => {
  for (let minutes = 1; minutes <= 1440; minutes++) {
    const ticks = profileTicks(minutes * 60);
    const labels = profileLabels(minutes * 60);
    expect(labels.length).toBeGreaterThanOrEqual(ticks.length - 1);
    const last = ticks.length > 1 ? `${ticks.at(-1)?.minutes} min` : "0";
    expect(labels.at(-1)?.text).toBe(last);
  }
});
