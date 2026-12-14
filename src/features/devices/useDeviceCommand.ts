import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import {
  engine,
  type CommandAnswer,
  type DeviceKind,
  type EngineState,
} from "../../platform/engine";

export type DeviceCommand = ReturnType<typeof useDeviceCommand>;

/** Whether a ride exists or a start waits: the trainer cannot change then. */
const riding = (state: EngineState) => state.rideId !== null || state.starting;

/**
 * The rider's Connect, Disconnect and Forget, one at a time: a tap while one is on its way does
 * nothing. After each answer the engine's state is read again, so the screen shows the device
 * as the command left it. What went wrong is said until the next command.
 *
 * Profile's Devices makes one and hands it to the sheets it opens, so a command started in one
 * place blocks the others too, also after a sheet was closed and opened again.
 */
export function useDeviceCommand() {
  const { refresh } = useEngine();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(
    command: () => Promise<CommandAnswer>,
    /** What a refusal says, from the state the engine answered with. */
    refused: (state: EngineState) => string,
    failed: string,
  ): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await command();
      if (!answer.done) setProblem(refused(answer.state));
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
    /** Forgets what went wrong: a sheet that opens shows nothing from a command elsewhere. */
    clearProblem: () => setProblem(null),
    /** Connects the device found by the search ([id]), or the remembered one without [id]. */
    connect: (kind: DeviceKind, found?: { id: string; name: string | null }) =>
      run(
        () => engine.connectDevice(found ? { kind, id: found.id, name: found.name } : { kind }),
        (state) =>
          kind === "trainer" && riding(state)
            ? "The trainer can change once the ride is over."
            : "Couldn’t connect it.",
        "Couldn’t connect it. Try again.",
      ),
    disconnect: (kind: DeviceKind) =>
      run(
        () => engine.disconnectDevice({ kind }),
        () => "Couldn’t disconnect it.",
        "Couldn’t disconnect it. Try again.",
      ),
    forget: (kind: DeviceKind) =>
      run(
        () => engine.forgetDevice({ kind }),
        (state) =>
          kind === "trainer" && riding(state)
            ? "The trainer can be forgotten once the ride is over."
            : "Couldn’t forget it.",
        "Couldn’t forget it. Try again.",
      ),
  };
}
