import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { formatDuration } from "../../domain/workout";
import { engine, type CommandAnswer, type EngineState } from "../../platform/engine";
import { DangerButton, PrimaryButton } from "../../ui/Button";
import styles from "./RidingNow.module.css";

/** What the ride is doing, in words. Paused (the rider's choice) and on hold read differently. */
function describe(state: EngineState): string {
  if (state.state === "paused") return "Paused";
  if (state.state !== "hold") return "Riding";
  switch (state.holdReason) {
    case "trainer_disconnected":
      return "On hold · The trainer disconnected";
    case "trainer_silent":
      return "On hold · The trainer stopped sending data";
    default:
      return "On hold · WattFrame was interrupted";
  }
}

/**
 * TEMPORARY (R0.2 slice 4), until the Ride view of slice 5: the live power and the ride's
 * state, Resume when the ride is paused or on hold, and one button that ends the ride and
 * keeps nothing of it. Not on the design; the texts are not either.
 */
export function RidingNow({ state }: { state: EngineState }) {
  const { refresh } = useEngine();
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  async function command(run: () => Promise<CommandAnswer>, failed: string, refused?: string) {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    try {
      const { done, state: after } = await run();
      // Refused, and the same ride is still there, not running: the rider is told. A ride
      // that ended meanwhile goes with the read below.
      if (!done && refused && after.rideId === state.rideId && after.state !== "running") {
        setProblem(refused);
      }
      refresh();
    } catch {
      setProblem(failed);
    } finally {
      busy.current = false;
    }
  }

  const stopped = state.state === "paused" || state.state === "hold";

  return (
    <section className={styles.riding}>
      <h2 className={styles.title} tabIndex={-1}>
        {state.mode === "plan" ? "Planned workout" : "Free ride"}
      </h2>
      <p className={styles.status}>{describe(state)}</p>

      <dl className={styles.power}>
        <dt className="visually-hidden">Power</dt>
        <dd>
          <span className={styles.value}>{state.powerW ?? "—"}</span>
          <span className={styles.unit}> W</span>
        </dd>
      </dl>
      <dl className={styles.facts}>
        <div>
          <dt>Target</dt>
          <dd>{state.targetW === null ? "—" : `${state.targetW} W`}</dd>
        </div>
        <div>
          <dt>Ride time</dt>
          <dd>{formatDuration(Math.floor(state.workoutMs / 1000))}</dd>
        </div>
      </dl>

      <p className={styles.note}>Pause, zones and saving come in the next version.</p>

      <div className={styles.buttons}>
        {problem ? (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        ) : null}
        {stopped ? (
          <PrimaryButton
            onClick={() =>
              void command(
                () => engine.resume(),
                "The ride could not resume. Try again.",
                "The ride did not resume. Make sure WattFrame is on the screen and try again.",
              )
            }
          >
            Resume
          </PrimaryButton>
        ) : null}
        <DangerButton
          onClick={() =>
            void command(() => engine.discard(), "The ride could not be discarded. Try again.")
          }
        >
          Discard ride
        </DangerButton>
      </div>
    </section>
  );
}
