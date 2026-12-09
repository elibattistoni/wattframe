import { useState } from "react";
import {
  clampDuration,
  clampWatts,
  DURATION_MAX,
  DURATION_MIN,
  DURATION_STEP,
  formatDuration,
  maxWatts,
  parseDuration,
  percentOfFtp,
  POWER_MAX,
  powerOf,
  stepDown,
  stepUp,
  rampName,
  zoneOfWatts,
  wattsOf,
  type RampBlock,
  type RampType,
} from "../../domain/workout";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { CheckIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { RampPreview } from "./RampPreview";
import { StepperField } from "./StepperField";
import styles from "./BlockSheet.module.css";

/** One press of − or + changes a power by this many watts. */
const POWER_STEP = 5;

interface RampSheetProps {
  /** "add" for a new block, "edit" for one that is in the workout. */
  mode: "add" | "edit";
  type: RampType;
  /** Where the block is or goes, in words: "New block · after block 4". */
  place: string;
  ftp: number;
  /** What the sheet starts from: the block's shares of the FTP and its duration. */
  from: number;
  to: number;
  seconds: number;
  /** Saves the block on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (block: RampBlock) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/** Whole watts typed in a field: "154" or "154 W"; null when it is not that. */
function readWatts(text: string, ftp: number): number | null {
  const digits = /^\s*(\d{1,4})\s*w?\s*$/i.exec(text)?.[1];
  return digits === undefined ? null : clampWatts(Number(digits), ftp);
}

/**
 * The details of a warm-up or a cool-down: the power it starts at, the power it ends at
 * and how long it takes to go from one to the other, with a preview of the ramp. The same
 * sheet adds a block and edits one: only the title and the main button differ.
 */
export function RampSheet({
  mode,
  type,
  place,
  ftp,
  from: startFrom,
  to: startTo,
  seconds: startSeconds,
  onSave,
  onClose,
}: RampSheetProps) {
  const fromWattsAtStart = wattsOf(startFrom, ftp);
  const toWattsAtStart = wattsOf(startTo, ftp);
  const [fromWatts, setFromWatts] = useState(fromWattsAtStart);
  const [toWatts, setToWatts] = useState(toWattsAtStart);
  const [seconds, setSeconds] = useState(startSeconds);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const highest = maxWatts(ftp);
  const name = rampName(type);
  const lower = name.toLowerCase();

  /**
   * The share kept for some watts. Whole watts are a rounded share: an end whose watts did
   * not change keeps the share it came with, so an edit of the duration never moves it.
   */
  const shareOf = (watts: number, atStart: number, share: number) =>
    watts === atStart ? share : Math.min(POWER_MAX, powerOf(watts, ftp));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave({
        type,
        from: shareOf(fromWatts, fromWattsAtStart, startFrom),
        to: shareOf(toWatts, toWattsAtStart, startTo),
        seconds,
      });
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  function powerRow(end: "start" | "end") {
    const watts = end === "start" ? fromWatts : toWatts;
    const setWatts = end === "start" ? setFromWatts : setToWatts;
    const zone = zoneOfWatts(watts, ftp);
    const title = end === "start" ? "Start power" : "End power";
    return (
      <div className={styles.row}>
        <div>
          <span className={styles.name}>{title}</span>
          <span className={styles.detail} aria-live="polite">
            {percentOfFtp(watts, ftp)}% FTP · Z{zone.id}
          </span>
        </div>
        <StepperField
          label={`${title} in watts`}
          shown={`${watts} W`}
          typed={String(watts)}
          read={(text) => readWatts(text, ftp)}
          onChange={setWatts}
          down={{
            label: `Decrease ${end} power by ${POWER_STEP} watts`,
            value: watts > 0 ? Math.max(0, watts - POWER_STEP) : null,
          }}
          up={{
            label: `Increase ${end} power by ${POWER_STEP} watts`,
            value: watts < highest ? Math.min(highest, watts + POWER_STEP) : null,
          }}
          inputMode="numeric"
          disabled={saving}
        />
      </div>
    );
  }

  return (
    <Sheet
      title={mode === "add" ? name : `Edit ${lower}`}
      subtitle={place}
      onClose={onClose}
      // While the block is being written the sheet stays as it is.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <RampPreview fromWatts={fromWatts} toWatts={toWatts} seconds={seconds} ftp={ftp} />

        <div>
          {powerRow("start")}
          {powerRow("end")}
          <div className={styles.row}>
            <div>
              <span className={styles.name}>Duration</span>
              <span className={styles.detail}>steps of 30 s</span>
            </div>
            <StepperField
              label="Duration"
              shown={formatDuration(seconds)}
              typed={formatDuration(seconds)}
              read={(text) => {
                const typed = parseDuration(text);
                return typed === null ? null : clampDuration(typed);
              }}
              onChange={setSeconds}
              down={{
                label: `Decrease duration by ${DURATION_STEP} seconds`,
                value: seconds > DURATION_MIN ? stepDown(seconds, DURATION_STEP) : null,
              }}
              up={{
                label: `Increase duration by ${DURATION_STEP} seconds`,
                value: seconds < DURATION_MAX ? stepUp(seconds, DURATION_STEP) : null,
              }}
              inputMode="decimal"
              disabled={saving}
            />
          </div>
        </div>

        {failed ? (
          <p role="alert" className={styles.problem}>
            The block could not be saved. Try again.
          </p>
        ) : null}

        <div className={styles.buttons}>
          <SecondaryButton onClick={onClose} disabled={saving}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={saving}>
            <CheckIcon />
            {mode === "add" ? `Add ${lower}` : "Save changes"}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
