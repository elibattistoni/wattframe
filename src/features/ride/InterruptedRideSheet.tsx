import { useEffect, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { formatRideDay, formatTimeOfDay } from "../../domain/dates";
import { engine, type RecordedRide } from "../../platform/engine";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Sheet } from "../../ui/Sheet";
import { interruptedSummary, recordedPart } from "./interruptedRide";
import styles from "./InterruptedRideSheet.module.css";

interface InterruptedRidesProps {
  /** "Save what was recorded" worked: the shell opens that ride's Completed view. */
  onSaved: (id: string) => void;
}

/**
 * The Interrupted ride sheet (Android v1 board 22): at launch, for each ride the app's stop
 * cut short, newest first, "Save what was recorded" or "Discard ride". The engine is asked
 * once, the first time it says there is no ride, so a ride still running in the engine (the
 * web view was made again) is never offered. Continuing the ride is not offered.
 *
 * Closing the sheet (system back, a tap outside, a swipe) decides nothing: the rides stay as
 * they are, and the sheet comes back at the next launch. A ride that cannot be read, or is
 * gone meanwhile, is passed over.
 */
export function InterruptedRides({ onSaved }: InterruptedRidesProps) {
  const { state } = useEngine();
  const noRide = state !== null && state.state === "none";

  // The ids still to offer, newest first; null until the engine has listed them.
  const [queue, setQueue] = useState<string[] | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!noRide || asked.current) return;
    asked.current = true;
    engine.listInterrupted().then(
      ({ rides }) => setQueue(rides.map((ride) => ride.id)),
      // The engine could not list them: nothing is offered, and nothing is lost.
      () => setQueue([]),
    );
  }, [noRide]);

  // The first of them, read whole for its name and how much was recorded.
  const first = queue?.[0] ?? null;
  const [ride, setRide] = useState<RecordedRide | null>(null);
  useEffect(() => {
    if (first === null) return;
    let current = true;
    const passOver = () => {
      if (current) setQueue((ids) => ids?.filter((id) => id !== first) ?? ids);
    };
    engine.readRide({ id: first }).then(({ ride: read }) => {
      // Gone, or saved meanwhile: there is nothing to decide.
      if (read === null || read.end !== null) passOver();
      else if (current) setRide(read);
    }, passOver);
    return () => {
      current = false;
    };
  }, [first]);

  const shown = noRide && ride !== null && ride.id === first ? ride : null;
  if (shown === null) return null;
  return (
    <InterruptedRideSheet
      // Another ride is another sheet: its message and its question do not carry over.
      key={shown.id}
      ride={shown}
      onDone={() => setQueue((ids) => ids?.filter((id) => id !== shown.id) ?? ids)}
      onSaved={onSaved}
      onClose={() => setQueue([])}
    />
  );
}

interface InterruptedRideSheetProps {
  ride: RecordedRide;
  /** The ride was saved or discarded (or was gone): the next one, if any, is offered. */
  onDone: () => void;
  onSaved: (id: string) => void;
  /** The rider closed the sheet without deciding: nothing more is offered until next launch. */
  onClose: () => void;
}

const SAVE_FAILED = "The ride could not be saved. Try again.";

export function InterruptedRideSheet({
  ride,
  onDone,
  onSaved,
  onClose,
}: InterruptedRideSheetProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const summary = interruptedSummary(ride);
  const when = `${formatRideDay(summary.startedWallMs)}, ${formatTimeOfDay(summary.startedWallMs)}`;

  async function save() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { done } = await engine.finishInterrupted({ id: ride.id });
      onDone();
      // Not done: the ride is gone, or was discarded elsewhere. There is nothing to open.
      if (done) onSaved(ride.id);
    } catch {
      setProblem(SAVE_FAILED);
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet
        title="Your last ride was interrupted"
        subtitle={`${summary.name} · ${when}`}
        onClose={onClose}
        busy={busy}
      >
        <p className={styles.text}>
          {summary.recordedSeconds === 0 ? (
            "WattFrame was closed before any riding was recorded."
          ) : (
            <>
              WattFrame was closed during the ride. <strong>{recordedPart(summary)}</strong> were
              recorded and are safe.
            </>
          )}
        </p>
        {problem ? (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        ) : null}
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy}
          onClick={() => void save()}
        >
          Save what was recorded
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
        <p className={styles.hint}>
          A saved ride goes to Completed. Discard asks you to confirm first.
        </p>
      </Sheet>
      {discarding ? (
        <ConfirmSheet
          title="Discard this ride?"
          text={`${
            summary.recordedSeconds === 0 ? "The ride" : `${recordedPart(summary)} of riding`
          } will not be saved. This can’t be undone.`}
          cancelLabel="Keep ride"
          confirmLabel="Discard"
          failure="The ride could not be discarded."
          onConfirm={async () => {
            const { done } = await engine.discardInterrupted({ id: ride.id });
            if (!done) {
              // Refused: the ride may have been saved since the sheet read it. Then there is
              // nothing left to decide; otherwise the rider can try again. (A ride that is
              // gone is not refused, so a ride that cannot be read now is tried again too.)
              const { ride: now } = await engine.readRide({ id: ride.id });
              if (now === null || now.end === null) {
                throw new Error("the ride could not be discarded");
              }
            }
            onDone();
          }}
          onClose={() => setDiscarding(false)}
        />
      ) : null}
    </>
  );
}
