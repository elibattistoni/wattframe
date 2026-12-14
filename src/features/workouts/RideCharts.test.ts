import { expect, test } from "vitest";
import { rideDetail } from "../../domain/rideDetail";
import { recordedRide } from "../../test/recordedRide";
import { spacedLimits, timeTicks } from "./RideCharts";

/** The power chart's y at 205 W FTP, its scale up to [highest] watts (176 = 0 W, 8 = top). */
const powerY = (highest: number) => (watts: number) => 176 - (watts / highest) * 168;
const limits205 = [113, 154, 185, 215];

test("every zone limit is labelled when the scale is the usual one", () => {
  // No target or power above the FTP's 132 %: the scale ends at 270.6 W.
  expect(spacedLimits(limits205, powerY(205 * 1.32))).toEqual(limits205);
});

test("after a sprint, limits too close to the label below are left out", () => {
  // A 650 W peak: the scale ends at 682.5 W and the limits are 7 to 10 units apart.
  expect(spacedLimits(limits205, powerY(650 * 1.05))).toEqual([113, 185]);
});

test("the time axis has round steps, 5 at most", () => {
  expect(timeTicks(0)).toEqual([0]);
  expect(timeTicks(240)).toEqual([0, 60, 120, 180]);
  expect(timeTicks(3600)).toEqual([0, 900, 1800, 2700]);
  // 24 hours: every 6 hours, as before.
  expect(timeTicks(86_400)).toEqual([0, 21_600, 43_200, 64_800]);
});

test("past 30 hours the step grows in whole hours", () => {
  // 31 hours: 7 hours a step.
  expect(timeTicks(31 * 3600)).toEqual([0, 7, 14, 21, 28].map((hours) => hours * 3600));
});

test("a damaged clock still gets a handful of ticks", () => {
  // 1.07e20: the step rounds to just under a fifth of it, which once drew a sixth tick.
  for (const total of [1e12, 1e15 / 1000, 1.07e20, Number.MAX_VALUE]) {
    const ticks = timeTicks(total);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThanOrEqual(5);
    // Always rising: no two ticks share a place (or a React key).
    ticks.slice(1).forEach((at, index) => expect(at).toBeGreaterThan(ticks[index] ?? at));
  }
  for (const total of [-60, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(timeTicks(total)).toEqual([0]);
  }
});

test("a ride whose recorded end is huge: the chart's axis stays small", () => {
  const ride = recordedRide([{ seconds: 60, watts: 150 }], { ftp: 200 });
  if (!ride.end) throw new Error("a recorded ride has an end");
  ride.end.workoutMs = 1e15;
  const detail = rideDetail(ride, 200);
  expect(detail.series.totalSeconds).toBe(1e12);
  expect(timeTicks(detail.series.totalSeconds).length).toBeLessThanOrEqual(5);
});
