import { formatDuration } from "../../domain/workout";
import type { CommandAnswer, EngineState } from "../../platform/engine";

/** "25:42": the time ridden, which stands still while paused or on hold. */
export function rideTime(state: EngineState): string {
  return formatDuration(Math.floor(state.workoutMs / 1000));
}

export function modeName(state: EngineState): string {
  return state.mode === "plan" ? "Planned workout" : "Free ride";
}

export const TRAINER_NOT_CONNECTED = "The trainer is not connected yet.";

/** What Resume says when it did nothing, on a ride on hold and on the Paused sheet. */
export const RESUME_TEXTS = {
  failed: "The ride could not resume. Try again.",
  refused: ({ state }: CommandAnswer) =>
    state.trainer !== "ready"
      ? TRAINER_NOT_CONNECTED
      : // The first Resume already waits for the trainer's control: it says how that ends.
        state.resuming
        ? null
        : "The ride did not resume. Make sure WattFrame is on the screen and try again.",
};

/** A Resume of a ride held for control was refused control once more. */
export const REFUSED_AGAIN = "The trainer refused control again.";
