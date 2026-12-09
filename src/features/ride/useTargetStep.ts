import { useEffect, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { maxWatts, zoneOfWatts } from "../../domain/workout";
import { engine, type EngineState } from "../../platform/engine";

/** One tap of − or +. */
export const TARGET_STEP_W = 5;

/**
 * The "Ride in" stepper of a free ride: − and + change the target by 5 W, from 0 W to the
 * Builder's highest target (150 % of the FTP). The zone follows the watts, without asking.
 *
 * The stepper shows the target asked for at once. Taps that come while a change is on its
 * way add up: the next change starts from the target asked for, not from the one the
 * engine last showed, so two quick taps on + give +10 W. Only the last target asked for is
 * sent once the change on its way has answered.
 *
 * Every accepted change is a new step of the ride. Once the engine shows that step, or a
 * newer one (another change, from elsewhere), the stepper follows the engine again. Nothing
 * asked for outlives the ride it was asked on: a ride that stops running, or a view that
 * goes, drops it, and each change is sent only while the same ride is still running.
 */
export function useTargetStep(state: EngineState, ftp: number) {
  const { refresh } = useEngine();
  // The view is made again for each ride (its key is the ride's id): this one never changes.
  const rideId = state.rideId;
  /** The target asked for that the engine does not show yet; null when there is none. */
  const [asked, setAsked] = useState<number | null>(null);
  const askedRef = useRef<number | null>(null);
  const sentRef = useRef<number | null>(null);
  /** The step the last accepted change made. */
  const acceptedStep = useRef<number | null>(null);
  const sending = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The state as last drawn, for a send already on its way (its closure has an old one).
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });
  const present = useRef(true);
  useEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);

  function drop() {
    askedRef.current = null;
    sentRef.current = null;
    acceptedStep.current = null;
    setAsked(null);
  }

  /** The engine shows the change asked for, or something newer, or the ride stopped. */
  function settled(now: EngineState): boolean {
    if (now.state !== "running") return true;
    return acceptedStep.current !== null && now.stepIndex >= acceptedStep.current;
  }

  useEffect(() => {
    if (!sending.current && askedRef.current !== null && settled(state)) drop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stepIndex, state.state]);

  const canStep = state.state === "running" && state.targetW !== null;
  const shown = asked ?? state.targetW;
  const top = maxWatts(ftp);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setProblem(null);
    try {
      while (askedRef.current !== null && askedRef.current !== sentRef.current) {
        const now = latest.current;
        if (!present.current || now.rideId !== rideId || now.state !== "running") {
          drop();
          break;
        }
        const watts = askedRef.current;
        sentRef.current = watts;
        const answer = await engine.changeTarget({
          watts,
          label: `Z${zoneOfWatts(watts, ftp).id}`,
        });
        // Refused: the ride is no longer running (paused, on hold or ended). The state that
        // follows shows it; what was asked for is dropped.
        if (!answer.done || answer.state.rideId !== rideId) {
          drop();
          break;
        }
        acceptedStep.current = answer.state.stepIndex;
      }
    } catch {
      drop();
      setProblem("The target could not be changed. Try again.");
    } finally {
      sending.current = false;
      if (
        askedRef.current !== null &&
        askedRef.current === sentRef.current &&
        settled(latest.current)
      ) {
        drop();
      }
      refresh();
    }
  }

  function step(delta: number) {
    if (!canStep) return;
    const from = askedRef.current ?? state.targetW;
    if (from === null) return;
    const watts = Math.min(top, Math.max(0, from + delta));
    if (watts === from) return;
    askedRef.current = watts;
    setAsked(watts);
    void send();
  }

  return {
    /** The target the stepper shows: the one asked for, or the engine's. */
    watts: shown,
    canLower: canStep && shown !== null && shown > 0,
    canRaise: canStep && shown !== null && shown < top,
    lower: () => step(-TARGET_STEP_W),
    raise: () => step(TARGET_STEP_W),
    problem,
  };
}
