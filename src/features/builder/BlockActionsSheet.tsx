import { useState } from "react";
import type { Block } from "../../domain/workout";
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, PlusIcon, TrashIcon } from "../../ui/icons";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import styles from "./BlockActionsSheet.module.css";
import { blockHeading, BlockSummary } from "./BlockSummary";

interface BlockActionsSheetProps {
  blocks: readonly Block[];
  /** The block it is about, counted from 0. */
  index: number;
  ftp: number;
  /**
   * Moves the block to another place on the phone, and shows the sheet for it there. If it
   * rejects, the block stays where it was and the sheet says so.
   */
  onMove: (to: number) => Promise<void>;
  onEdit: () => void;
  onAddBefore: () => void;
  onAddAfter: () => void;
  /** Deletes the block on the phone. If it rejects, the sheet stays open and says so. */
  onDelete: () => Promise<void>;
  onClose: () => void;
}

/** What the block tapped in the graph is, and what can be done with it. */
export function BlockActionsSheet({
  blocks,
  index,
  ftp,
  onMove,
  onEdit,
  onAddBefore,
  onAddAfter,
  onDelete,
  onClose,
}: BlockActionsSheetProps) {
  /** What is being written, if anything. */
  const [writing, setWriting] = useState<"move" | "delete" | null>(null);
  const [failed, setFailed] = useState<"moved" | "deleted" | null>(null);
  const [moved, setMoved] = useState("");
  const block = blocks[index];
  if (block === undefined) return null;
  const deleting = writing === "delete";
  const moving = writing === "move";

  async function move(to: number) {
    if (writing !== null || to < 0 || to >= blocks.length) return;
    setWriting("move");
    setFailed(null);
    try {
      await onMove(to);
      setMoved(`Block moved to place ${to + 1} of ${blocks.length}`);
    } catch {
      setMoved("");
      setFailed("moved");
    } finally {
      setWriting(null);
    }
  }

  async function remove() {
    if (writing !== null) return;
    setWriting("delete");
    setFailed(null);
    try {
      await onDelete();
      onClose();
    } catch {
      setFailed("deleted");
      setWriting(null);
    }
  }

  // The rows keep their look while a move is written: it is short, and can come many
  // times in a row. A tap in that moment does nothing.
  const unlessMoving = (action: () => void) => () => {
    if (!moving) action();
  };

  /**
   * At the end of the workout the button is off with `aria-disabled`, not `disabled`: it
   * keeps the focus when the block it moved arrives there.
   */
  const moveButton = (to: number, children: React.ReactNode) => {
    const end = to < 0 || to >= blocks.length;
    return (
      <button
        type="button"
        className={styles.move}
        data-end={end || undefined}
        aria-disabled={end || writing !== null || undefined}
        onClick={() => void move(to)}
      >
        {children}
      </button>
    );
  };

  return (
    <Sheet
      title={`Block ${index + 1} of ${blocks.length}`}
      subtitle={blockHeading(block)}
      onClose={onClose}
      busy={writing !== null}
      closeButton
    >
      <div className={styles.content}>
        <BlockSummary blocks={blocks} index={index} ftp={ftp} />
        <div className={styles.moves}>
          {moveButton(
            index - 1,
            <>
              <ChevronLeftIcon size={18} />
              Move earlier
            </>,
          )}
          {moveButton(
            index + 1,
            <>
              Move later
              <ChevronRightIcon size={18} />
            </>,
          )}
        </div>
        {/* The Builder's own message is behind the sheet, where a screen reader hears nothing. */}
        <p aria-live="polite" className="visually-hidden">
          {moved}
        </p>
        {failed === "moved" ? (
          <p role="alert" className={styles.problem}>
            The block could not be moved. Try again.
          </p>
        ) : null}
        <div className={styles.options}>
          <OptionRow
            icon={<PencilIcon size={22} />}
            title="Edit block"
            detail="Zone, power and duration"
            onClick={unlessMoving(onEdit)}
            disabled={deleting}
            held={moving}
          />
          <OptionRow
            icon={<PlusIcon size={22} />}
            title="Add block before"
            detail="Opens the block types"
            onClick={unlessMoving(onAddBefore)}
            disabled={deleting}
            held={moving}
          />
          <OptionRow
            icon={<PlusIcon size={22} />}
            title="Add block after"
            detail="Opens the block types"
            onClick={unlessMoving(onAddAfter)}
            disabled={deleting}
            held={moving}
          />
          <OptionRow
            icon={<TrashIcon size={22} />}
            title="Delete block"
            detail="You can undo right after"
            onClick={() => void remove()}
            disabled={deleting}
            held={moving}
            danger
          />
        </div>
        {failed === "deleted" ? (
          <p role="alert" className={styles.problem}>
            The block could not be deleted. Try again.
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
