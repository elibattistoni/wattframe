import { useState } from "react";
import { DangerButton, SecondaryButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import styles from "./ClearSheet.module.css";

interface ClearSheetProps {
  /** How many blocks the workout has. */
  blocks: number;
  /** Empties the Builder on the phone. If it rejects, the sheet stays open and says so. */
  onClear: () => Promise<void>;
  /** "Keep editing", system back, a tap outside or a swipe down: nothing is removed. */
  onClose: () => void;
}

/** Asks before "Clear" removes the workout in the Builder: it cannot be undone. */
export function ClearSheet({ blocks, onClear, onClose }: ClearSheetProps) {
  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);

  async function clear() {
    if (clearing) return;
    setClearing(true);
    setFailed(false);
    try {
      await onClear();
      onClose();
    } catch {
      setFailed(true);
      setClearing(false);
    }
  }

  return (
    <Sheet title="Clear this workout?" onClose={onClose} busy={clearing}>
      <p className={styles.text}>
        {blocks === 1 ? "Its block is removed" : `All ${blocks} blocks are removed`} and the Builder
        starts empty. This can’t be undone.
      </p>
      {failed ? (
        <p role="alert" className={styles.problem}>
          The workout could not be cleared. Try again.
        </p>
      ) : null}
      <div className={styles.buttons}>
        <SecondaryButton onClick={onClose} disabled={clearing}>
          Keep editing
        </SecondaryButton>
        <DangerButton onClick={() => void clear()} disabled={clearing}>
          Clear
        </DangerButton>
      </div>
    </Sheet>
  );
}
