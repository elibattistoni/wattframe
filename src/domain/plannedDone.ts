import type { RideSummary } from "./rideSummary";

/** How often a planned workout was ridden, and when last: what the Planned side shows. */
export interface Done {
  /** Completed rides of it. */
  count: number;
  /** When the latest of them started, in milliseconds since 1970. */
  lastWallMs: number;
}

/**
 * The completed rides counted by the planned workout they were ridden from. A ride without
 * a workout id (a free ride, or a planned ride recorded before rides kept the id) counts for
 * none. Ride again of a planned ride keeps the id, and so does an edit of the workout: both
 * count for it.
 */
export function doneByWorkout(rides: readonly RideSummary[]): Map<string, Done> {
  const done = new Map<string, Done>();
  for (const ride of rides) {
    if (ride.workoutId === null) continue;
    const seen = done.get(ride.workoutId);
    done.set(ride.workoutId, {
      count: (seen?.count ?? 0) + 1,
      lastWallMs: Math.max(seen?.lastWallMs ?? -Infinity, ride.startedWallMs),
    });
  }
  return done;
}
