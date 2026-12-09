import { useRef, useState } from "react";
import { cleanWorkoutName } from "../../domain/workoutName";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { NameField } from "../../ui/NameField";
import { Sheet } from "../../ui/Sheet";
import styles from "./WorkoutSheets.module.css";

interface RenameSheetProps {
  /** The name the field starts with. */
  current: string;
  /** What is renamed, under the title: "Completed · Sun 30 Nov" for a ride. */
  subtitle?: string;
  /** Saves the new name on the phone. If it rejects, the sheet stays open and says so. */
  onRename: (name: string) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: the name stays. */
  onClose: () => void;
}

/** Changes the name of a planned workout or a completed ride, and nothing else. */
export function RenameSheet({ current, subtitle, onRename, onClose }: RenameSheetProps) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(current);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = cleanWorkoutName(typed);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || name === null) return;
    setSaving(true);
    setFailed(false);
    try {
      // The same name is nothing to write.
      if (name !== current) await onRename(name);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Rename"
      subtitle={subtitle}
      onClose={onClose}
      busy={saving}
      initialFocus={fieldRef}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <NameField ref={fieldRef} value={typed} onChange={setTyped} readOnly={saving} />
        {failed ? (
          <p role="alert" className={styles.problem}>
            The name could not be saved. Try again.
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
