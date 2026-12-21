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
  type IntervalsBlock,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { CheckIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import styles from "./BlockSheet.module.css";
import { IntervalsPreview } from "./IntervalsPreview";
import own from "./IntervalsSheet.module.css";
import { durationSteps } from "./durationSteps";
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

interface StepProps {
  /** "Work", "Recovery", or "Step 3" (`stepTitle`). */
  title: string;
  ftp: number;
  watts: number;
  seconds: number;
  onWatts: (watts: number) => void;
  onSeconds: (seconds: number) => void;
  disabled: boolean;
}

/**
 * A step of the round: its zone, its power and how long it lasts. As in the zone block's
 * sheet, the zone follows the power and a tap on a zone jumps into it.
 */
function StepFields({ title, ftp, watts, seconds, onWatts, onSeconds, disabled }: StepProps) {
  const zoneGroup = useId();
  const zone = zoneOfWatts(watts, ftp);
  const highest = maxWatts(ftp);
  const lower = title.toLowerCase();

  return (
    <fieldset className={own.card}>
      <legend className="visually-hidden">{title}</legend>
      <span className={styles.name} aria-hidden="true">
        {title}
      </span>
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
          {...durationSteps(seconds, `${lower} duration`, {
            step: INTERVAL_STEP,
            min: INTERVAL_MIN,
            max: INTERVAL_MAX,
          })}
          inputMode="decimal"
          disabled={disabled}
        />
      </div>
    </fieldset>
  );
}

/** What a step's card is called. */
const stepTitle = (index: number) => ["Work", "Recovery"][index] ?? `Step ${index + 1}`;

/**
 * The details of an intervals block: a card for each step of the round and how many rounds,
 * with a preview of every round and the total time. The same sheet adds a block and edits
 * one: only the title and the main button differ. It does not add or remove steps yet
 * (WF-68): a new block has two, and a block with more keeps them all.
 *
 * The whole block lasts at most 3 hours (`maxRepeats`): a longer step that would not fit
 * lowers the number of rounds at once, and the Repeats row says why.
 */
export function IntervalsSheet({ mode, place, ftp, block, onSave, onClose }: IntervalsSheetProps) {
  // [start] is the step as it came: its share of the FTP is kept while its watts are.
  const [steps, setSteps] = useState(() =>
    block.steps.map((start) => ({
      start,
      watts: wattsOf(start.power, ftp),
      seconds: start.seconds,
    })),
  );
  const [repeats, setRepeats] = useState(block.repeats);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  // At least one round: a round over 3 hours, which only four steps or more can make, is
  // refused when the block is saved.
  const most = Math.max(REPEATS_MIN, maxRepeats(steps));

  function change(index: number, changed: { watts: number } | { seconds: number }) {
    const next = steps.map((step, place) => (place === index ? { ...step, ...changed } : step));
    setSteps(next);
    setRepeats((now) => Math.max(REPEATS_MIN, Math.min(now, maxRepeats(next))));
  }

  /**
   * The block as it is kept. Whole watts are a rounded share: a power whose watts did not
   * change keeps the share it came with, so an edit of a duration never moves it.
   */
  const changedBlock: IntervalsBlock = {
    type: "intervals",
    steps: steps.map(({ start, watts, seconds }) => ({
      power:
        watts === wattsOf(start.power, ftp)
          ? start.power
          : Math.min(POWER_MAX, powerOf(watts, ftp)),
      seconds,
    })),
    repeats,
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(changedBlock);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={mode === "add" ? "Intervals" : "Edit intervals"}
      subtitle={`${place} · ${formatDuration(blockSeconds(changedBlock))} total`}
      onClose={onClose}
      // While the block is being written the sheet stays as it is.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        {steps.map((step, index) => (
          <StepFields
            // The steps keep their places while the sheet is open.
            key={index}
            title={stepTitle(index)}
            ftp={ftp}
            watts={step.watts}
            seconds={step.seconds}
            onWatts={(watts) => change(index, { watts })}
            onSeconds={(seconds) => change(index, { seconds })}
            disabled={saving}
          />
        ))}

        <div className={styles.row}>
          <div>
            <span className={styles.name}>Repeats</span>
            <span className={styles.detail} aria-live="polite">
              {most < REPEATS_MAX
                ? `at most ${most} in 3 hours`
                : steps.length === 2
                  ? "work + recovery, × times"
                  : "the round, × times"}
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

        <IntervalsPreview steps={steps} repeats={repeats} ftp={ftp} />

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
