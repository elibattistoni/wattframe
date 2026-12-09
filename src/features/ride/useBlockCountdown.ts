import { useEffect, useRef, useState } from "react";
import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";
import { playBlockChangeSound } from "../../platform/alertSound";
import {
  BEAT_MS,
  beatAt,
  changeKey,
  nextBeatInMs,
  SOUND_LATE_MS,
  upcomingChange,
  type BeatCount,
  type UpcomingChange,
} from "./blockAlerts";
import type { PlanRow } from "./planProgress";

/** How long after its second a pulse is taken away, if no other replaced it. */
const END_GRACE_MS = 100;

/** A pulse of the screen edge that is showing. */
export interface Beat {
  /** The change it counts to (`changeKey`). */
  key: string;
  /** 5 to 1 before the change, 0 at the change. */
  count: BeatCount;
  /** The block that is coming: its colour. */
  zone: ZoneId;
  /** How long ago it started when it was shown: a pulse shown late starts partway through. */
  sinceMs: number;
}

/**
 * The countdown to the next block change: the pulse of the screen edge showing now, or null,
 * and the alert sound, played once per change as the 5 s mark passes.
 *
 * The engine says how long the step has left at every update (at least once a second, and
 * at the step's end). Each update sets the clock again; local timers fire the beats between
 * updates. A pause, a hold, free mode or the switch off stops the countdown at once. The
 * sound is played only on time: a ride resumed with 4 s left, or a view opened during the
 * countdown, gets the pulses still to come but no sound.
 *
 * The timing lives in the web view: in R0.2 the ride goes on hold when the app leaves the
 * front, so nothing has to fire while the web view is away. See docs/architecture.md, "Block
 * change alerts".
 */
export function useBlockCountdown(
  state: EngineState,
  rows: readonly PlanRow[],
  enabled: boolean,
): Beat | null {
  const [beat, setBeat] = useState<Beat | null>(null);
  // The change the sound was played for: once per change, whatever the updates do.
  const soundFor = useRef<string | null>(null);
  // The change the countdown ran to last: when the next step's first state comes before the
  // timer of the change fired, the change's own pulse is shown from it.
  const countingTo = useRef<UpcomingChange | null>(null);
  // The timer that ends the pulse showing. Kept apart from the countdown's timers: the next
  // step's first state must not cut short the pulse of the change.
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The pulse showing, as the timers last set it.
  const shownRef = useRef<Beat | null>(null);
  // When the engine's state arrived: the countdown counts from then. A render of the same
  // state again (another value changed) must not move it.
  const arrived = useRef<{ state: EngineState; at: number } | null>(null);
  useEffect(() => {
    if (arrived.current?.state !== state) arrived.current = { state, at: performance.now() };
  }, [state]);

  const counting = enabled && state.mode === "plan" && state.state === "running";

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (run: () => void, ms: number) => timers.push(setTimeout(run, Math.max(0, ms)));

    const set = (next: Beat | null) => {
      shownRef.current = next;
      setBeat(next);
    };
    // Shows a pulse, unless it is the one showing. It is taken away a little after its second:
    // the next pulse replaces it first, so a lit edge ("Remove animations") never blinks.
    const show = (next: Beat) => {
      const shown = shownRef.current;
      if (shown !== null && shown.key === next.key && shown.count === next.count) return;
      set(next);
      if (endTimer.current !== null) clearTimeout(endTimer.current);
      endTimer.current = setTimeout(
        () => {
          endTimer.current = null;
          if (shownRef.current === next) set(null);
        },
        Math.max(0, BEAT_MS + END_GRACE_MS - next.sinceMs),
      );
    };
    const hide = () => {
      if (endTimer.current !== null) clearTimeout(endTimer.current);
      endTimer.current = null;
      if (shownRef.current !== null) set(null);
    };

    if (!counting) {
      countingTo.current = null;
      later(hide, 0);
      return () => timers.forEach(clearTimeout);
    }

    // The first state of a step whose change this view was counting to: the change's pulse,
    // if its timer did not show it already (`show` keeps the one that is showing).
    const before = countingTo.current;
    if (
      before !== null &&
      before.key === changeKey(state.rideId, state.stepIndex - 1) &&
      state.stepElapsedMs < BEAT_MS
    ) {
      const sinceMs = state.stepElapsedMs;
      later(() => show({ key: before.key, count: 0, zone: before.nextZone, sinceMs }), 0);
    }

    const change = upcomingChange(state, rows);
    countingTo.current = change;
    if (change === null) return () => timers.forEach(clearTimeout);

    const anchor = arrived.current?.state === state ? arrived.current.at : performance.now();
    const tick = () => {
      const remaining = change.changeInMs - (performance.now() - anchor);
      if (remaining <= 0) {
        show({ key: change.key, count: 0, zone: change.nextZone, sinceMs: -remaining });
        return;
      }
      const now = beatAt(remaining);
      if (now !== null) {
        show({ key: change.key, count: now.count, zone: change.nextZone, sinceMs: now.sinceMs });
        if (now.count === 5 && now.sinceMs <= SOUND_LATE_MS && soundFor.current !== change.key) {
          soundFor.current = change.key;
          playBlockChangeSound();
        }
      }
      later(tick, nextBeatInMs(remaining));
    };
    later(tick, 0);
    return () => timers.forEach(clearTimeout);
  }, [state, rows, counting]);

  // The pulse ends with its timer; it never outlives the view.
  useEffect(
    () => () => {
      if (endTimer.current !== null) clearTimeout(endTimer.current);
    },
    [],
  );

  return counting ? beat : null;
}
