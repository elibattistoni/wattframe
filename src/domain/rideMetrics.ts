/**
 * The values the rider can choose to see on the Ride view, besides the ones that are always
 * there. A free ride always shows the power and "In zone" (the free ride's "time in current
 * block": the target's zone is the block, so the two are the same clock). A planned ride
 * always shows the power and "Block ends in" (board 3 of "Ride v1"), so "Time left in block"
 * is not offered: it is the same clock.
 *
 * Each mode keeps its own choice: a planned ride offers values a free ride has no use for
 * (a free ride has no end and no blocks), and "Average power in zone" only in a free ride
 * (a planned ride changes zone with its blocks). The order here is the order on the Ride view
 * and in the sheet.
 */
export const RIDE_METRICS = [
  { id: "heartRate", label: "Heart rate", modes: ["free", "plan"] },
  { id: "cadence", label: "Cadence", modes: ["free", "plan"] },
  { id: "elapsed", label: "Elapsed time", modes: ["free", "plan"] },
  { id: "avgPowerInZone", label: "Average power in zone", modes: ["free"] },
  { id: "energy", label: "Energy", modes: ["free", "plan"] },
  { id: "workoutLeft", label: "Time left in workout", modes: ["plan"] },
  { id: "timeInBlock", label: "Time in current block", modes: ["plan"] },
] as const;

export type RideMetricId = (typeof RIDE_METRICS)[number]["id"];

/** The two kinds of ride: each has its own list of values. */
export type RideMetricMode = "free" | "plan";

/** At most this many are on at once in a mode: the Ride view has room for no more. */
export const MAX_RIDE_METRICS = 4;

/** What a free ride shows until the rider chooses: what it showed before the choice existed. */
export const DEFAULT_RIDE_METRICS: readonly RideMetricId[] = ["heartRate", "cadence", "elapsed"];

/** What a planned ride shows until the rider chooses: board 3's values. */
export const DEFAULT_PLAN_METRICS: readonly RideMetricId[] = [
  "heartRate",
  "cadence",
  "elapsed",
  "workoutLeft",
];

/** The values a mode offers, in their order. */
export function rideMetricsFor(mode: RideMetricMode) {
  return RIDE_METRICS.filter((metric) => (metric.modes as readonly string[]).includes(mode));
}

const IDS: readonly string[] = RIDE_METRICS.map((metric) => metric.id);

export function isRideMetricId(value: unknown): value is RideMetricId {
  return typeof value === "string" && IDS.includes(value);
}

/**
 * The chosen metrics as a list the Ride view can use: ones the mode offers, once each, in
 * the order of `RIDE_METRICS`, at most `MAX_RIDE_METRICS` (the first ones in that order).
 */
export function normalizeRideMetrics(
  chosen: readonly unknown[],
  mode: RideMetricMode,
): RideMetricId[] {
  return rideMetricsFor(mode)
    .filter((metric) => chosen.includes(metric.id))
    .map((metric) => metric.id)
    .slice(0, MAX_RIDE_METRICS);
}

/**
 * The chosen metrics a ride can show: without Cadence while nothing measures it (the trainer
 * sends none and there is no sensor), so that its place is free. The choice itself is kept.
 */
export function shownRideMetrics(
  chosen: readonly RideMetricId[],
  noCadence: boolean,
): RideMetricId[] {
  return noCadence ? chosen.filter((id) => id !== "cadence") : [...chosen];
}

/**
 * The list with a metric turned on or off. A fifth switch on, or one the mode does not offer,
 * changes nothing.
 */
export function toggleRideMetric(
  chosen: readonly RideMetricId[],
  id: RideMetricId,
  on: boolean,
  mode: RideMetricMode,
): RideMetricId[] {
  if (on && chosen.length >= MAX_RIDE_METRICS && !chosen.includes(id)) return [...chosen];
  return normalizeRideMetrics(on ? [...chosen, id] : chosen.filter((other) => other !== id), mode);
}
