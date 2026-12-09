import { expect, test } from "vitest";
import {
  DEFAULT_RIDE_METRICS,
  isRideMetricId,
  MAX_RIDE_METRICS,
  normalizeRideMetrics,
  toggleRideMetric,
} from "./rideMetrics";

test("the defaults are what the Ride view showed before the choice existed", () => {
  expect(DEFAULT_RIDE_METRICS).toEqual(["heartRate", "cadence", "elapsed"]);
  expect(DEFAULT_RIDE_METRICS.length).toBeLessThanOrEqual(MAX_RIDE_METRICS);
});

test("only the known metrics are ids", () => {
  expect(isRideMetricId("cadence")).toBe(true);
  expect(isRideMetricId("timeLeftInBlock")).toBe(false);
  expect(isRideMetricId(4)).toBe(false);
});

test("a list is cleaned: known ids, once each, in the order of the sheet, at most four", () => {
  expect(normalizeRideMetrics(["energy", "nope", "heartRate", "energy", 7])).toEqual([
    "heartRate",
    "energy",
  ]);
  expect(
    normalizeRideMetrics(["energy", "avgPowerInZone", "elapsed", "cadence", "heartRate"]),
  ).toEqual(["heartRate", "cadence", "elapsed", "avgPowerInZone"]);
});

test("turning a metric on or off", () => {
  expect(toggleRideMetric(["heartRate"], "energy", true)).toEqual(["heartRate", "energy"]);
  expect(toggleRideMetric(["heartRate", "energy"], "heartRate", false)).toEqual(["energy"]);
  expect(toggleRideMetric(["heartRate"], "heartRate", true)).toEqual(["heartRate"]);
});

test("with four on, a fifth does not turn on", () => {
  const four = ["heartRate", "cadence", "elapsed", "avgPowerInZone"] as const;

  expect(toggleRideMetric(four, "energy", true)).toEqual([...four]);
  expect(toggleRideMetric(four, "cadence", false)).toEqual([
    "heartRate",
    "elapsed",
    "avgPowerInZone",
  ]);
});
