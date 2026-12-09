import { zoneStartWatts } from "../../domain/workout";
import { ZONES, type ZoneId } from "../../domain/zones";
import type { FreeTarget } from "../../platform/engine";

/** How a free ride starts: the warm-up ramp, or steady in a zone. */
export type FreeStart = "warm-up" | ZoneId;

export const FREE_STARTS: readonly FreeStart[] = ["warm-up", ...ZONES.map((zone) => zone.id)];

/**
 * The warm-up of a free ride: from 45 % to 75 % of the FTP over 10 minutes (the design's
 * "92→154 W" at 205 W). The engine then holds the last power; it never steps up by itself.
 */
export const WARM_UP = { seconds: 10 * 60, fromPercent: 45, toPercent: 75 } as const;

/** The watts the warm-up ramps between, rounded as the zone limits are. */
export function warmUpWatts(ftp: number): { from: number; to: number } {
  return {
    from: Math.round((ftp * WARM_UP.fromPercent) / 100),
    to: Math.round((ftp * WARM_UP.toPercent) / 100),
  };
}

/**
 * What the engine is asked for when the ride starts. The label goes with the step into the
 * recording, so later views can tell the warm-up and each zone apart.
 */
export function freeTarget(start: FreeStart, ftp: number): FreeTarget {
  if (start === "warm-up") {
    const { from, to } = warmUpWatts(ftp);
    return { watts: from, toWatts: to, seconds: WARM_UP.seconds, label: "warm-up" };
  }
  return { watts: zoneStartWatts(start, ftp), label: `Z${start}` };
}

/**
 * What is kept with the ride, for the views that list and show recorded rides: a version
 * and the ride's name. The engine never reads it.
 */
export function freeRideInfo(): string {
  return JSON.stringify({ version: 1, name: "Free ride" });
}
