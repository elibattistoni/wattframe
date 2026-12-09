import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import type { CommandAnswer } from "../../platform/engine";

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
 * the rider: the state that follows shows what happened.
 */
export function useRideCommand(rideId: string | null) {
  const { refresh } = useEngine();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Resolves with whether the command changed anything. */
  async function run(command: () => Promise<CommandAnswer>, texts: CommandTexts) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await command();
      if (!answer.done && answer.state.rideId === rideId) {
        setProblem(texts.refused?.(answer) ?? null);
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
