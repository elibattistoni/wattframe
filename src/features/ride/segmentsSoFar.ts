import { rideSegments, type Segment } from "../../domain/rideDetail";
import { zoneOfWatts } from "../../domain/workout";
import { zoneOfLabel, type ZoneId } from "../../domain/zones";
import type { EngineState, RecordedRide } from "../../platform/engine";

/**
 * The segment the ride is in now, as the completed ride will count it (`rideSegments`): a
 * ramp that runs (a warm-up or a cool-down) is a segment of its own, its step; any other
 * target is the zone it is in. A zone change's 3 s ramp is already the zone it goes to.
 */
export type LiveSegment = { kind: "ramp"; stepIndex: number } | { kind: "steady"; zone: ZoneId };

export function liveSegment(state: EngineState, ftp: number): LiveSegment | null {
  if (state.targetW === null) return null;
  const labelled = zoneOfLabel(state.stepLabel);
  if (labelled !== null) return { kind: "steady", zone: labelled };
  if (state.stepRemainingMs !== null) return { kind: "ramp", stepIndex: state.stepIndex };
  return { kind: "steady", zone: zoneOfWatts(state.targetW, ftp).id };
}

/** Changes when the segment does: then the one before it has ended, and is read. */
export function segmentKey(segment: LiveSegment | null): string {
  if (segment === null) return "none";
  return segment.kind === "ramp" ? `ramp ${segment.stepIndex}` : `zone ${segment.zone}`;
}

/**
 * The segments of [ride] (what is recorded so far) that have ended, newest first: every
 * segment but the one the ride is in now ([now]). That one is in the recording only once a
 * second of it was written: until then, the last segment recorded has ended too.
 */
export function finishedSegments(
  ride: RecordedRide,
  ftp: number,
  now: LiveSegment | null,
): Segment[] {
  const segments = rideSegments(ride, ftp);
  const last = segments[segments.length - 1];
  if (last !== undefined && now !== null && isNow(ride, last, now)) segments.pop();
  return segments.reverse();
}

function isNow(ride: RecordedRide, last: Segment, now: LiveSegment): boolean {
  if (now.kind === "steady") return last.kind === "steady" && last.zone.id === now.zone;
  // A ramp is its own step: the last segment is it if the last second ridden was on it.
  if (last.kind !== "ramp") return false;
  const { state, stepIndex } = ride.rows;
  for (let index = state.length - 1; index >= 0; index--) {
    if (state[index] === "running") return stepIndex[index] === now.stepIndex;
  }
  return false;
}
