import { useId, useState } from "react";
import { useDoneByWorkout } from "../../app/CompletedRidesContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import { categoryOfWorkout } from "../../domain/category";
import { formatDay, formatMinutes } from "../../domain/dates";
import { doneCount } from "../../domain/plannedDone";
import { timeInZones } from "../../domain/timeInZones";
import {
  formatDuration,
  isIntervals,
  isRamp,
  rampName,
  totalSeconds,
  wattsOf,
  withFtp,
  zoneOfBlock,
  zonesOfEnds,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import type { Draft } from "../../storage/draftFile";
import type { Workout } from "../../storage/workoutFiles";
import { PrimaryButton } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { CheckIcon, MoreIcon, PlayIcon } from "../../ui/icons";
import { MetaParts } from "../../ui/MetaParts";
import { RampIcon } from "../../ui/RampIcon";
import { ZoneBadge, ZoneName } from "../../ui/ZoneBadge";
import { ReplaceBlocksSheet, useLoadIntoBuilder } from "./loadIntoBuilder";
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
  const { saveWorkout, deleteWorkout } = useWorkouts();
  const builder = useLoadIntoBuilder(onOpenBuilder);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => {
    setOpen(null);
    builder.clearFailed();
  };

  // The rides of it: also counted while the view is open, as a ride can end meanwhile.
  const done = useDoneByWorkout()?.get(workout.id);
  const { blocks } = workout;
  const category = ZONES.find((zone) => zone.id === categoryOfWorkout(blocks, ftp));
  const zones = timeInZones(blocks, ftp);

  const startLoading = (next: Draft) =>
    builder.start(next, (asked) => setOpen({ sheet: "replace", next: asked }));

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
        <MetaParts
          parts={[category?.name ?? "", formatMinutes(totalSeconds(blocks)), `FTP ${ftp} W`]}
        />
      </p>
      <p className={styles.created}>
        {/* One flex item, as on the board: "Created 18 Nov ·", then the rides of it. */}
        <span>
          Created {formatDay(workout.created)}
          {done === undefined ? null : " ·"}
        </span>
        {done === undefined ? null : (
          <span className={styles.done}>
            <CheckIcon size={13} weight={2.6} />
            {doneCount(done)}
          </span>
        )}
      </p>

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
              const { steps, repeats } = block;
              const { start: zone } = zonesOfEnds(block, ftp);
              return (
                <li key={index} className={styles.block}>
                  <ZoneBadge zone={zone} size="small" />
                  <span className={styles.rampName}>
                    Intervals · {repeats === 1 ? "1 round" : `${repeats} rounds`}
                  </span>
                  <span className={`${styles.blockFacts} ${styles.intervalFacts}`}>
                    {steps.map((step, place) => (
                      <span key={place}>
                        {formatDuration(step.seconds)} at {wattsOf(step.power, ftp)} W
                      </span>
                    ))}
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
          busy={builder.loading}
          held={builder.held}
          failed={builder.failed}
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
          text={`It's removed from Planned.${keptRides(done?.count ?? 0)}`}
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
        <ReplaceBlocksSheet
          subtitle={`${open.next.editing === undefined ? "Duplicating" : "Editing"} “${workout.name}”`}
          whose="this workout's"
          blocksInBuilder={builder.blocksInBuilder}
          onConfirm={() => builder.load(open.next)}
          onClose={close}
        />
      ) : null}
    </article>
  );
}

/** What the Delete sheet says of the workout's completed rides: they are kept. */
function keptRides(count: number): string {
  if (count === 0) return "";
  return count === 1
    ? " Your completed ride of this workout stays in Completed."
    : ` Your ${count} completed rides of this workout stay in Completed.`;
}
