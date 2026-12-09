import { useId, useState } from "react";
import { useDraft } from "../../app/DraftContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import { categoryOfWorkout } from "../../domain/category";
import { formatDay, formatMinutes } from "../../domain/dates";
import { timeInZones } from "../../domain/timeInZones";
import {
  formatDuration,
  isIntervals,
  isRamp,
  rampName,
  samePlan,
  totalSeconds,
  wattsOf,
  withFtp,
  zoneOfBlock,
  zoneOfPart,
  zonesOfEnds,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import type { Draft } from "../../storage/draftFile";
import type { Workout } from "../../storage/workoutFiles";
import { PrimaryButton } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { MoreIcon, PlayIcon } from "../../ui/icons";
import { RampIcon } from "../../ui/RampIcon";
import { ZoneBadge, ZoneName } from "../../ui/ZoneBadge";
import { ProfileGraph } from "./ProfileGraph";
import { RenameSheet } from "./RenameSheet";
import { WorkoutActionsSheet } from "./WorkoutActionsSheet";
import styles from "./PlannedWorkoutView.module.css";

interface PlannedWorkoutViewProps {
  workout: Workout;
  /** The FTP its watts come from: its own, or the Profile's if it follows the Profile. */
  ftp: number;
  /** After Edit or Duplicate has put the workout's blocks in the Builder. */
  onOpenBuilder: () => void;
  /** After the workout is deleted: the view has nothing left to show. */
  onDeleted: () => void;
  onStart: () => void;
}

type Open =
  | { sheet: "actions" }
  | { sheet: "rename" }
  | { sheet: "delete" }
  /** Edit or Duplicate, waiting for "Replace your blocks?". */
  | { sheet: "replace"; next: Draft };

/** "The 4 blocks", "The block": what "Replace your blocks?" would lose. */
function replacedBlocks(count: number): string {
  return count === 1 ? "The block" : `The ${count} blocks`;
}

/**
 * One planned workout: its graph, its time in each zone and its blocks, with "Start workout"
 * at the bottom and Edit, Rename, Duplicate and Delete behind "⋯". It fills the screen;
 * the top bar's "‹ Workouts" and system back return to the list.
 */
export function PlannedWorkoutView({
  workout,
  ftp,
  onOpenBuilder,
  onDeleted,
  onStart,
}: PlannedWorkoutViewProps) {
  const id = useId();
  const { workouts, saveWorkout, deleteWorkout, confirmed } = useWorkouts();
  const { draft, replaceDraft, saving } = useDraft();
  const [open, setOpen] = useState<Open | null>(null);
  /** Edit or Duplicate is writing the Builder, from the actions sheet. */
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const close = () => {
    setOpen(null);
    setLoadFailed(false);
  };

  const { blocks } = workout;
  const category = ZONES.find((zone) => zone.id === categoryOfWorkout(blocks, ftp));
  const zones = timeInZones(blocks, ftp);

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

  function startLoading(next: Draft) {
    // While the Builder is being written (an Undo, say), what it holds is about to change:
    // whether blocks would be lost is known only after.
    if (saving || loading) return;
    if (loses) {
      setOpen({ sheet: "replace", next });
      return;
    }
    // Nothing to lose: the actions sheet stays, locked, until the Builder is written. A
    // failed write leaves the Builder as it was, and the sheet says so.
    setLoading(true);
    setLoadFailed(false);
    load(next)
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }

  return (
    <article className={styles.view} aria-labelledby={`${id}-name`}>
      <div className={styles.titleRow}>
        <h1 id={`${id}-name`} className={styles.title} tabIndex={-1}>
          {workout.name}
        </h1>
        <button
          type="button"
          className={styles.more}
          aria-label="More actions for this workout"
          onClick={() => setOpen({ sheet: "actions" })}
        >
          <span className={styles.moreBox}>
            <MoreIcon size={20} />
          </span>
        </button>
      </div>
      <p className={styles.meta}>
        <span className={styles.dot} data-zone={category?.id} aria-hidden="true" />
        {category?.name} · {formatMinutes(totalSeconds(blocks))} · FTP {ftp} W
      </p>
      <p className={styles.created}>Created {formatDay(workout.created)}</p>

      <div className={styles.graph}>
        <ProfileGraph blocks={blocks} ftp={ftp} />
      </div>

      <section className={styles.section} aria-labelledby={`${id}-zones`}>
        <h2 id={`${id}-zones`} className={styles.heading}>
          Time in zones
        </h2>
        <div className={styles.zoneBar} aria-hidden="true">
          {zones.map(({ zone, seconds }) => (
            <span key={zone.id} data-zone={zone.id} style={{ flexGrow: seconds }} />
          ))}
        </div>
        <ul className={styles.zoneList}>
          {[...zones].reverse().map(({ zone, seconds, percent }) => (
            <li key={zone.id} className={styles.zoneRow}>
              <ZoneBadge zone={zone} />
              <span className={styles.zoneName}>{zone.name}</span>
              <span className={styles.zoneTime}>{formatDuration(seconds)}</span>
              <span className={styles.zonePercent}>{percent}%</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby={`${id}-blocks`}>
        <h2 id={`${id}-blocks`} className={`${styles.heading} ${styles.headingTight}`}>
          Blocks
        </h2>
        <ol className={styles.blocks}>
          {blocks.map((block, index) => {
            // Blocks have no identity of their own: the place in the list tells them apart.
            if (isRamp(block)) {
              const { start, end } = zonesOfEnds(block, ftp);
              return (
                <li key={index} className={styles.block}>
                  <span className={styles.rampMark}>
                    <RampIcon
                      type={block.type}
                      zones={{ start: start.id, end: end.id }}
                      size={24}
                    />
                  </span>
                  <span className={styles.rampName}>{rampName(block.type)}</span>
                  <span className={styles.blockFacts}>
                    {formatDuration(block.seconds)} · {wattsOf(block.from, ftp)}→
                    {wattsOf(block.to, ftp)} W
                  </span>
                </li>
              );
            }
            if (isIntervals(block)) {
              const { work, recovery, repeats } = block;
              const zone = zoneOfPart(work, ftp);
              return (
                <li key={index} className={styles.block}>
                  <ZoneBadge zone={zone} size="small" />
                  <span className={styles.rampName}>
                    Intervals · {repeats === 1 ? "1 round" : `${repeats} rounds`}
                  </span>
                  <span className={`${styles.blockFacts} ${styles.intervalFacts}`}>
                    <span>
                      {formatDuration(work.seconds)} at {wattsOf(work.power, ftp)} W
                    </span>
                    <span>
                      {formatDuration(recovery.seconds)} at {wattsOf(recovery.power, ftp)} W
                    </span>
                  </span>
                </li>
              );
            }
            const zone = zoneOfBlock(block, ftp);
            return (
              <li key={index} className={styles.block}>
                <ZoneBadge zone={zone} size="small" />
                <ZoneName zone={zone} />
                <span className={styles.blockFacts}>
                  {formatDuration(block.seconds)} · {wattsOf(block.power, ftp)} W
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <div className={styles.footer}>
        <PrimaryButton onClick={onStart}>
          <PlayIcon size={18} />
          Start workout
        </PrimaryButton>
      </div>

      {open?.sheet === "actions" ? (
        <WorkoutActionsSheet
          name={workout.name}
          // Both carry the workout's own FTP along, if it has one.
          onEdit={() => startLoading(withFtp({ blocks, editing: workout.id }, workout.ftp))}
          onRename={() => setOpen({ sheet: "rename" })}
          onDuplicate={() => startLoading(withFtp({ blocks }, workout.ftp))}
          onDelete={() => setOpen({ sheet: "delete" })}
          onClose={close}
          busy={loading}
          held={saving || loading}
          failed={loadFailed}
        />
      ) : null}
      {open?.sheet === "rename" ? (
        <RenameSheet
          current={workout.name}
          onRename={(name) => saveWorkout({ ...workout, name })}
          onClose={close}
        />
      ) : null}
      {open?.sheet === "delete" ? (
        <ConfirmSheet
          title={`Delete “${workout.name}”?`}
          // Not the board's sentence about completed rides: there are none before R0.2.
          text="It's removed from Planned."
          cancelLabel="Cancel"
          confirmLabel="Delete"
          failure="The workout could not be deleted. Try again."
          onConfirm={async () => {
            await deleteWorkout(workout.id);
            onDeleted();
          }}
          onClose={close}
        />
      ) : null}
      {open?.sheet === "replace" ? (
        <ConfirmSheet
          title="Replace your blocks?"
          subtitle={`${open.next.editing === undefined ? "Duplicating" : "Editing"} “${workout.name}”`}
          text={`${replacedBlocks(draft.blocks.length)} in the Builder ${draft.blocks.length === 1 ? "is" : "are"} replaced by this workout's. This can't be undone.`}
          cancelLabel="Cancel"
          confirmLabel="Replace"
          failure="The Builder could not be changed. Try again."
          onConfirm={() => load(open.next)}
          onClose={close}
        />
      ) : null}
    </article>
  );
}
