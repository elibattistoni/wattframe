import { useEffect, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { maxWatts, zoneOfWatts, zoneStartWatts } from "../../domain/workout";
import { zoneOfLabel } from "../../domain/zones";
import { engine, type EngineState, type FreeTarget } from "../../platform/engine";
import { withTexts } from "./noticeTexts";

/** One tap of − or +. */
export const TARGET_STEP_W = 5;

/** What became of a target chosen with `choose`. */
export type ChooseResult =
  /** The engine took it: it is the ride's new step. */
  | "done"
  /** Not sent, or refused: the ride is no longer running, or it is another ride. */
  | "refused"
  /** The call failed: nothing is known to have changed. */
  | "failed";

/** A target chosen whole, made from the engine's target when it is sent. */
export type MakeTarget = (fromW: number) => {
  target: FreeTarget;
  /** Where + and − start from while the step it makes ramps there; null for none. */
  settlesAt: number | null;
};

interface Chosen {
  make: MakeTarget;
  resolve: (result: ChooseResult) => void;
}

/**
 * Every change of target a free ride's rider makes, one at a time: the "Ride in" stepper (−
 * and + change the target by 5 W, from 0 W to the Builder's highest target, 150 % of the
 * FTP; the zone follows the watts, without asking) and a target chosen whole (a zone tile,
 * a warm-up or a cool-down: `choose`).
 *
 * The stepper shows the target asked for at once. Taps that come while a change is on its
 * way add up: the next change starts from the target asked for, not from the one the
 * engine last showed, so two quick taps on + give +10 W. Only the last target asked for is
 * sent once the change on its way has answered.
 *
 * A target chosen whole replaces the taps that wait: they are dropped, and it is sent as
 * soon as the change on its way (if any) has answered, so a tap can never be sent after it
 * and undo it. While the step it makes ramps to its watts (a zone change takes 3 s), − and
 * + start from those watts, not from where the ramp has got to.
 *
 * Every accepted change is a new step of the ride. Once the engine shows that step, or a
 * newer one (another change, from elsewhere), the stepper follows the engine again. Nothing
 * asked for outlives the ride it was asked on: a ride that stops running, or a view that
 * goes, drops it (also a target chosen whole that waits: its sheet has closed), and each
 * change is sent only while the same ride is still running.
 */
export function useTargetStep(state: EngineState, ftp: number) {
  const { refresh } = useEngine();
  // The view is made again for each ride (its key is the ride's id): this one never changes.
  const rideId = state.rideId;
  /** The target asked for that the engine does not show yet; null when there is none. */
  const [asked, setAsked] = useState<number | null>(null);
  const askedRef = useRef<number | null>(null);
  const sentRef = useRef<number | null>(null);
  /** A target chosen whole that waits for the change on its way. */
  const chosenRef = useRef<Chosen | null>(null);
  /** A target chosen whole is on its way: taps wait for its step (and − and + say so). */
  const choosing = useRef(false);
  const [choosingNow, setChoosingNow] = useState(false);
  /** The step the last accepted change made. */
  const acceptedStep = useRef<number | null>(null);
  /** The state the last accepted change answered with: newer than the one drawn, at first. */
  const lastAnswer = useRef<EngineState | null>(null);
  /** The ramp of the last chosen target, and the watts it goes to. */
  const [ramp, setRamp] = useState<{ stepIndex: number; toW: number } | null>(null);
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
      // A view that goes takes a waiting choice with it: nothing is sent after it.
      finishChosen("refused");
    };
  }, []);

  function drop() {
    askedRef.current = null;
    sentRef.current = null;
    acceptedStep.current = null;
    setAsked(null);
  }

  function finishChosen(result: ChooseResult) {
    const chosen = chosenRef.current;
    chosenRef.current = null;
    chosen?.resolve(result);
  }

  /** The engine shows the change asked for, or something newer, or the ride stopped. */
  function settled(now: EngineState): boolean {
    if (now.state !== "running") return true;
    return acceptedStep.current !== null && now.stepIndex >= acceptedStep.current;
  }

  useEffect(() => {
    // A target chosen whole that waits goes with the ride's running too: the sheet it was
    // confirmed on closed with the pause, and a Resume does not bring it back.
    if (state.state !== "running") finishChosen("refused");
    if (askedRef.current === null) return;
    // A ride that stops running drops what was asked for at once, even with a change on its
    // way: a Resume that comes before its answer does not bring the old taps back.
    if (state.state !== "running" || (!sending.current && settled(state))) drop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stepIndex, state.state]);

  // The ramp of a chosen target counts until it has reached its end or a newer step came.
  // Before the engine's state shows its step (the answer came first), it counts already:
  // the target drawn is still the one before the change.
  const rampOver =
    ramp !== null &&
    (state.stepIndex > ramp.stepIndex ||
      (state.stepIndex === ramp.stepIndex && state.stepRemainingMs === null));
  if (rampOver) setRamp(null);
  /** The target + and − start from when nothing is asked for. */
  // A zone change's 3 s ramp (a step labelled Z1 … Z6 that still ramps) goes to that zone's
  // watts: a view that first sees it (made again after a hold, or after a reload) knows
  // where it goes from the engine's state alone.
  const zone = state.stepRemainingMs !== null ? zoneOfLabel(state.stepLabel) : null;
  const zoneRampTo = zone === null ? null : zoneStartWatts(zone, ftp);
  const base = ramp !== null && !rampOver ? ramp.toW : (zoneRampTo ?? state.targetW);

  const canStep = state.state === "running" && state.targetW !== null && !choosingNow;
  const shown = asked ?? base;
  const top = maxWatts(ftp);

  /** Whether the ride as last drawn can still take a change asked on [rideId]. */
  function open(now: EngineState): boolean {
    return present.current && now.rideId === rideId && now.state === "running";
  }

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setProblem(null);
    try {
      for (;;) {
        const now = latest.current;
        const chosen = chosenRef.current;
        if (chosen) {
          // Out of the waiting slot as it is sent: a choice made while it is on its way waits
          // there for its own call, and this answer resolves only this one.
          chosenRef.current = null;
          if (!open(now)) {
            chosen.resolve("refused");
            break;
          }
          // From the target the engine is at: the answer of a change just made may be newer
          // than the state drawn.
          const known =
            lastAnswer.current !== null && lastAnswer.current.stepIndex > now.stepIndex
              ? lastAnswer.current
              : now;
          const fromW = known.targetW;
          if (fromW === null) {
            chosen.resolve("refused");
            break;
          }
          let answer;
          let settlesAt: number | null = null;
          choosing.current = true;
          setChoosingNow(true);
          try {
            // Made inside: a target that cannot be made ends as failed, like a failed call.
            const made = chosen.make(fromW);
            settlesAt = made.settlesAt;
            answer = await engine.changeTarget(withTexts(made.target, ftp));
          } catch {
            chosen.resolve("failed");
            break;
          } finally {
            choosing.current = false;
            setChoosingNow(false);
          }
          // Refused, or the ride stopped or is another one: a choice that waits behind it goes
          // too. Its sheet may have been confirmed after a Resume newer than this answer; the
          // state carries no order to tell, and refusing is the side that changes nothing.
          if (!answer.done || answer.state.rideId !== rideId || answer.state.state !== "running") {
            drop();
            chosen.resolve("refused");
            finishChosen("refused");
            break;
          }
          acceptedStep.current = answer.state.stepIndex;
          lastAnswer.current = answer.state;
          setRamp(
            settlesAt === null ? null : { stepIndex: answer.state.stepIndex, toW: settlesAt },
          );
          chosen.resolve("done");
          continue;
        }
        if (askedRef.current === null || askedRef.current === sentRef.current) break;
        // The view is gone, the ride is another one or not running, or a newer step than
        // the last one accepted came from elsewhere: what is still asked for is old news.
        const overtaken = acceptedStep.current !== null && now.stepIndex > acceptedStep.current;
        if (!open(now) || overtaken) {
          drop();
          break;
        }
        const watts = askedRef.current;
        sentRef.current = watts;
        const answer = await engine.changeTarget(
          withTexts({ watts, label: `Z${zoneOfWatts(watts, ftp).id}` }, ftp),
        );
        // Refused: the ride is no longer running (paused, on hold or ended). The state that
        // follows shows it; what was asked for is dropped.
        // A target chosen whole that waits goes too: the answer may show the stop before the
        // view does, and the ride as last drawn would still let it through.
        if (!answer.done || answer.state.rideId !== rideId) {
          drop();
          finishChosen("refused");
          break;
        }
        // Accepted, but the ride stopped running right after: nothing more is sent.
        if (answer.state.state !== "running") {
          drop();
          finishChosen("refused");
          break;
        }
        acceptedStep.current = answer.state.stepIndex;
        lastAnswer.current = answer.state;
        // A tap's step is steady: + and − start from the engine's target again.
        setRamp(null);
      }
    } catch {
      drop();
      setProblem("The target could not be changed. Try again.");
    } finally {
      sending.current = false;
      // A choice that came while the last answer was being read is sent now.
      if (chosenRef.current !== null) {
        void send();
      } else {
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
  }

  function step(delta: number) {
    if (!canStep || chosenRef.current !== null || choosing.current) return;
    const from = askedRef.current ?? base;
    if (from === null) return;
    const watts = Math.min(top, Math.max(0, from + delta));
    if (watts === from) return;
    // A first tap starts from the engine's target: no accepted step of earlier taps applies.
    if (askedRef.current === null) acceptedStep.current = null;
    askedRef.current = watts;
    setAsked(watts);
    void send();
  }

  /**
   * Sends a target as the ride's next step, after the change on its way, in place of the
   * taps that wait. [make] makes it from the engine's target at the moment it is sent, so a
   * ramp starts where the ride is. A choice made while another one waits replaces it (the
   * one replaced resolves as refused).
   */
  function choose(make: MakeTarget): Promise<ChooseResult> {
    if (!open(latest.current)) return Promise.resolve("refused");
    finishChosen("refused");
    drop();
    setProblem(null);
    return new Promise<ChooseResult>((resolve) => {
      chosenRef.current = { make, resolve };
      void send();
    });
  }

  return {
    /** The target the stepper shows: the one asked for, or the engine's. */
    watts: shown,
    canLower: canStep && shown !== null && shown > 0,
    canRaise: canStep && shown !== null && shown < top,
    lower: () => step(-TARGET_STEP_W),
    raise: () => step(TARGET_STEP_W),
    choose,
    problem,
  };
}
