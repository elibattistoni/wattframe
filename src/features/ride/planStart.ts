import { isValidFtp, workoutFtp } from "../../domain/ftp";
import { expand, isBlock, keptBlock, type Block } from "../../domain/workout";
import type { StartRequest, StartResult } from "../../platform/engine";
import { isWorkoutId, type Workout } from "../../storage/workoutFiles";
import { planTexts } from "./noticeTexts";

/**
 * What the "Planned workout" tab rides: a planned workout, or a workout taken from a
 * completed ride by "Ride again". `id` is the planned workout it is, or was taken from; a
 * free ride's blocks have none.
 */
export interface RideWorkout extends Pick<Workout, "name" | "blocks" | "ftp"> {
  id?: string;
}

/**
 * What the engine is asked for when a planned workout starts: its steps in watts, at the
 * workout's own FTP or the Profile's (`workoutFtp`), what is kept with the ride, whether
 * block change alerts are on (the engine times them), and what the ride notification says.
 */
export function planRequest(
  workout: RideWorkout,
  profileFtp: number,
  blockAlerts: boolean,
): StartRequest {
  const ftp = workoutFtp(workout.ftp, profileFtp);
  const steps = expand(workout.blocks, ftp);
  return {
    mode: "plan",
    steps,
    ftp,
    info: planRideInfo(workout),
    blockAlerts,
    texts: planTexts(workout.name, steps, workout.blocks, ftp),
  };
}

/**
 * What is kept with a planned ride: its name, for the views that list and show recorded
 * rides; the planned workout's id, so its Completed view can open it while it exists; and
 * the workout as built (its blocks, and its own FTP if it has one), so the ride can be shown
 * and ridden again after the workout was edited or deleted. The engine never reads it.
 */
export function planRideInfo(workout: RideWorkout): string {
  const kept: { blocks: Block[]; ftp?: number } = { blocks: workout.blocks.map(keptBlock) };
  if (workout.ftp !== undefined) kept.ftp = workout.ftp;
  const id = workout.id === undefined ? {} : { workoutId: workout.id };
  const whole = JSON.stringify({ version: 1, name: workout.name, ...id, workout: kept });
  // The engine refuses an `info` over 64 KB, and a start it refuses would be refused every
  // time. A workout that big (hundreds of blocks) keeps only its name and id: the ride still
  // starts, and its ramps are named by their watts.
  if (fits(whole)) return whole;
  const named = JSON.stringify({ version: 1, name: workout.name, ...id });
  // A name of 60 characters can still be huge (combining marks): then the ride gets a plain one.
  return fits(named) ? named : JSON.stringify({ version: 1, name: "Planned workout", ...id });
}

/** A ride's `info` as an object, or null when it is none (not JSON, or no object). */
function infoObject(info: string | null): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(info ?? "null");
    return typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The planned workout a ride was ridden from, by id, or null: a free ride, a planned ride
 * recorded before rides kept the id, or `info` that is damaged.
 */
export function plannedWorkoutId(info: string | null): string | null {
  const id = infoObject(info)?.workoutId;
  return isWorkoutId(id) ? id : null;
}

/** The workout's own FTP kept with a planned ride, or undefined when it followed the Profile. */
export function plannedFtp(info: string | null): number | undefined {
  const workout = infoObject(info)?.workout;
  const ftp =
    typeof workout === "object" && workout !== null
      ? (workout as { ftp?: unknown }).ftp
      : undefined;
  return isValidFtp(ftp) ? ftp : undefined;
}

const fits = (info: string) => new TextEncoder().encode(info).length <= INFO_MAX_BYTES;

/** The most `info` the engine takes with a start, in bytes of UTF-8 (`MAX_INFO_BYTES`). */
export const INFO_MAX_BYTES = 64 * 1024;

/** The blocks kept with a planned ride, or null when its `info` holds none it can use. */
export function plannedBlocks(info: string | null): Block[] | null {
  try {
    const data: unknown = JSON.parse(info ?? "null");
    const blocks =
      typeof data === "object" && data !== null
        ? (data as { workout?: { blocks?: unknown } }).workout?.blocks
        : undefined;
    return Array.isArray(blocks) && blocks.length > 0 && blocks.every(isBlock)
      ? blocks.map(keptBlock)
      : null;
  } catch {
    return null;
  }
}

/** What the rider is told when a start was refused. Not on the design. */
export const START_REFUSED: Record<
  Exclude<StartResult, "started" | "starting" | "already_riding">,
  string
> = {
  not_in_front: "The ride did not start because WattFrame left the screen. Start it again.",
  trainer_not_ready: "The trainer is not ready yet. Try again in a moment.",
  invalid_setup: "The ride could not start. Try again.",
  // Only a real trainer refuses control (R0.3). The design's "Trainer control unavailable".
  control_unavailable:
    "Trainer control unavailable. Close other apps that use the trainer, then try again.",
};

/** What the rider is told when the start call itself failed. */
export function startFailed(error: unknown): string {
  const code =
    typeof error === "object" && error !== null ? (error as { code?: unknown }).code : null;
  return code === "RECORDING_FAILED"
    ? "The phone could not store the ride, so it did not start. Try again."
    : "The ride could not start. Try again.";
}
