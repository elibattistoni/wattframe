import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";
import type { PlanRow } from "./planProgress";

/**
 * Block change alerts (board 19 of "Android v1", "Block change countdown"): in plan mode,
 * with the app on screen, 5 s before a block change the alert sound plays and the edge of
 * the screen pulses once a second at 5, 4, 3, 2 and 1 s, then once more, for a full second,
 * at the change. Every pulse is in the colour of the block that is coming.
 *
 * The rules here are pure: what the countdown of a moment is, from the engine's state. The
 * timing (`useBlockCountdown`) and the drawing (`BlockChangeEdge`) follow them.
 */

/** How long before a change the countdown starts: the sound and the first pulse. */
export const ALERT_LEAD_MS = 5000;

/** One pulse a second. */
export const BEAT_MS = 1000;

/**
 * How late a beat may still start its sound: a timer that fires a little late, or a state
 * that crossed the 5 s mark a moment ago. Later than this (a ride resumed with 4 s left, a
 * view that opened mid-countdown) the sound is not played: it would no longer mark 5 s.
 */
export const SOUND_LATE_MS = 300;

/** A countdown to the end of a step, from one engine state. */
export interface UpcomingChange {
  /** The ride and the step that ends: the change is named by them. */
  key: string;
  /** The block that is coming: the colour of every pulse. */
  nextZone: ZoneId;
  /** How long until the change, at the moment of the state. */
  changeInMs: number;
}

/**
 * The change the countdown runs to, or null when there is none to count to: not in plan
 * mode, not while paused or on hold, during the last step (the workout ends; no block
 * follows), or before the steps are known.
 */
export function upcomingChange(
  state: Pick<EngineState, "rideId" | "mode" | "state" | "stepIndex" | "stepRemainingMs">,
  rows: readonly PlanRow[],
): UpcomingChange | null {
  if (state.mode !== "plan" || state.state !== "running") return null;
  if (state.stepRemainingMs === null) return null;
  const next = rows.find((row) => row.index === state.stepIndex + 1);
  if (!next) return null;
  return {
    key: changeKey(state.rideId, state.stepIndex),
    nextZone: next.zones.start,
    changeInMs: Math.max(0, state.stepRemainingMs),
  };
}

/** The name of the change at the end of step [stepIndex] of a ride. */
export function changeKey(rideId: string | null, stepIndex: number): string {
  return `${rideId ?? ""}:${stepIndex}`;
}

/**
 * A beat of the countdown: 5 to 1 for the pulses before the change, 0 for the longer pulse
 * at the change.
 */
export type BeatCount = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * The pulse [remainingMs] before a change is in, and how long ago it started; null before
 * the countdown (more than 5 s left) and at the change itself (0 left), which the next step
 * shows.
 */
export function beatAt(remainingMs: number): { count: BeatCount; sinceMs: number } | null {
  if (remainingMs <= 0 || remainingMs > ALERT_LEAD_MS) return null;
  const count = Math.ceil(remainingMs / BEAT_MS) as BeatCount;
  return { count, sinceMs: count * BEAT_MS - remainingMs };
}

/**
 * How long until the next beat starts, [remainingMs] before a change: the first pulse, the
 * next one, or the change itself.
 */
export function nextBeatInMs(remainingMs: number): number {
  if (remainingMs <= 0) return 0;
  if (remainingMs > ALERT_LEAD_MS) return remainingMs - ALERT_LEAD_MS;
  return remainingMs - (Math.ceil(remainingMs / BEAT_MS) - 1) * BEAT_MS;
}
