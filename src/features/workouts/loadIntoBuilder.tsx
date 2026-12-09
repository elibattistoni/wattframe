import { useState } from "react";
import { useDraft } from "../../app/DraftContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import { samePlan } from "../../domain/workout";
import type { Draft } from "../../storage/draftFile";
import { ConfirmSheet } from "../../ui/ConfirmSheet";

/**
 * Puts another workout in the Builder, then opens it: Edit and Duplicate on a planned
 * workout, "Save as planned workout" on a completed ride. Blocks in the Builder that no
 * planned workout holds would be lost: then `start` asks first, through [onAsk], and the
 * caller shows `ReplaceBlocksSheet`.
 */
export function useLoadIntoBuilder(onOpenBuilder: () => void) {
  const { workouts, confirmed } = useWorkouts();
  const { draft, replaceDraft, saving } = useDraft();
  /** The Builder is being written, from an actions sheet. */
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  // The Builder's blocks would be lost unless a planned workout holds the same ones at the
  // same FTP: saved already (also when the Builder could not be emptied after), or an edit
  // that changed nothing. A save that was only tried does not count, and while a failed
  // write leaves the list unconfirmed, a workout listed may be gone: then any blocks count
  // as at risk.
  const loses =
    draft.blocks.length > 0 && !(confirmed && workouts.some((each) => samePlan(each, draft)));

  async function load(next: Draft) {
    await replaceDraft(next);
    onOpenBuilder();
  }

  function start(next: Draft, onAsk: (next: Draft) => void) {
    // While the Builder is being written (an Undo, say), what it holds is about to change:
    // whether blocks would be lost is known only after.
    if (saving || loading) return;
    if (loses) {
      onAsk(next);
      return;
    }
    // Nothing to lose: the actions sheet stays, locked, until the Builder is written. A
    // failed write leaves the Builder as it was, and the sheet says so.
    setLoading(true);
    setFailed(false);
    load(next)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }

  return {
    start,
    /** For "Replace your blocks?": writes the Builder, and rejects if it could not. */
    load,
    loading,
    failed,
    /** An actions sheet waits: the Builder is being written. */
    held: saving || loading,
    /** How many blocks "Replace your blocks?" would replace. */
    blocksInBuilder: draft.blocks.length,
    clearFailed: () => setFailed(false),
  };
}

/** "The 4 blocks", "The block": what "Replace your blocks?" would lose. */
function replacedBlocks(count: number): string {
  return count === 1 ? "The block" : `The ${count} blocks`;
}

interface ReplaceBlocksSheetProps {
  /** "Editing “Sweet Spot”", "Duplicating …", "Saving “Free ride” as a planned workout". */
  subtitle: string;
  /** "this workout's", "this ride's". */
  whose: string;
  blocksInBuilder: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** "Replace your blocks?" (board "Replace blocks sheet"), before the Builder's blocks are lost. */
export function ReplaceBlocksSheet({
  subtitle,
  whose,
  blocksInBuilder,
  onConfirm,
  onClose,
}: ReplaceBlocksSheetProps) {
  return (
    <ConfirmSheet
      title="Replace your blocks?"
      subtitle={subtitle}
      text={`${replacedBlocks(blocksInBuilder)} in the Builder ${blocksInBuilder === 1 ? "is" : "are"} replaced by ${whose}. This can't be undone.`}
      cancelLabel="Cancel"
      confirmLabel="Replace"
      failure="The Builder could not be changed. Try again."
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
