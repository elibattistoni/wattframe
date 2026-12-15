import { expect, test } from "vitest";
import {
  DEFAULT_PLAN_METRICS,
  DEFAULT_RIDE_METRICS,
  isRideMetricId,
  MAX_RIDE_METRICS,
  normalizeRideMetrics,
  rideMetricsFor,
  shownRideMetrics,
  toggleRideMetric,
} from "./rideMetrics";

test("the defaults are what the Ride view showed before the choice existed", () => {
  expect(DEFAULT_RIDE_METRICS).toEqual(["heartRate", "cadence", "elapsed"]);
  expect(DEFAULT_RIDE_METRICS.length).toBeLessThanOrEqual(MAX_RIDE_METRICS);
});

test("only the known metrics are ids", () => {
  expect(isRideMetricId("cadence")).toBe(true);
  expect(isRideMetricId("timeInBlock")).toBe(true);
  // "Block ends in" is always on a planned ride: "Time left in block" is not offered.
  expect(isRideMetricId("timeLeftInBlock")).toBe(false);
  expect(isRideMetricId(4)).toBe(false);
});

test("a list is cleaned: known ids, once each, in the order of the sheet, at most four", () => {
  expect(normalizeRideMetrics(["energy", "nope", "heartRate", "energy", 7], "free")).toEqual([
    "heartRate",
    "energy",
  ]);
  expect(
    normalizeRideMetrics(["energy", "avgPowerInZone", "elapsed", "cadence", "heartRate"], "free"),
  ).toEqual(["heartRate", "cadence", "elapsed", "avgPowerInZone"]);
});

test("turning a metric on or off", () => {
  expect(toggleRideMetric(["heartRate"], "energy", true, "free")).toEqual(["heartRate", "energy"]);
  expect(toggleRideMetric(["heartRate", "energy"], "heartRate", false, "free")).toEqual(["energy"]);
  expect(toggleRideMetric(["heartRate"], "heartRate", true, "free")).toEqual(["heartRate"]);
});

test("with four on, a fifth does not turn on", () => {
  const four = ["heartRate", "cadence", "elapsed", "avgPowerInZone"] as const;

  expect(toggleRideMetric(four, "energy", true, "free")).toEqual([...four]);
  expect(toggleRideMetric(four, "cadence", false, "free")).toEqual([
    "heartRate",
    "elapsed",
    "avgPowerInZone",
  ]);
});

test("each mode offers its own values, in the order of the sheet", () => {
  expect(rideMetricsFor("free").map((metric) => metric.id)).toEqual([
    "heartRate",
    "cadence",
    "elapsed",
    "avgPowerInZone",
    "energy",
  ]);
  expect(rideMetricsFor("plan").map((metric) => metric.id)).toEqual([
    "heartRate",
    "cadence",
    "elapsed",
    "energy",
    "workoutLeft",
    "timeInBlock",
  ]);
});

test("a planned ride shows board 3's values until the rider chooses", () => {
  expect(DEFAULT_PLAN_METRICS).toEqual(["heartRate", "cadence", "elapsed", "workoutLeft"]);
  expect(normalizeRideMetrics(DEFAULT_PLAN_METRICS, "plan")).toEqual([...DEFAULT_PLAN_METRICS]);
});

test("a list keeps only what its mode offers", () => {
  expect(normalizeRideMetrics(["workoutLeft", "heartRate", "timeInBlock"], "free")).toEqual([
    "heartRate",
  ]);
  expect(normalizeRideMetrics(["avgPowerInZone", "energy", "timeInBlock"], "plan")).toEqual([
    "energy",
    "timeInBlock",
  ]);
  expect(toggleRideMetric(["heartRate"], "avgPowerInZone", true, "plan")).toEqual(["heartRate"]);
  expect(toggleRideMetric(["heartRate"], "timeInBlock", true, "free")).toEqual(["heartRate"]);
});

test("in a planned ride, with four on, a fifth does not turn on", () => {
  const four = ["heartRate", "cadence", "elapsed", "workoutLeft"] as const;

  expect(toggleRideMetric(four, "timeInBlock", true, "plan")).toEqual([...four]);
  expect(toggleRideMetric(four, "workoutLeft", false, "plan")).toEqual([
    "heartRate",
    "cadence",
    "elapsed",
  ]);
});

test("without a cadence to measure, Cadence gives its place and the rest stays", () => {
  expect(shownRideMetrics(["heartRate", "cadence", "elapsed"], true)).toEqual([
    "heartRate",
    "elapsed",
  ]);
  expect(shownRideMetrics(["heartRate", "cadence"], false)).toEqual(["heartRate", "cadence"]);
});
