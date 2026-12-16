import { BuilderIcon, ExportIcon, TextIcon, TrashIcon, WorkoutsIcon } from "../../ui/icons";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import styles from "./WorkoutSheets.module.css";

/**
 * The first action of the sheet: the planned workout the ride came from while it exists
 * ("Open planned workout"), otherwise a new one made from the ride ("Save as planned
 * workout"). Null when the ride has nothing to make blocks of.
 */
export type RideWorkoutAction =
  | { kind: "open"; onClick: () => void }
  | { kind: "save"; from: "deleted" | "plan" | "free"; onClick: () => void };

interface RideActionsSheetProps {
  /** The ride's name: the sheet's title. */
  name: string;
  /** "Completed · Sun 30 Nov". */
  subtitle: string;
  workoutAction: RideWorkoutAction | null;
  onExport?: () => void;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
  /** "Save as planned workout" is writing the Builder: the sheet cannot be closed meanwhile. */
  busy?: boolean;
  /** "Save as planned workout" waits while the Builder is being written. */
  held?: boolean;
  /** "Save as planned workout" could not write the Builder. */
  failed?: boolean;
}

/**
 * What can be done with a completed ride, from the "⋯" of its view (boards 9b and 10b of
 * "Workouts v1").
 */
export function RideActionsSheet({
  name,
  subtitle,
  workoutAction,
  onRename,
  onExport,
  onDelete,
  onClose,
  busy = false,
  held = false,
  failed = false,
}: RideActionsSheetProps) {
  return (
    <Sheet title={name} subtitle={subtitle} onClose={onClose} busy={busy} closeButton>
      <div className={styles.options}>
        {workoutAction?.kind === "open" ? (
          <OptionRow
            icon={<WorkoutsIcon size={22} />}
            title="Open planned workout"
            detail="The plan this ride came from"
            onClick={workoutAction.onClick}
            disabled={busy}
          />
        ) : workoutAction?.kind === "save" ? (
          <OptionRow
            icon={<BuilderIcon size={22} />}
            title="Save as planned workout"
            detail={
              workoutAction.from === "deleted"
                ? "The plan was deleted. Opens a copy in the Builder"
                : workoutAction.from === "plan"
                  ? "Opens its blocks in the Builder"
                  : "Opens its segments in the Builder as blocks"
            }
            onClick={workoutAction.onClick}
            held={held}
          />
        ) : null}
        {onExport && (
          <OptionRow
            title="Export FIT file"
            detail="Save or share this recording"
            icon={<ExportIcon size={22} />}
            onClick={onExport}
            disabled={busy}
          />
        )}
        <OptionRow
          icon={<TextIcon size={22} />}
          title="Rename"
          detail="Change the name of this ride"
          onClick={onRename}
          disabled={busy}
        />
        <OptionRow
          icon={<TrashIcon size={22} />}
          title="Delete ride"
          detail="Removes it from Completed"
          onClick={onDelete}
          disabled={busy}
          danger
        />
      </div>
      {failed ? (
        <p role="alert" className={styles.problem}>
          The Builder could not be changed. Try again.
        </p>
      ) : null}
    </Sheet>
  );
}
