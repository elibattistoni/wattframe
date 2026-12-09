import { rideTargets } from "../../domain/rideDetail";
import { rideName } from "../../domain/rideSummary";
import { rideToBlocks } from "../../domain/rideToWorkout";
import { cleanWorkoutName } from "../../domain/workoutName";
import type { RecordedRide } from "../../platform/engine";
import { plannedBlocks, plannedFtp, plannedWorkoutId, type RideWorkout } from "../ride/planStart";

/**
 * The workout a completed ride gives "Ride again" and "Save as planned workout" (decisions
 * log, 2026-12-07: "the version stored with the ride; for a free ride, its segments").
 *
 * - A planned ride: the workout as it was ridden, kept with the ride, with its own FTP if it
 *   had one and the id of the planned workout it came from. Its watts come from the FTP of
 *   the day (the Profile's, or the workout's own), not from the FTP it was ridden at.
 * - A free ride, or a planned ride whose blocks were not kept (a workout over the engine's
 *   64 KB): its targets made into blocks by the conversion rule (`rideToBlocks`), as shares
 *   of the FTP it was ridden at. It follows the Profile FTP (Elisa, 2026-12-09).
 *
 * Its name is the ride's, cut to a workout's 60 characters. Null when the ride has nothing
 * ridden to make blocks of.
 */
export function workoutOfRide(ride: RecordedRide, fallbackFtp: number): RideWorkout | null {
  const name = cleanWorkoutName(rideName(ride)) ?? "Planned workout";
  const id = ride.mode === "plan" ? plannedWorkoutId(ride.info) : null;
  const withId = id === null ? {} : { id };
  const kept = ride.mode === "plan" ? plannedBlocks(ride.info) : null;
  if (kept) {
    const ftp = plannedFtp(ride.info);
    return { name, blocks: kept, ...withId, ...(ftp === undefined ? {} : { ftp }) };
  }
  const blocks = rideToBlocks(rideTargets(ride), ride.ftp ?? fallbackFtp);
  return blocks === null ? null : { name, blocks, ...withId };
}
