import { useState } from "react";
import { PencilIcon, PlusIcon, TrashIcon } from "../../ui/icons";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import styles from "./BlockActionsSheet.module.css";

interface BlockActionsSheetProps {
  /** "Block 2 of 4". */
  title: string;
  /** "Zone block · 10:00". */
  detail: string;
  onEdit: () => void;
  onAddBefore: () => void;
  onAddAfter: () => void;
  /** Deletes the block on the phone. If it rejects, the sheet stays open and says so. */
  onDelete: () => Promise<void>;
  onClose: () => void;
}

/** What can be done with the block that was tapped in the graph. */
export function BlockActionsSheet({
  title,
  detail,
  onEdit,
  onAddBefore,
  onAddAfter,
  onDelete,
  onClose,
}: BlockActionsSheetProps) {
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setFailed(false);
    try {
      await onDelete();
      onClose();
    } catch {
      setFailed(true);
      setDeleting(false);
    }
  }

  return (
    <Sheet title={title} subtitle={detail} onClose={onClose} busy={deleting} closeButton>
      <div className={styles.options}>
        <OptionRow
          icon={<PencilIcon size={22} />}
          title="Edit block"
          detail="Zone, power and duration"
          onClick={onEdit}
          disabled={deleting}
        />
        <OptionRow
          icon={<PlusIcon size={22} />}
          title="Add block before"
          detail="Opens the block types"
          onClick={onAddBefore}
          disabled={deleting}
        />
        <OptionRow
          icon={<PlusIcon size={22} />}
          title="Add block after"
          detail="Opens the block types"
          onClick={onAddAfter}
          disabled={deleting}
        />
        <OptionRow
          icon={<TrashIcon size={22} />}
          title="Delete block"
          detail="You can undo right after"
          onClick={() => void remove()}
          disabled={deleting}
          danger
        />
      </div>
      {failed ? (
        <p role="alert" className={styles.problem}>
          The block could not be deleted. Try again.
        </p>
      ) : null}
    </Sheet>
  );
}
