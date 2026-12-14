import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { engine, type CommandAnswer, type DeviceKind } from "../../platform/engine";

/**
 * The rider's Connect, Disconnect and Forget, one at a time: a tap while one is on its way does
 * nothing. After each answer the engine's state is read again, so the screen shows the device
 * as the command left it. What went wrong is said until the next command.
 */
export function useDeviceCommand() {
  const { state, refresh } = useEngine();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Whether a ride exists or a start waits: the trainer cannot change then. */
  const riding = state !== null && (state.rideId !== null || state.starting);

  async function run(
    command: () => Promise<CommandAnswer>,
    refused: string,
    failed: string,
  ): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await command();
      if (!answer.done) setProblem(refused);
      return answer.done;
    } catch {
      setProblem(failed);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
      refresh();
    }
  }

  return {
    busy,
    problem,
    /** Connects the device found by the search ([id]), or the remembered one without [id]. */
    connect: (kind: DeviceKind, found?: { id: string; name: string | null }) =>
      run(
        () => engine.connectDevice(found ? { kind, id: found.id, name: found.name } : { kind }),
        kind === "trainer" && riding
          ? "The trainer can change once the ride is over."
          : "Couldn’t connect it.",
        "Couldn’t connect it. Try again.",
      ),
    disconnect: (kind: DeviceKind) =>
      run(
        () => engine.disconnectDevice({ kind }),
        "Couldn’t disconnect it.",
        "Couldn’t disconnect it. Try again.",
      ),
    forget: (kind: DeviceKind) =>
      run(
        () => engine.forgetDevice({ kind }),
        kind === "trainer" && riding
          ? "The trainer can be forgotten once the ride is over."
          : "Couldn’t forget it.",
        "Couldn’t forget it. Try again.",
      ),
  };
}
