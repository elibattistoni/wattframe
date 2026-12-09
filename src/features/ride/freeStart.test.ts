import { expect, test } from "vitest";
import { freeRideInfo, freeTarget, FREE_STARTS, warmUpWatts } from "./freeStart";

test("the warm-up ramps from 45 % to 75 % of the FTP over 10 minutes", () => {
  // The design's numbers at 205 W.
  expect(warmUpWatts(205)).toEqual({ from: 92, to: 154 });
  expect(freeTarget("warm-up", 205)).toEqual({
    watts: 92,
    toWatts: 154,
    seconds: 600,
    label: "warm-up",
  });
});

test("a zone starts steady near its middle, as a zone block in the Builder does", () => {
  // The design's Zone change sheet: "Z3 170 W → Z4 200 W" at 205 W.
  expect(freeTarget(3, 205)).toEqual({ watts: 170, label: "Z3" });
  expect(freeTarget(4, 205)).toEqual({ watts: 200, label: "Z4" });
  expect(freeTarget(1, 205).watts).toBeLessThanOrEqual(113);
  expect(freeTarget(6, 205).watts).toBeGreaterThanOrEqual(247);
});

test("the choices are the warm-up, then Z1 to Z6", () => {
  expect(FREE_STARTS).toEqual(["warm-up", 1, 2, 3, 4, 5, 6]);
});

test("the ride's info names it", () => {
  expect(JSON.parse(freeRideInfo())).toEqual({ version: 1, name: "Free ride" });
});
