import { useId, useRef, useState } from "react";
import { cleanName, cutName } from "../../storage/profileFile";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import styles from "./EditNameSheet.module.css";

interface EditNameSheetProps {
  /** The saved name; null if there is none. */
  current: string | null;
  /** Saves the name on the phone; null removes it. If it rejects, the sheet says so. */
  onSave: (name: string | null) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/** The sheet with the rider's name. The name is only shown in Profile; it can be left empty. */
export function EditNameSheet({ current, onSave, onClose }: EditNameSheetProps) {
  const fieldId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(current ?? "");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(cleanName(typed));
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    // While the name is being written the sheet stays as it is, like the FTP sheet.
    <Sheet title="Edit name" onClose={onClose} busy={saving} initialFocus={fieldRef}>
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
            autoCapitalize="words"
            enterKeyHint="done"
            // Not the field's own maxLength: it counts string units and can cut an emoji in half.
            onChange={(event) => setTyped(cutName(event.target.value))}
          />
        </div>

        {failed ? (
          <p role="alert" className={styles.problem}>
            The name could not be saved. Try again.
          </p>
        ) : null}

        <div className={styles.buttons}>
          <SecondaryButton onClick={onClose} disabled={saving}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={saving}>
            Save
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
