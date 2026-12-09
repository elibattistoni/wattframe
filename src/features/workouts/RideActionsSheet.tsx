import { TextIcon, TrashIcon } from "../../ui/icons";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import styles from "./WorkoutSheets.module.css";

interface RideActionsSheetProps {
  /** The ride's name: the sheet's title. */
  name: string;
  /** "Completed · Sun 30 Nov". */
  subtitle: string;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
}

/**
 * What can be done with a completed ride, from the "⋯" of its view (free mode). "Save as
 * planned workout" comes with "Ride again" (R0.2 slice 14): until then it is left out, as a
 * control that would do nothing.
 */
export function RideActionsSheet({
  name,
  subtitle,
  onRename,
  onDelete,
  onClose,
}: RideActionsSheetProps) {
  return (
    <Sheet title={name} subtitle={subtitle} onClose={onClose} closeButton>
      <div className={styles.options}>
        <OptionRow
          icon={<TextIcon size={22} />}
          title="Rename"
          detail="Change the name of this ride"
          onClick={onRename}
        />
        <OptionRow
          icon={<TrashIcon size={22} />}
          title="Delete ride"
          detail="Removes it from Completed"
          onClick={onDelete}
          danger
        />
      </div>
    </Sheet>
  );
}
