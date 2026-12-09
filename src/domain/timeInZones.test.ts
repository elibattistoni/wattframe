import { expect, test } from "vitest";
import { timeInZones, wholePercents } from "./timeInZones";
import { powerOf, type Block } from "./workout";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: powerOf(watts, 205),
  seconds,
});

test("the percents of the board's workout: 55, 14 and 31", () => {
  // 36:00 in Z4, 9:36 in Z2, 20:24 in Z1 of 66 minutes.
  expect(wholePercents([1224, 576, 2160])).toEqual([31, 14, 55]);
});

test("rounded percents always add up to 100; the points left go to the largest remainders", () => {
  expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
  expect(wholePercents([2, 1, 1, 1, 1, 1])).toEqual([29, 15, 14, 14, 14, 14]);
  for (const values of [
    [7, 13, 29, 51],
    [1, 2, 3, 4, 5, 6],
    [999, 1],
  ]) {
    expect(wholePercents(values).reduce((sum, value) => sum + value, 0)).toBe(100);
  }
});

test("nothing to share gives 0", () => {
  expect(wholePercents([0, 0])).toEqual([0, 0]);
  expect(wholePercents([])).toEqual([]);
});

test("time in zones lists the zones the workout uses, Z1 first", () => {
  const zones = timeInZones([steady(189, 720), steady(103, 240), steady(189, 720)], 205);
  expect(zones.map(({ zone, seconds, percent }) => [zone.id, seconds, percent])).toEqual([
    [1, 240, 14],
    [4, 1440, 86],
  ]);
});
