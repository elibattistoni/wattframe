import { useId, useRef, useState } from "react";
import { cleanWorkoutName, cutWorkoutName } from "../../domain/workoutName";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import styles from "./SaveWorkoutSheet.module.css";

interface SaveWorkoutSheetProps {
  /** The name the field starts with. */
  suggested: string;
  /** What is being saved, as text: "58:00", 4 blocks, at 205 W. */
  duration: string;
  blocks: number;
  ftp: number;
  /** Saves the workout on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (name: string) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/** The sheet that names the Builder's workout and saves it as a planned workout. */
export function SaveWorkoutSheet({
  suggested,
  duration,
  blocks,
  ftp,
  onSave,
  onClose,
}: SaveWorkoutSheetProps) {
  const fieldId = useId();
  const hintId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(suggested);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = cleanWorkoutName(typed);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || name === null) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(name);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    // While the workout is being written the sheet stays as it is.
    <Sheet title="Save workout" onClose={onClose} busy={saving} initialFocus={fieldRef}>
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <div className={styles.fieldGroup}>
          <label htmlFor={fieldId} className={styles.label}>
            Name
          </label>
          <input
            ref={fieldRef}
            id={fieldId}
            className={styles.field}
            value={typed}
            readOnly={saving}
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="done"
            aria-describedby={hintId}
            // Not the field's own maxLength: it counts string units and can cut an emoji in half.
            onChange={(event) => setTyped(cutWorkoutName(event.target.value))}
          />
          <span id={hintId} className={styles.hint}>
            Suggested from the main block. Change it as you like.
          </span>
        </div>

        <dl className={styles.facts}>
          <div>
            <dt>Duration</dt>
            <dd>{duration}</dd>
          </div>
          <div>
            <dt>Blocks</dt>
            <dd>{blocks}</dd>
          </div>
          <div>
            <dt>FTP</dt>
            <dd>{ftp} W</dd>
          </div>
        </dl>

        <p className={styles.note}>It’s saved to Workouts as a planned workout.</p>

        {failed ? (
          <p role="alert" className={styles.problem}>
            The workout could not be saved. Try again.
          </p>
        ) : null}

        <div className={styles.buttons}>
          <SecondaryButton onClick={onClose} disabled={saving}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={saving || name === null}>
            Save
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
