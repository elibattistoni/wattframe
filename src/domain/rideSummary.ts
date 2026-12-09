import type { RecordedRide, RecordedRows } from "../platform/engine";
import { categoryOf, type Category } from "./category";
import { zoneOfWatts } from "./workout";
import type { ZoneId } from "./zones";

/** A completed ride as the Completed list shows it, worked out from its recording. */
export interface RideSummary {
  /** The ride's id: the name of its folder. */
  id: string;
  name: string;
  /** The time of day the ride started, in milliseconds since 1970. */
  startedWallMs: number;
  category: Category;
  /** Time ridden: the workout clock at the end. Pauses and holds do not count. */
  seconds: number;
  /** The thumbnail: the zone of the power over the ride, in a few stretches. */
  shape: { zone: ZoneId; seconds: number }[];
  /** Something of the recording could not be read, so the summary may be incomplete. */
  damaged: boolean;
  /**
   * The planned workout the ride was ridden from, by id: what the Planned side counts as
   * done. Null for a free ride, and for a planned ride recorded before rides kept the id.
   */
  workoutId: string | null;
}

/** How many stretches the thumbnail of a ride has at most: one per 2 px of its 56. */
export const SHAPE_PARTS = 28;

/** A name a ride gets when the interface stored none with it. */
export const DEFAULT_NAMES = { free: "Free ride", plan: "Planned workout" } as const;

/** The longest name a list shows; a longer one in `info` is cut. */
const MAX_NAME = 100;

/**
 * The name the interface stored with the ride: `info` is JSON with a `name`, as the Ride
 * views write it (`{ version: 1, name }`). Without one, the ride's kind names it.
 */
export function rideName(ride: Pick<RecordedRide, "info" | "mode">): string {
  try {
    const data: unknown = JSON.parse(ride.info ?? "null");
    const name =
      typeof data === "object" && data !== null ? (data as { name?: unknown }).name : null;
    if (typeof name === "string" && name.trim() !== "") return name.trim().slice(0, MAX_NAME);
  } catch {
    // Not JSON: no name.
  }
  return DEFAULT_NAMES[ride.mode];
}

/**
 * The 3-second power of each second ridden, in order: the average of that second's power and
 * of the two ridden seconds before it that have one. A second counts as ridden while the ride
 * runs and the trainer measured power; paused, held and unmeasured seconds are left out, not
 * counted as 0.
 */
export function threeSecondPower(rows: RecordedRows): number[] {
  const out: number[] = [];
  const last: number[] = [];
  rows.state.forEach((state, index) => {
    const power = rows.powerW[index];
    if (state !== "running" || power === null || power === undefined) return;
    last.push(power);
    if (last.length > 3) last.shift();
    out.push(last.reduce((sum, value) => sum + value, 0) / last.length);
  });
  return out;
}

/** The zone of a power at an FTP, the power rounded to whole watts as the zones are. */
function zoneOf(watts: number, ftp: number): ZoneId {
  return zoneOfWatts(Math.round(watts), ftp).id;
}

/** How many seconds of 3-second power fall in each zone at [ftp]. */
export function rideSecondsInZones(power: readonly number[], ftp: number): Record<ZoneId, number> {
  const seconds: Record<ZoneId, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const watts of power) seconds[zoneOf(watts, ftp)] += 1;
  return seconds;
}

/**
 * The thumbnail of a ride: its ridden seconds cut into at most [parts] stretches of equal
 * length, each in the zone of its average 3-second power. Neighbours in one zone are joined
 * when drawn.
 */
export function rideShape(
  power: readonly number[],
  ftp: number,
  parts: number = SHAPE_PARTS,
): RideSummary["shape"] {
  const count = Math.min(parts, power.length);
  const shape: RideSummary["shape"] = [];
  for (let part = 0; part < count; part++) {
    const from = Math.floor((part * power.length) / count);
    const to = Math.floor(((part + 1) * power.length) / count);
    const slice = power.slice(from, to);
    const average = slice.reduce((sum, value) => sum + value, 0) / slice.length;
    shape.push({ zone: zoneOf(average, ftp), seconds: slice.length });
  }
  return shape;
}

/**
 * A ride as the Completed list shows it. Its zones and its category come from the FTP it
 * was ridden at; [fallbackFtp] (the rider's FTP now) serves only a ride recorded without one.
 * [workoutId] is the planned workout it was ridden from, as its `info` says (`planStart.ts`
 * reads it).
 */
export function summarizeRide(
  ride: RecordedRide,
  fallbackFtp: number,
  workoutId: string | null,
): RideSummary {
  const ftp = ride.ftp ?? fallbackFtp;
  const power = threeSecondPower(ride.rows);
  const workoutMs = ride.end?.workoutMs ?? ride.rows.workoutMs[ride.rows.workoutMs.length - 1] ?? 0;
  return {
    id: ride.id,
    name: rideName(ride),
    startedWallMs: ride.startedWallMs,
    category: categoryOf(rideSecondsInZones(power, ftp)),
    seconds: Math.round(workoutMs / 1000),
    shape: rideShape(power, ftp),
    damaged: ride.droppedLines > 0 || ride.unreadableFiles.length > 0,
    workoutId,
  };
}
