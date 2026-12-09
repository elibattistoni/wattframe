import { rideName } from "../../domain/rideSummary";
import { formatDuration } from "../../domain/workout";
import type { RecordedRide } from "../../platform/engine";

/** What the Interrupted ride sheet says of a ride the app's stop cut short (board 22). */
export interface InterruptedSummary {
  /** The name kept with the ride, or its kind: "Free ride", "Planned workout". */
  name: string;
  startedWallMs: number;
  /** The time ridden that was recorded, in whole seconds: pauses and holds do not count. */
  recordedSeconds: number;
  /** A planned workout's whole length, in whole seconds; null in free mode. */
  plannedSeconds: number | null;
}

export function interruptedSummary(ride: RecordedRide): InterruptedSummary {
  const lastStep = ride.steps.at(-1);
  return {
    name: rideName(ride),
    startedWallMs: ride.startedWallMs,
    recordedSeconds: Math.floor((ride.rows.workoutMs.at(-1) ?? 0) / 1000),
    // A plan hands over all its steps at the start: the last one ends the workout.
    plannedSeconds:
      ride.mode === "plan" && lastStep !== undefined
        ? Math.round((lastStep.startMs + lastStep.durationMs) / 1000)
        : null,
  };
}

/** "30:18 of 66:00", or "30:18" in free mode: how much of the ride was recorded. */
export function recordedPart(summary: InterruptedSummary): string {
  const recorded = formatDuration(summary.recordedSeconds);
  return summary.plannedSeconds === null
    ? recorded
    : `${recorded} of ${formatDuration(summary.plannedSeconds)}`;
}
