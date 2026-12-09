import { useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { formatDuration } from "../../domain/workout";
import { engine, type EngineState } from "../../platform/engine";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Sheet } from "../../ui/Sheet";
import { PauseIcon, PlayIcon, StopIcon } from "./rideIcons";
import { useRideCommand } from "./useRideCommand";
import styles from "./RideSheets.module.css";

/** "25:42": the time ridden, which stands still while paused or on hold. */
export function rideTime(state: EngineState): string {
  return formatDuration(Math.floor(state.workoutMs / 1000));
}

export function modeName(state: EngineState): string {
  return state.mode === "plan" ? "Planned workout" : "Free ride";
}

const END_FAILED = "The ride could not be ended. Try again.";

/**
 * "Pause or end?", opened by the ride's Pause button (there is no End button on the ride
 * screens). Pause releases the resistance and stops the clock; the Paused sheet follows,
 * because the view shows it whenever the ride is paused. "Keep riding", system back, a tap
 * outside and a swipe down close it and change nothing.
 */
export function PauseOrEndSheet({ state, onClose }: { state: EngineState; onClose: () => void }) {
  const { run, busy, problem } = useRideCommand(state.rideId);

  // Once paused, the ride view takes this sheet away and shows the Paused sheet: it follows
  // the state, so a Pause refused because the ride went on hold meanwhile closes it too.
  const pause = () =>
    run(() => engine.pause(), { failed: "The ride could not be paused. Try again." });

  return (
    <Sheet
      title="Pause or end?"
      subtitle={`${modeName(state)} · ${rideTime(state)}`}
      onClose={onClose}
      busy={busy}
    >
      <p className={styles.text}>
        Pausing releases the resistance and stops the clock. Ending saves the ride.
      </p>
      {problem ? (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      ) : null}
      <button
        type="button"
        className={`${styles.button} ${styles.primary} ${styles.big}`}
        disabled={busy}
        onClick={() => void pause()}
      >
        <PauseIcon />
        Pause
      </button>
      <button
        type="button"
        className={styles.button}
        disabled={busy}
        onClick={() => void run(() => engine.end(), { failed: END_FAILED })}
      >
        <StopIcon />
        End and save
      </button>
      <button
        type="button"
        className={`${styles.button} ${styles.quiet}`}
        disabled={busy}
        onClick={onClose}
      >
        <PlayIcon />
        Keep riding
      </button>
    </Sheet>
  );
}

/**
 * The Paused sheet: shown whenever the ride is paused by the rider, also when the app opens
 * on a paused ride. It has no safe way out, so nothing dismisses it: no handle, and system
 * back, a tap outside and a swipe do nothing. Resume, End and save and Discard ride are the
 * only ways on. Discard ride asks first.
 */
export function PausedSheet({ state }: { state: EngineState }) {
  const { refresh } = useEngine();
  const { run, busy, problem } = useRideCommand(state.rideId);
  const [discarding, setDiscarding] = useState(false);
  const left =
    state.totalMs === null
      ? ""
      : ` · ${formatDuration(Math.max(0, Math.ceil((state.totalMs - state.workoutMs) / 1000)))} left`;

  return (
    <>
      <Sheet title="Paused" subtitle={`${rideTime(state)} done${left}`} locked>
        <p className={styles.text}>
          Resistance is released and the clock is stopped. Start pedalling, then resume.
        </p>
        {problem ? (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        ) : null}
        <button
          type="button"
          className={`${styles.button} ${styles.primary} ${styles.tall}`}
          disabled={busy}
          onClick={() =>
            void run(() => engine.resume(), {
              failed: "The ride could not resume. Try again.",
              refused: () =>
                "The ride did not resume. Make sure WattFrame is on the screen and try again.",
            })
          }
        >
          <PlayIcon />
          Resume
        </button>
        <div className={styles.pair}>
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            onClick={() => void run(() => engine.end(), { failed: END_FAILED })}
          >
            End and save
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.danger}`}
            disabled={busy}
            aria-haspopup="dialog"
            onClick={() => setDiscarding(true)}
          >
            Discard ride
          </button>
        </div>
      </Sheet>
      {discarding ? (
        <ConfirmSheet
          title="Discard this ride?"
          text={`${rideTime(state)} of riding will not be saved. This can’t be undone.`}
          cancelLabel="Keep ride"
          confirmLabel="Discard"
          failure="The ride could not be discarded."
          onConfirm={async () => {
            // A ride that ended meanwhile is not an error: the state that follows shows it.
            await engine.discard();
            refresh();
          }}
          onClose={() => setDiscarding(false)}
        />
      ) : null}
    </>
  );
}
