/**
 * The values the rider can choose to see on the Ride view, besides the ones that are always
 * there: the power and, in free mode, "In zone" (the free ride's "time in current block":
 * the target's zone is the block, so the two are the same clock).
 *
 * Planned rides will add "Time left in workout", "Time left in block" and "Time in current
 * block" (R0.2 slice 12); a free ride has no end and no blocks, so they are not offered yet.
 * The order here is the order on the Ride view and in the sheet.
 */
export const RIDE_METRICS = [
  { id: "heartRate", label: "Heart rate" },
  { id: "cadence", label: "Cadence" },
  { id: "elapsed", label: "Elapsed time" },
  { id: "avgPowerInZone", label: "Average power in zone" },
  { id: "energy", label: "Energy" },
] as const;

export type RideMetricId = (typeof RIDE_METRICS)[number]["id"];

/** At most this many are on at once: the Ride view has room for no more. */
export const MAX_RIDE_METRICS = 4;

/** What is on until the rider chooses: what the Ride view showed before the choice existed. */
export const DEFAULT_RIDE_METRICS: readonly RideMetricId[] = ["heartRate", "cadence", "elapsed"];

const IDS: readonly string[] = RIDE_METRICS.map((metric) => metric.id);

export function isRideMetricId(value: unknown): value is RideMetricId {
  return typeof value === "string" && IDS.includes(value);
}

/**
 * The chosen metrics as a list the Ride view can use: known ones only, once each, in the
 * order of `RIDE_METRICS`, at most `MAX_RIDE_METRICS` (the first ones in that order).
 */
export function normalizeRideMetrics(chosen: readonly unknown[]): RideMetricId[] {
  return RIDE_METRICS.filter((metric) => chosen.includes(metric.id))
    .map((metric) => metric.id)
    .slice(0, MAX_RIDE_METRICS);
}

/** The list with a metric turned on or off. A fifth switch on changes nothing. */
export function toggleRideMetric(
  chosen: readonly RideMetricId[],
  id: RideMetricId,
  on: boolean,
): RideMetricId[] {
  if (on && chosen.length >= MAX_RIDE_METRICS && !chosen.includes(id)) return [...chosen];
  return normalizeRideMetrics(on ? [...chosen, id] : chosen.filter((other) => other !== id));
}
