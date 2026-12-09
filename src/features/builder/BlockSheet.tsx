import { useId, useState } from "react";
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
  zoneOfWatts,
  zoneStartWatts,
  type Block,
} from "../../domain/workout";
import { ZONES, type ZoneId } from "../../domain/zones";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { CheckIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { StepperField } from "./StepperField";
import styles from "./BlockSheet.module.css";

/** One press of − or + changes the power by this many watts. */
const POWER_STEP = 5;

interface BlockSheetProps {
  /** "add" for a new block, "edit" for one that is in the workout. */
  mode: "add" | "edit";
  /** Where the block is or goes, in words: "New block · after block 4". */
  place: string;
  ftp: number;
  /** What the sheet starts from. */
  watts: number;
  seconds: number;
  /**
   * The share of the FTP those watts come from, for a block that is in the workout. It is
   * kept as long as the watts are: an edit of the duration does not touch the power.
   */
  power?: number;
  /** Saves the block on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (block: Block) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/**
 * The details of a block that is steady in a zone: its power and how long it lasts.
 * The zone follows the power; a tap on a zone jumps into it. The same sheet adds a
 * block and edits one: only the title and the main button differ.
 */
export function BlockSheet({
  mode,
  place,
  ftp,
  watts: startWatts,
  seconds: startSeconds,
  power: startPower,
  onSave,
  onClose,
}: BlockSheetProps) {
  const zoneName = useId();
  const [watts, setWatts] = useState(startWatts);
  const [seconds, setSeconds] = useState(startSeconds);
  /** True right after a change of the power moved the block into another zone. */
  const [crossed, setCrossed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const zone = zoneOfWatts(watts, ftp);
  const highest = maxWatts(ftp);

  function changePower(next: number) {
    setCrossed(zoneOfWatts(next, ftp).id !== zone.id);
    setWatts(next);
  }

  function jumpTo(id: ZoneId) {
    setCrossed(false);
    setWatts(zoneStartWatts(id, ftp));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      // Whole watts are a rounded share: turned back into a share they give another one,
      // which can also lie above the limit (308 W at 205 W, from 1.5 of the FTP).
      const power =
        startPower !== undefined && watts === startWatts
          ? startPower
          : Math.min(POWER_MAX, powerOf(watts, ftp));
      await onSave({ type: "steady", power, seconds });
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={mode === "add" ? "Zone block" : "Edit block"}
      subtitle={place}
      onClose={onClose}
      // While the block is being written the sheet stays as it is.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <div className={styles.group}>
          <div className={styles.groupHead}>
            <span id={zoneName} className={styles.label}>
              Zone
            </span>
            <span className={styles.hint}>Follows the power · tap to jump</span>
          </div>
          <div role="radiogroup" aria-labelledby={zoneName} className={styles.zones}>
            {ZONES.map((item) => (
              <label key={item.id} className={styles.zone} data-zone={item.id}>
                <input
                  type="radio"
                  name={zoneName}
                  className="visually-hidden"
                  aria-label={`Z${item.id} ${item.name}`}
                  checked={item.id === zone.id}
                  disabled={saving}
                  onChange={() => jumpTo(item.id)}
                />
                <span aria-hidden="true">Z{item.id}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <div className={styles.row}>
            <div>
              <span className={styles.name}>Power</span>
              <span className={styles.detail} aria-live="polite">
                {percentOfFtp(watts, ftp)}% FTP ·{" "}
                <span className={styles.zoneNow} data-zone={zone.id}>
                  {crossed ? "now " : ""}Z{zone.id} {zone.name}
                </span>
              </span>
            </div>
            <StepperField
              label="Power in watts"
              shown={`${watts} W`}
              typed={String(watts)}
              read={(text) => {
                const digits = /^\s*(\d{1,4})\s*w?\s*$/i.exec(text)?.[1];
                return digits === undefined ? null : clampWatts(Number(digits), ftp);
              }}
              onChange={changePower}
              down={{
                label: `Decrease power by ${POWER_STEP} watts`,
                value: watts > 0 ? Math.max(0, watts - POWER_STEP) : null,
              }}
              up={{
                label: `Increase power by ${POWER_STEP} watts`,
                value: watts < highest ? Math.min(highest, watts + POWER_STEP) : null,
              }}
              inputMode="numeric"
              disabled={saving}
            />
          </div>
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
            {mode === "add" ? "Add block" : "Save changes"}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
