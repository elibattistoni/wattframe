import type { EngineState } from "../../platform/engine";

/**
 * What the engine does not give: the energy of the ride and the average power in the
 * current zone. The view adds them up from the states it sees, power times the ride time
 * that passed between two states, so they count only what the view has watched.
 */
export interface RideTotals {
  rideId: string;
  /** Ride time at the last state seen. */
  atMs: number;
  /** Watts times milliseconds with a power value, since the view saw the ride first. */
  rideWms: number;
  /** Whether any power was counted: a measured 0 W counts, a missing power does not. */
  measured: boolean;
  /** The same since the target entered its current zone, and how long that was. */
  zoneWms: number;
  zoneMs: number;
  /** Where the zone count started (`ZoneClock.sinceMs`): another start begins a new count. */
  zoneSinceMs: number;
}

/**
 * A gap between two states longer than this is not counted: the app was away, and
 * guessing the power in between would be inventing it. The engine sends a state each
 * second.
 */
export const MAX_GAP_MS = 5000;

/**
 * Adds what happened since the last state. Ride time stands still while paused or on
 * hold, so those add nothing; a missing power adds nothing either (never 0 W).
 * `zoneSinceMs` is where "In zone" counts from; when it moves, the zone's average starts again.
 */
export function followTotals(
  totals: RideTotals | null,
  state: EngineState,
  zoneSinceMs: number | null,
): RideTotals | null {
  if (state.rideId === null) return totals;
  const since = zoneSinceMs ?? state.workoutMs;
  if (totals === null || totals.rideId !== state.rideId) {
    return {
      rideId: state.rideId,
      atMs: state.workoutMs,
      rideWms: 0,
      measured: false,
      zoneWms: 0,
      zoneMs: 0,
      zoneSinceMs: since,
    };
  }
  const zoneChanged = since !== totals.zoneSinceMs;
  const passed = state.workoutMs - totals.atMs;
  // An older state (a read that raced an event) is not a new moment, and neither is the same
  // state again unless its zone count started. The totals must be the same object, or the
  // view that follows them would render again, and again.
  if (passed < 0 || (passed === 0 && !zoneChanged)) return totals;
  const counted = passed > 0 && passed <= MAX_GAP_MS && state.powerW !== null;
  const watts = counted ? (state.powerW ?? 0) : 0;
  // The ride's energy takes the whole interval; the zone only the part after its count began.
  const inZoneMs = counted ? Math.max(0, state.workoutMs - Math.max(totals.atMs, since)) : 0;
  const base = zoneChanged ? { zoneWms: 0, zoneMs: 0 } : totals;
  return {
    rideId: totals.rideId,
    atMs: Math.max(totals.atMs, state.workoutMs),
    rideWms: totals.rideWms + watts * (counted ? passed : 0),
    measured: totals.measured || counted,
    zoneWms: base.zoneWms + watts * inZoneMs,
    zoneMs: base.zoneMs + inZoneMs,
    zoneSinceMs: since,
  };
}

/** Whole kilojoules, or null before any power was counted (a counted 0 W is 0 kJ). */
export function energyKj(totals: RideTotals | null): number | null {
  if (totals === null || !totals.measured) return null;
  return Math.round(totals.rideWms / 1_000_000);
}

/** Whole watts, or null before any power was counted in this zone. */
export function zoneAverageW(totals: RideTotals | null): number | null {
  if (totals === null || totals.zoneMs === 0) return null;
  return Math.round(totals.zoneWms / totals.zoneMs);
}
