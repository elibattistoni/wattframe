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

/** How long after its second the change's pulse is taken away. */
const END_GRACE_MS = 100;

/**
 * How long after its second a pulse before the change is kept, if no other replaced it. The
 * next pulse replaces it first; the time to spare covers an update that moved the clock
 * (see `show`), so the edge lit with "Remove animations" never goes dark between two.
 */
const KEEP_UNTIL_NEXT_MS = BEAT_MS;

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
 * sound is played only on time, at most 300 ms after the 5 s mark: a ride resumed with 4 s
 * left, or a view opened later than that in the countdown, gets the pulses still to come but
 * no sound.
 *
 * Within one countdown the pulses only move forward. An update reaches the view a little
 * after the engine measured it, so one that comes just after a beat began can put the clock
 * back a few milliseconds, into the beat before: that beat is not shown again, and the one
 * showing is not cut short.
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
  // The last pulse shown of a countdown: a later one may follow it, never an earlier one.
  const lastShown = useRef<{ key: string; count: BeatCount } | null>(null);
  // The change's pulse, when the next step's first state brought it, until it is shown: an
  // update that comes before its timer fires must not lose it.
  // Once a later step starts, it is dropped.
  const pendingChange = useRef<{ beat: Beat; at: number } | null>(null);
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
    // Shows a pulse, unless it or a later one of the same countdown was shown already. It is
    // taken away after its second and some time to spare: the next pulse replaces it first,
    // so a lit edge ("Remove animations") never blinks. An update that moved the clock keeps
    // the pulse showing but not its time: the next pulse may then come a little later.
    const show = (next: Beat) => {
      if (pendingChange.current?.beat.key === next.key && next.count === 0) {
        pendingChange.current = null;
      }
      const last = lastShown.current;
      if (last !== null && last.key === next.key && next.count >= last.count) return;
      lastShown.current = { key: next.key, count: next.count };
      set(next);
      if (endTimer.current !== null) clearTimeout(endTimer.current);
      endTimer.current = setTimeout(
        () => {
          endTimer.current = null;
          if (shownRef.current === next) set(null);
        },
        Math.max(
          0,
          BEAT_MS + (next.count === 0 ? END_GRACE_MS : KEEP_UNTIL_NEXT_MS) - next.sinceMs,
        ),
      );
    };
    const hide = () => {
      if (endTimer.current !== null) clearTimeout(endTimer.current);
      endTimer.current = null;
      if (shownRef.current !== null) set(null);
    };

    if (!counting) {
      countingTo.current = null;
      lastShown.current = null;
      pendingChange.current = null;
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
      pendingChange.current = {
        beat: { key: before.key, count: 0, zone: before.nextZone, sinceMs: state.stepElapsedMs },
        at: performance.now(),
      };
    }
    // An update of the step the pending pulse starts says how old that step is at least; a
    // later step means the pulse's time is over.
    const waiting = pendingChange.current;
    if (waiting !== null) {
      const now = performance.now();
      pendingChange.current =
        changeKey(state.rideId, state.stepIndex - 1) === waiting.beat.key
          ? {
              ...waiting,
              beat: {
                ...waiting.beat,
                sinceMs: Math.max(waiting.beat.sinceMs + (now - waiting.at), state.stepElapsedMs),
              },
              at: now,
            }
          : null;
    }
    const pending = pendingChange.current;
    if (pending !== null) {
      later(() => {
        const sinceMs = pending.beat.sinceMs + (performance.now() - pending.at);
        if (sinceMs < BEAT_MS) show({ ...pending.beat, sinceMs });
        else if (pendingChange.current === pending) pendingChange.current = null;
      }, 0);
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
