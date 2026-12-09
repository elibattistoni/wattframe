import { ConfirmSheet } from "../../ui/ConfirmSheet";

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
  return (
    <ConfirmSheet
      title="Clear this workout?"
      text={`${blocks === 1 ? "Its block is removed" : `All ${blocks} blocks are removed`} and the Builder starts empty. This can’t be undone.`}
      cancelLabel="Keep editing"
      confirmLabel="Clear"
      failure="The workout could not be cleared."
      onConfirm={onClear}
      onClose={onClose}
    />
  );
}
