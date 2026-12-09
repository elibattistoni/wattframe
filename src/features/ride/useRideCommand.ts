import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import type { CommandAnswer, EngineState } from "../../platform/engine";

interface CommandTexts {
  /** What the rider is told when the call itself fails. */
  failed: string;
  /**
   * What the rider is told when the engine refuses, while the same ride is still there;
   * null when the state the answer brings says enough.
   */
  refused?: (answer: CommandAnswer) => string | null;
}

/**
 * Runs the rider's commands for one ride (Pause, Resume, End and save), one at a time: a
 * second tap while one is on its way does nothing. After every answer the state is read
 * again, so the view shows what the command did without waiting for an update.
 *
 * An answer about another ride, or about none (the ride ended meanwhile), says nothing to
 * the rider: the state that follows shows what happened. A refusal is told only while the
 * ride is as the refusal found it: once it is running, paused or on hold again, for another
 * reason, or the trainer's link has changed, the refusal is old news and goes.
 */
export function useRideCommand(state: EngineState) {
  const { refresh } = useEngine();
  const rideId = state.rideId;
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  /** What went wrong, and the situation it is about (null: until the next command). */
  const [said, setSaid] = useState<{ text: string; about: string | null } | null>(null);
  const setProblem = (text: string | null, about: string | null = null) =>
    setSaid(text === null ? null : { text, about });
  const problem =
    said !== null && (said.about === null || said.about === situation(state)) ? said.text : null;

  /** Resolves with whether the command changed anything. */
  async function run(command: () => Promise<CommandAnswer>, texts: CommandTexts) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await command();
      if (!answer.done && answer.state.rideId === rideId) {
        setProblem(texts.refused?.(answer) ?? null, situation(answer.state));
      }
      return answer.done;
    } catch {
      setProblem(texts.failed);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
      refresh();
    }
  }

  return { run, busy, problem };
}

/** What a refusal depends on: the ride's state, why it is on hold, and the trainer's link. */
function situation(state: EngineState): string {
  return `${state.state} ${state.holdReason ?? ""} ${state.trainer}`;
}
