import { useId, useState } from "react";
import {
  blockSeconds,
  clampIntervalDuration,
  clampWatts,
  formatDuration,
  INTERVAL_MAX,
  INTERVAL_MIN,
  INTERVAL_STEP,
  maxRepeats,
  maxWatts,
  parseDuration,
  percentOfFtp,
  POWER_MAX,
  powerOf,
  REPEATS_MAX,
  REPEATS_MIN,
  wattsOf,
  zoneOfWatts,
  zoneStartWatts,
  type IntervalPart,
  type IntervalsBlock,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { CheckIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import styles from "./BlockSheet.module.css";
import { IntervalsPreview } from "./IntervalsPreview";
import own from "./IntervalsSheet.module.css";
import { StepperField } from "./StepperField";

/** One press of − or + changes a power by this many watts. */
const POWER_STEP = 5;

interface IntervalsSheetProps {
  /** "add" for a new block, "edit" for one that is in the workout. */
  mode: "add" | "edit";
  /** Where the block is or goes, in words: "New block · after block 4". */
  place: string;
  ftp: number;
  /** What the sheet starts from: a new block (`newIntervals`) or the one being edited. */
  block: IntervalsBlock;
  /** Saves the block on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (block: IntervalsBlock) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/** Whole watts typed in a field: "154" or "154 W"; null when it is not that. */
function readWatts(text: string, ftp: number): number | null {
  const digits = /^\s*(\d{1,4})\s*w?\s*$/i.exec(text)?.[1];
  return digits === undefined ? null : clampWatts(Number(digits), ftp);
}

/** A number of rounds typed in the field: "5" or "5 ×" (or "5x"); null when it is not that. */
function readRepeats(text: string, most: number): number | null {
  const digits = /^\s*(\d{1,3})\s*[×x]?\s*$/i.exec(text)?.[1];
  return digits === undefined ? null : Math.min(most, Math.max(REPEATS_MIN, Number(digits)));
}

interface PartProps {
  /** "Work" or "Recovery". */
  title: string;
  ftp: number;
  watts: number;
  seconds: number;
  onWatts: (watts: number) => void;
  onSeconds: (seconds: number) => void;
  disabled: boolean;
}

/**
 * The work or the recovery: its zone, its power and how long it lasts. As in the zone
 * block's sheet, the zone follows the power and a tap on a zone jumps into it.
 */
function PartFields({ title, ftp, watts, seconds, onWatts, onSeconds, disabled }: PartProps) {
  const zoneGroup = useId();
  const zone = zoneOfWatts(watts, ftp);
  const highest = maxWatts(ftp);
  const lower = title.toLowerCase();

  return (
    <fieldset className={own.card}>
      <legend className="visually-hidden">{title}</legend>
      <div className={own.cardHead} aria-hidden="true">
        <span className={styles.name}>{title}</span>
        <span className={styles.detail}>{percentOfFtp(watts, ftp)}% FTP</span>
      </div>
      <div role="radiogroup" aria-label={`${title} zone`} className={styles.zones}>
        {ZONES.map((item) => (
          <label key={item.id} className={styles.zone} data-zone={item.id}>
            <input
              type="radio"
              name={zoneGroup}
              className="visually-hidden"
              aria-label={`Z${item.id} ${item.name}`}
              checked={item.id === zone.id}
              disabled={disabled}
              onChange={() => onWatts(zoneStartWatts(item.id, ftp))}
            />
            <span aria-hidden="true">Z{item.id}</span>
          </label>
        ))}
      </div>
      <div className={styles.row}>
        <div>
          <span className={own.field}>Power</span>
          <span className={styles.detail} aria-live="polite">
            <span className="visually-hidden">{title}: </span>
            {percentOfFtp(watts, ftp)}% FTP ·{" "}
            <span className={styles.zoneNow} data-zone={zone.id}>
              Z{zone.id} {zone.name}
            </span>
          </span>
        </div>
        <StepperField
          label={`${title} power in watts`}
          shown={`${watts} W`}
          typed={String(watts)}
          read={(text) => readWatts(text, ftp)}
          onChange={onWatts}
          down={{
            label: `Decrease ${lower} power by ${POWER_STEP} watts`,
            value: watts > 0 ? Math.max(0, watts - POWER_STEP) : null,
          }}
          up={{
            label: `Increase ${lower} power by ${POWER_STEP} watts`,
            value: watts < highest ? Math.min(highest, watts + POWER_STEP) : null,
          }}
          inputMode="numeric"
          disabled={disabled}
        />
      </div>
      <div className={styles.row}>
        <div>
          <span className={own.field}>Duration</span>
          <span className={styles.detail}>steps of 15 s</span>
        </div>
        <StepperField
          label={`${title} duration`}
          shown={formatDuration(seconds)}
          typed={formatDuration(seconds)}
          read={(text) => {
            const typed = parseDuration(text);
            return typed === null ? null : clampIntervalDuration(typed);
          }}
          onChange={onSeconds}
          down={{
            label: `Decrease ${lower} duration by ${INTERVAL_STEP} seconds`,
            value: seconds > INTERVAL_MIN ? seconds - INTERVAL_STEP : null,
          }}
          up={{
            label: `Increase ${lower} duration by ${INTERVAL_STEP} seconds`,
            value: seconds < INTERVAL_MAX ? seconds + INTERVAL_STEP : null,
          }}
          inputMode="decimal"
          disabled={disabled}
        />
      </div>
    </fieldset>
  );
}

/**
 * The details of an intervals block: the work, the recovery and how many rounds of the
 * two, with a preview of every round and the total time. The same sheet adds a block and
 * edits one: only the title and the main button differ.
 *
 * The whole block lasts at most 3 hours (`maxRepeats`): a longer work or recovery that
 * would not fit lowers the number of rounds at once, and the Repeats row says why.
 */
export function IntervalsSheet({ mode, place, ftp, block, onSave, onClose }: IntervalsSheetProps) {
  const workAtStart = wattsOf(block.work.power, ftp);
  const recoveryAtStart = wattsOf(block.recovery.power, ftp);
  const [workWatts, setWorkWatts] = useState(workAtStart);
  const [workSeconds, setWorkSeconds] = useState(block.work.seconds);
  const [recoveryWatts, setRecoveryWatts] = useState(recoveryAtStart);
  const [recoverySeconds, setRecoverySeconds] = useState(block.recovery.seconds);
  const [repeats, setRepeats] = useState(block.repeats);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const most = maxRepeats(workSeconds, recoverySeconds);
  const total = blockSeconds({
    type: "intervals",
    work: { power: 0, seconds: workSeconds },
    recovery: { power: 0, seconds: recoverySeconds },
    repeats,
  });

  function changeWorkSeconds(seconds: number) {
    setWorkSeconds(seconds);
    setRepeats((now) => Math.min(now, maxRepeats(seconds, recoverySeconds)));
  }

  function changeRecoverySeconds(seconds: number) {
    setRecoverySeconds(seconds);
    setRepeats((now) => Math.min(now, maxRepeats(workSeconds, seconds)));
  }

  /**
   * A part as it is kept. Whole watts are a rounded share: a power whose watts did not
   * change keeps the share it came with, so an edit of a duration never moves it.
   */
  const partOf = (watts: number, atStart: number, start: IntervalPart, seconds: number) => ({
    power: watts === atStart ? start.power : Math.min(POWER_MAX, powerOf(watts, ftp)),
    seconds,
  });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave({
        type: "intervals",
        work: partOf(workWatts, workAtStart, block.work, workSeconds),
        recovery: partOf(recoveryWatts, recoveryAtStart, block.recovery, recoverySeconds),
        repeats,
      });
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={mode === "add" ? "Intervals" : "Edit intervals"}
      subtitle={`${place} · ${formatDuration(total)} total`}
      onClose={onClose}
      // While the block is being written the sheet stays as it is.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <PartFields
          title="Work"
          ftp={ftp}
          watts={workWatts}
          seconds={workSeconds}
          onWatts={setWorkWatts}
          onSeconds={changeWorkSeconds}
          disabled={saving}
        />
        <PartFields
          title="Recovery"
          ftp={ftp}
          watts={recoveryWatts}
          seconds={recoverySeconds}
          onWatts={setRecoveryWatts}
          onSeconds={changeRecoverySeconds}
          disabled={saving}
        />

        <div className={styles.row}>
          <div>
            <span className={styles.name}>Repeats</span>
            <span className={styles.detail} aria-live="polite">
              {most < REPEATS_MAX
                ? `work + recovery · at most ${most} in 3 hours`
                : "work + recovery, × times"}
            </span>
          </div>
          <StepperField
            label="Number of repeats"
            shown={`${repeats} ×`}
            typed={String(repeats)}
            read={(text) => readRepeats(text, most)}
            onChange={setRepeats}
            down={{ label: "Fewer repeats", value: repeats > REPEATS_MIN ? repeats - 1 : null }}
            up={{ label: "More repeats", value: repeats < most ? repeats + 1 : null }}
            inputMode="numeric"
            disabled={saving}
          />
        </div>

        <IntervalsPreview
          workWatts={workWatts}
          workSeconds={workSeconds}
          recoveryWatts={recoveryWatts}
          recoverySeconds={recoverySeconds}
          repeats={repeats}
          ftp={ftp}
        />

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
            {mode === "add" ? "Add intervals" : "Save changes"}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
