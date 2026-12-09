import { useState } from "react";
import { DangerButton, SecondaryButton } from "./Button";
import { Sheet } from "./Sheet";
import styles from "./ConfirmSheet.module.css";

interface ConfirmSheetProps {
  title: string;
  /** A line under the title: what the question is about. */
  subtitle?: string;
  /** What happens, in a sentence or two. */
  text: string;
  /** The safe choice: "Cancel", "Keep editing". */
  cancelLabel: string;
  /** The choice that removes or replaces something: "Delete", "Discard". */
  confirmLabel: string;
  /** What the sheet says when `onConfirm` rejects: "The workout could not be deleted." */
  failure: string;
  /** Does it on the phone. If it rejects, the sheet stays open and says so. */
  onConfirm: () => Promise<void>;
  /** The safe choice, system back, a tap outside or a swipe down: nothing is changed. */
  onClose: () => void;
}

/**
 * Asks before something that cannot be undone: clearing the Builder, discarding an edit,
 * deleting a workout, replacing the Builder's blocks. The safe choice comes first.
 */
export function ConfirmSheet({
  title,
  subtitle,
  text,
  cancelLabel,
  confirmLabel,
  failure,
  onConfirm,
  onClose,
}: ConfirmSheetProps) {
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    if (running) return;
    setRunning(true);
    setFailed(false);
    try {
      await onConfirm();
      onClose();
    } catch {
      setFailed(true);
      setRunning(false);
    }
  }

  return (
    <Sheet title={title} subtitle={subtitle} onClose={onClose} busy={running}>
      <p className={styles.text}>{text}</p>
      {failed ? (
        <p role="alert" className={styles.problem}>
          {failure} Try again.
        </p>
      ) : null}
      <div className={styles.buttons}>
        <SecondaryButton onClick={onClose} disabled={running}>
          {cancelLabel}
        </SecondaryButton>
        <DangerButton onClick={() => void confirm()} disabled={running}>
          {confirmLabel}
        </DangerButton>
      </div>
    </Sheet>
  );
}
