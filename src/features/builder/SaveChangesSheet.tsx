import { useId, useState } from "react";
import { cleanWorkoutName } from "../../domain/workoutName";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { NameField } from "../../ui/NameField";
import { Sheet } from "../../ui/Sheet";
import styles from "./SaveChangesSheet.module.css";

type Choice = "update" | "new";

interface SaveChangesSheetProps {
  /** The name of the planned workout being edited. */
  original: string;
  /** Replaces the planned workout with the Builder's blocks, under this name. */
  onUpdate: (name: string) => Promise<void>;
  /** Saves the Builder's blocks as another planned workout, under this name. */
  onSaveNew: (name: string) => Promise<void>;
  onClose: () => void;
}

const CHOICES: { choice: Choice; title: string; detail: string }[] = [
  {
    choice: "update",
    title: "Update the original",
    // Not the board's sentence about completed rides: there are none before R0.2.
    detail: "Replaces it in Planned.",
  },
  {
    choice: "new",
    title: "Save as a new workout",
    detail: "Keeps the original. The copy takes the name above.",
  },
];

/**
 * Saves an edit of a planned workout: over the original, or as a new workout. The sheet,
 * not the name, takes the focus: the choice is what is asked, and a focused field would open
 * the keyboard over the two options.
 */
export function SaveChangesSheet({
  original,
  onUpdate,
  onSaveNew,
  onClose,
}: SaveChangesSheetProps) {
  const group = useId();
  const [typed, setTyped] = useState(original);
  const [choice, setChoice] = useState<Choice>("update");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = cleanWorkoutName(typed);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || name === null) return;
    setSaving(true);
    setFailed(false);
    try {
      await (choice === "update" ? onUpdate(name) : onSaveNew(name));
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Save changes"
      subtitle={`You edited “${original}”`}
      onClose={onClose}
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <NameField value={typed} onChange={setTyped} readOnly={saving} />
        <div role="radiogroup" aria-label="How to save" className={styles.choices}>
          {CHOICES.map((item) => (
            <label key={item.choice} className={styles.choice}>
              <input
                type="radio"
                name={group}
                className={styles.radio}
                checked={choice === item.choice}
                disabled={saving}
                onChange={() => setChoice(item.choice)}
              />
              <strong className={styles.title}>{item.title}</strong>
              <span className={styles.detail}>{item.detail}</span>
            </label>
          ))}
        </div>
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
            {choice === "update" ? "Update" : "Save"}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
