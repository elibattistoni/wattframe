import { CopyIcon, PencilIcon, TextIcon, TrashIcon } from "../../ui/icons";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import styles from "./WorkoutSheets.module.css";

interface WorkoutActionsSheetProps {
  /** The workout's name: the sheet's title. */
  name: string;
  onEdit: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}

/** What can be done with a planned workout, from the "⋯" of its view. */
export function WorkoutActionsSheet({
  name,
  onEdit,
  onRename,
  onDuplicate,
  onDelete,
  onClose,
}: WorkoutActionsSheetProps) {
  return (
    <Sheet title={name} subtitle="Planned workout" onClose={onClose} closeButton>
      <div className={styles.options}>
        <OptionRow
          icon={<PencilIcon size={22} />}
          title="Edit"
          detail="Opens it in the Builder"
          onClick={onEdit}
        />
        <OptionRow
          icon={<TextIcon size={22} />}
          title="Rename"
          detail="Change the name only"
          onClick={onRename}
        />
        <OptionRow
          icon={<CopyIcon size={22} />}
          title="Duplicate"
          detail="Opens a copy in the Builder"
          onClick={onDuplicate}
        />
        <OptionRow
          icon={<TrashIcon size={22} />}
          title="Delete"
          // Not the board's "Completed rides of it are kept": there are no rides before R0.2.
          detail="Removes it from Planned"
          onClick={onDelete}
          danger
        />
      </div>
    </Sheet>
  );
}
