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
 */
export function useTargetStep(state: EngineState, ftp: number) {
  const { refresh } = useEngine();
  /** The target asked for that the engine does not show yet; null when there is none. */
  const [asked, setAsked] = useState<number | null>(null);
  const askedRef = useRef<number | null>(null);
  const sentRef = useRef<number | null>(null);
  const sending = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The engine's target as last drawn, for the end of a send (the closure has an old one).
  const shownTarget = useRef(state.targetW);
  useEffect(() => {
    shownTarget.current = state.targetW;
  });

  function ask(watts: number | null) {
    askedRef.current = watts;
    sentRef.current = watts === null ? null : sentRef.current;
    setAsked(watts);
  }

  // The engine shows the target asked for: the stepper follows the engine again.
  useEffect(() => {
    if (!sending.current && askedRef.current !== null && state.targetW === askedRef.current) {
      ask(null);
    }
  }, [state.targetW]);

  const canStep = state.state === "running" && state.targetW !== null;
  const shown = asked ?? state.targetW;
  const top = maxWatts(ftp);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setProblem(null);
    try {
      while (askedRef.current !== null && askedRef.current !== sentRef.current) {
        const watts = askedRef.current;
        sentRef.current = watts;
        const { done } = await engine.changeTarget({
          watts,
          label: `Z${zoneOfWatts(watts, ftp).id}`,
        });
        // Refused: the ride is no longer running (paused, on hold or ended). The state that
        // follows shows it; what was asked for is dropped.
        if (!done) {
          ask(null);
          break;
        }
      }
    } catch {
      ask(null);
      setProblem("The target could not be changed. Try again.");
    } finally {
      sending.current = false;
      if (askedRef.current !== null && askedRef.current === shownTarget.current) ask(null);
      refresh();
    }
  }

  function step(delta: number) {
    if (!canStep) return;
    const from = askedRef.current ?? state.targetW;
    if (from === null) return;
    const watts = Math.min(top, Math.max(0, from + delta));
    if (watts === from) return;
    ask(watts);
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
