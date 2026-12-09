import { formatDay } from "./dates";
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

/** The day of the latest ride, as the Planned side says it: "Done 4 Dec". */
export function doneDay(done: Done, now: Date = new Date()): string {
  return `Done ${formatDay(new Date(done.lastWallMs).toISOString(), now)}`;
}

/** The count and the latest ride, as the Planned workout view says them: "Done 2× · last 4 Dec". */
export function doneCount(done: Done, now: Date = new Date()): string {
  return `Done ${done.count}× · last ${formatDay(new Date(done.lastWallMs).toISOString(), now)}`;
}

/** The instant of a workout's latest activity, in milliseconds: its last ride, else its creation. */
function latestActivity(workout: { id: string; created: string }, done: Map<string, Done>) {
  const created = Date.parse(workout.created);
  const last = done.get(workout.id)?.lastWallMs;
  return last === undefined ? created : Math.max(created, last);
}

/**
 * The planned workouts newest first, as the Planned list opens: by their latest activity
 * (last done, else created), as the design orders them. `workouts` is in the order of
 * saving, so of two with the same instant the later saved comes first.
 */
export function byLatestActivity<T extends { id: string; created: string }>(
  workouts: readonly T[],
  done: Map<string, Done>,
): T[] {
  return [...workouts]
    .reverse()
    .map((workout) => ({ workout, at: latestActivity(workout, done) }))
    .sort((a, b) => b.at - a.at)
    .map(({ workout }) => workout);
}
