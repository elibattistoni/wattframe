import { zoneOfWatts } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";

/** Where "In zone" counts from: when the ride's target entered its current zone. */
export interface ZoneClock {
  rideId: string;
  zone: ZoneId;
  /** The step the engine was on when the clock last looked. */
  stepIndex: number;
  /** Ride time (the workout clock) when the target entered the zone. */
  sinceMs: number;
}

/**
 * Follows the zone of the target. A new target in the same zone (a ±5 W step) does not
 * restart it; a target in another zone does, from the start of the step that brought it
 * or, for a ramp that crosses a limit, from the moment the change is seen.
 *
 * The engine keeps no such clock: a view that first sees the ride mid-way (the app was
 * opened again) counts from the start of the current step, the best the state tells.
 */
export function followZone(
  clock: ZoneClock | null,
  state: EngineState,
  ftp: number,
): ZoneClock | null {
  if (state.rideId === null || state.targetW === null) return clock;
  const zone = zoneOfWatts(state.targetW, ftp).id;
  const sameRide = clock !== null && clock.rideId === state.rideId;
  if (sameRide && clock.zone === zone) {
    return clock.stepIndex === state.stepIndex ? clock : { ...clock, stepIndex: state.stepIndex };
  }
  const stepStartMs = Math.max(0, state.workoutMs - state.stepElapsedMs);
  const sinceMs = sameRide && clock.stepIndex === state.stepIndex ? state.workoutMs : stepStartMs;
  return { rideId: state.rideId, zone, stepIndex: state.stepIndex, sinceMs };
}

/** How long the target has been in its zone, in milliseconds. */
export function inZoneMs(clock: ZoneClock, state: EngineState): number {
  return Math.max(0, state.workoutMs - clock.sinceMs);
}
