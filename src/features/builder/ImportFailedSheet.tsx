import { PrimaryButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import styles from "./ImportFailedSheet.module.css";

interface ImportFailedSheetProps {
  /** The file that was chosen, as the phone names it. */
  file: string;
  /** Why it was not imported, in one sentence. */
  reason: string;
  onClose: () => void;
}

/**
 * A file that could not be imported: what it was and why. Nothing changed, so the only
 * choice is "OK". Not on the design: written in the style of the confirmation sheets.
 */
export function ImportFailedSheet({ file, reason, onClose }: ImportFailedSheetProps) {
  return (
    <Sheet title="This file can't be imported" subtitle={file} onClose={onClose}>
      <p className={styles.text}>{reason}</p>
      <PrimaryButton onClick={onClose}>OK</PrimaryButton>
    </Sheet>
  );
}
