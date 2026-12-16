import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LAST_RESORT_FTP, useCompletedRides } from "../../app/CompletedRidesContext";
import { useProfile } from "../../app/ProfileContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import type { SavedHow } from "../../app/navigation";
import { formatRideDay, formatTimeOfDay } from "../../domain/dates";
import {
  infoWithName,
  rideBlocks,
  rideDetail,
  type BlockRow,
  type RideDetail,
  type Segment,
} from "../../domain/rideDetail";
import { rideName } from "../../domain/rideSummary";
import { formatDuration } from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import type { RecordedRide } from "../../platform/engine";
import type { Draft } from "../../storage/draftFile";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { EmptyState } from "../../ui/EmptyState";
import { EmptyRideArt, MoreIcon, PlayIcon } from "../../ui/icons";
import { Message } from "../../ui/Message";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { plannedBlocks, plannedWorkoutId, type RideWorkout } from "../ride/planStart";
import { ReplaceBlocksSheet, useLoadIntoBuilder } from "./loadIntoBuilder";
import { ExportRideSheet } from "./ExportRideSheet";
import { RenameSheet } from "./RenameSheet";
import { RideActionsSheet, type RideWorkoutAction } from "./RideActionsSheet";
import { RideCharts } from "./RideCharts";
import { workoutOfRide } from "./rideWorkout";
import styles from "./CompletedWorkoutView.module.css";

interface CompletedWorkoutViewProps {
  /** The ride's id, as the engine lists it. */
  id: string;
  /**
   * The ride was just saved, by "End and save" or by "Save what was recorded" after an
   * interruption: the view says so. Null when it was opened from the list.
   */
  justSaved: SavedHow | null;
  /** The ride is not there any more (deleted elsewhere): the view has nothing to show. */
  onGone: () => void;
  /** After Delete ride: the Completed list shows. */
  onDeleted: () => void;
  /** "Ride again": the Ride ready view in plan mode, with this workout. */
  onRideAgain: (workout: RideWorkout) => void;
  /** "Open planned workout": the planned workout the ride came from, by id. */
  onOpenWorkout: (id: string) => void;
  /** After "Save as planned workout" has put the ride's blocks in the Builder. */
  onOpenBuilder: () => void;
}

type Loaded =
  { status: "loading" } | { status: "failed" } | { status: "ready"; ride: RecordedRide };

type Open =
  | { sheet: "actions" | "rename" | "delete" | "export" }
  /** "Save as planned workout", waiting for "Replace your blocks?". */
  | { sheet: "replace"; next: Draft };

/** What a lost file of a recording held, as the rider knows it. */
const LOST: Record<string, string> = {
  "rows.csv": "some of the seconds ridden",
  "steps.csv": "the targets",
  "events.csv": "the pauses and other events",
  "end.csv": "how the ride ended",
};

/** What the view says of a ride that was not recorded whole, or null for a whole one. */
export function damageNote(
  ride: Pick<RecordedRide, "droppedLines" | "unreadableFiles">,
): string | null {
  const parts: string[] = [];
  const lost = [...new Set(ride.unreadableFiles.map((file) => LOST[file] ?? file))];
  if (lost.length > 0)
    parts.push(`This ride could not be read whole: ${lost.join(", ")} are missing.`);
  if (ride.droppedLines > 0) {
    parts.push(
      ride.droppedLines === 1
        ? "One damaged line was left out."
        : `${ride.droppedLines} damaged lines were left out.`,
    );
  }
  return parts.length === 0 ? null : `${parts.join(" ")} What is shown may be incomplete.`;
}

/**
 * One completed ride (Workouts boards 9, 10 and 14): its name, summary, charts, then Blocks
 * for a planned ride (every block it reached against its target) or Segments for a free
 * ride, and time in zones. "Ride again" is the footer's button; "Open planned workout" or
 * "Save as planned workout", Rename and Delete ride are behind "⋯". It fills the screen; the
 * top bar's "‹ Workouts" and system back return to the Completed list.
 *
 * It reads the ride whole when it opens; an answer that arrives after it closed is dropped.
 */
export function CompletedWorkoutView({
  id,
  justSaved,
  onGone,
  onDeleted,
  onRideAgain,
  onOpenWorkout,
  onOpenBuilder,
}: CompletedWorkoutViewProps) {
  const headingId = useId();
  const { readRide, renameRide, deleteRide } = useCompletedRides();
  const { profile } = useProfile();
  const { workouts } = useWorkouts();
  const builder = useLoadIntoBuilder(onOpenBuilder);
  const fallbackFtp = profile.ftp ?? LAST_RESORT_FTP;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const [fileSaved, setFileSaved] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titled = useRef(false);

  useEffect(() => {
    let current = true;
    readRide(id).then(
      (ride) => {
        if (!current) return;
        if (ride === null) onGone();
        else setLoaded({ status: "ready", ride });
      },
      () => {
        if (current) setLoaded({ status: "failed" });
      },
    );
    return () => {
      current = false;
    };
    // onGone is the App's dispatch: a new function at each render, the same meaning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, readRide, attempt]);

  // The shell moves the focus to a new view's title, but this one has none while the ride is
  // read: the title takes the focus when it first shows, if nothing else has it by then.
  useEffect(() => {
    if (loaded.status !== "ready" || titled.current) return;
    titled.current = true;
    const active = document.activeElement;
    if (active === null || active === document.body)
      titleRef.current?.focus({ preventScroll: true });
  }, [loaded.status]);

  const ride = loaded.status === "ready" ? loaded.ride : null;
  const detail = useMemo(() => {
    if (!ride) return null;
    try {
      return rideDetail(ride, fallbackFtp);
    } catch {
      // A recording no ride can have: said as one that cannot be read.
      return null;
    }
  }, [ride, fallbackFtp]);
  // A planned ride's Blocks, at the FTP its zones are worked out at.
  const blocks = useMemo(
    () =>
      ride && detail && ride.mode === "plan"
        ? rideBlocks(ride, plannedBlocks(ride.info), detail.ftp)
        : null,
    [ride, detail],
  );
  // What "Ride again" rides and "Save as planned workout" opens: null when nothing was ridden.
  const again = useMemo(() => {
    if (!ride) return null;
    try {
      return workoutOfRide(ride, fallbackFtp);
    } catch {
      return null;
    }
  }, [ride, fallbackFtp]);

  if (loaded.status === "loading") return null;
  if (loaded.status === "failed" || !ride || !detail) {
    return (
      <EmptyState
        art={<EmptyRideArt />}
        title="This ride could not be read"
        text="It is still on the phone. Try again in a moment."
        action={
          <SecondaryButton
            onClick={() => {
              setLoaded({ status: "loading" });
              setAttempt((count) => count + 1);
            }}
          >
            Try again
          </SecondaryButton>
        }
      />
    );
  }

  const name = rideName(ride);
  const day = formatRideDay(ride.startedWallMs);
  const category = ZONES.find((zone) => zone.id === detail.category);
  const note = damageNote(ride);
  const close = () => {
    setOpen(null);
    builder.clearFailed();
  };

  // The planned workout the ride came from, while it is still there.
  const originId = ride.mode === "plan" ? plannedWorkoutId(ride.info) : null;
  const origin = originId === null ? undefined : workouts.find((each) => each.id === originId);
  const saveAsPlanned = (workout: RideWorkout) => {
    // A new workout, named after the ride. It keeps a planned workout's own FTP; a free
    // ride's blocks follow the Profile FTP (Elisa, 2026-12-09).
    const next: Draft = { blocks: workout.blocks, name: workout.name };
    if (workout.ftp !== undefined) next.ftp = workout.ftp;
    builder.start(next, (asked) => setOpen({ sheet: "replace", next: asked }));
  };
  const workoutAction: RideWorkoutAction | null = origin
    ? { kind: "open", onClick: () => onOpenWorkout(origin.id) }
    : again
      ? {
          kind: "save",
          // A planned ride whose workout is gone, one that never had one (Ride again of a
          // free ride), or a free ride.
          from: originId !== null ? "deleted" : ride.mode,
          onClick: () => saveAsPlanned(again),
        }
      : null;
  const message = fileSaved ? (
    <Message text="File saved" placement={again ? "bar" : "view"} />
  ) : (
    <Message
      text={
        justSaved === "ended"
          ? "Workout complete"
          : justSaved === "interrupted"
            ? "Ride saved"
            : null
      }
      detail={justSaved === "interrupted" ? "in Completed" : "saved in Completed"}
      placement={again ? "bar" : "view"}
    />
  );

  return (
    <article
      className={again ? `${styles.view} ${styles.withFooter}` : styles.view}
      aria-labelledby={`${headingId}-name`}
    >
      <div className={styles.titleRow}>
        <h1 id={`${headingId}-name`} ref={titleRef} className={styles.title} tabIndex={-1}>
          {name}
        </h1>
        <button
          type="button"
          className={styles.more}
          aria-label="More actions for this ride"
          aria-haspopup="dialog"
          onClick={() => setOpen({ sheet: "actions" })}
        >
          <span className={styles.moreBox}>
            <MoreIcon size={18} />
          </span>
        </button>
      </div>
      <p className={styles.meta}>
        {category ? (
          <>
            <span className={styles.dot} data-zone={category.id} aria-hidden="true" />
            {category.name} ·{" "}
          </>
        ) : null}
        {day}, {formatTimeOfDay(ride.startedWallMs)}
      </p>
      <p className={styles.ftp}>
        {ride.ftp === null ? `Zones at your FTP ${detail.ftp} W` : `Ridden at FTP ${ride.ftp} W`}
        {ride.source === "simulated" ? " · Simulated trainer" : null}
      </p>
      {note ? (
        <p className={styles.note} role="note">
          {note}
        </p>
      ) : null}

      <div className={styles.sections}>
        <Summary detail={detail} />
        <RideCharts
          series={detail.series}
          ftp={detail.ftp}
          power={detail.power}
          heartRate={detail.heartRate}
          cadence={detail.cadence}
          idPrefix={headingId}
        />
        {blocks !== null ? (
          blocks.length > 0 ? (
            <RideTable
              kind="blocks"
              rows={blocks}
              heartRate={detail.heartRate !== null}
              cadence={detail.cadence !== null}
              headingId={`${headingId}-blocks`}
            />
          ) : null
        ) : detail.segments.length > 0 ? (
          <RideTable
            kind="segments"
            rows={detail.segments}
            heartRate={detail.heartRate !== null}
            cadence={detail.cadence !== null}
            headingId={`${headingId}-segments`}
          />
        ) : null}
        {detail.zones.length > 0 ? (
          <section aria-labelledby={`${headingId}-zones`}>
            <h2 id={`${headingId}-zones`} className={styles.heading}>
              Time in zones
            </h2>
            <div className={styles.zoneBar} aria-hidden="true">
              {detail.zones.map(({ zone, seconds }) => (
                <span key={zone.id} data-zone={zone.id} style={{ flexGrow: seconds }} />
              ))}
            </div>
            <ul className={styles.zoneList}>
              {[...detail.zones].reverse().map(({ zone, seconds, percent }) => (
                <li key={zone.id} className={styles.zoneRow}>
                  <ZoneBadge zone={zone} />
                  <span className={styles.zoneName}>{zone.name}</span>
                  <span className={styles.zoneTime}>{formatDuration(seconds)}</span>
                  <span className={styles.zonePercent}>{percent}%</span>
                </li>
              ))}
            </ul>
            <p className={styles.hint}>From 3-second power.</p>
          </section>
        ) : null}
      </div>

      {again ? (
        <>
          {/* Board 14: the message floats above the footer over the view, and takes its own
              place at the end so that it never covers the last section. */}
          <div className={styles.footerMessage}>{message}</div>
          <div className={styles.footer}>
            <PrimaryButton onClick={() => onRideAgain(again)}>
              <PlayIcon size={18} />
              Ride again
            </PrimaryButton>
          </div>
        </>
      ) : (
        message
      )}

      {open?.sheet === "actions" ? (
        <RideActionsSheet
          name={name}
          subtitle={`Completed · ${day}`}
          workoutAction={workoutAction}
          onExport={
            ride.source === "ftms"
              ? () => {
                  setFileSaved(false);
                  setOpen({ sheet: "export" });
                }
              : undefined
          }
          onRename={() => setOpen({ sheet: "rename" })}
          onDelete={() => setOpen({ sheet: "delete" })}
          onClose={close}
          busy={builder.loading}
          held={builder.held}
          failed={builder.failed}
        />
      ) : null}
      {open?.sheet === "export" && (
        <ExportRideSheet ride={ride} onSaved={() => setFileSaved(true)} onClose={close} />
      )}
      {open?.sheet === "replace" ? (
        <ReplaceBlocksSheet
          subtitle={`Saving “${name}” as a planned workout`}
          whose="this ride's"
          blocksInBuilder={builder.blocksInBuilder}
          onConfirm={() => builder.load(open.next)}
          onClose={close}
        />
      ) : null}
      {open?.sheet === "rename" ? (
        <RenameSheet
          current={name}
          subtitle={`Completed · ${day}`}
          onRename={async (next) => {
            const done = await renameRide(ride, next);
            if (!done) {
              onGone();
              return;
            }
            const info = infoWithName(ride.info, next);
            setLoaded({ status: "ready", ride: { ...ride, info } });
          }}
          onClose={close}
        />
      ) : null}
      {open?.sheet === "delete" ? (
        <ConfirmSheet
          title="Delete this ride?"
          text={`“${name}” from ${day} is removed from Completed. This can't be undone.`}
          cancelLabel="Cancel"
          confirmLabel="Delete"
          failure="The ride could not be deleted."
          onConfirm={async () => {
            await deleteRide(ride.id);
            onDeleted();
          }}
          onClose={close}
        />
      ) : null}
    </article>
  );
}

/** The seven numbers of the board, without those that were never recorded. */
function Summary({ detail }: { detail: RideDetail }) {
  const tiles: { label: string; value: string | number; unit?: string }[] = [
    { label: "Duration", value: formatDuration(detail.seconds) },
  ];
  if (detail.power) {
    tiles.push({ label: "Avg power", value: detail.power.average, unit: "W" });
    tiles.push({ label: "Max power", value: detail.power.max, unit: "W" });
  }
  if (detail.heartRate) {
    tiles.push({ label: "Avg heart rate", value: detail.heartRate.average, unit: "bpm" });
    tiles.push({ label: "Max heart rate", value: detail.heartRate.max, unit: "bpm" });
  }
  if (detail.cadence)
    tiles.push({ label: "Avg cadence", value: detail.cadence.average, unit: "rpm" });
  if (detail.workKj !== null) tiles.push({ label: "Work", value: detail.workKj, unit: "kJ" });
  return (
    <section aria-label="Summary">
      <dl className={styles.summary}>
        {tiles.map(({ label, value, unit }) => (
          <div key={label} className={styles.stat}>
            <dt>{label}</dt>
            <dd>
              {value}
              {unit ? <small>{unit}</small> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** A ramp segment's outline, as board 10 draws it (not the zone-coloured ramp of the Planned view). */
function SegmentRampIcon({ rising }: { rising: boolean }) {
  return (
    <svg width="32" height="22" viewBox="0 0 32 22" aria-hidden="true" className={styles.rampIcon}>
      <path d={rising ? "M1.5 20.5h29v-17l-29 9z" : "M1.5 20.5h29v-8l-29-9z"} />
    </svg>
  );
}

function targetText({ kind, target }: Segment): string {
  if (kind === "ramp") return `target ${target.from}→${target.to}`;
  return target.from === target.to ? `target ${target.from}` : `target ${target.from}–${target.to}`;
}

/** The board's line under the Segments table, naming only the columns shown. */
export function segmentsHint(heartRate: boolean, cadence: boolean): string {
  const others = [heartRate ? "heart rate in bpm" : null, cadence ? "cadence in rpm" : null].filter(
    (part): part is string => part !== null,
  );
  const tail =
    others.length === 0
      ? ""
      : others.length === 1
        ? `, ${others[0]}`
        : `, ${others[0]} and ${others[1]}`;
  return `Each zone you rode in, in order: average power against the target you chose${tail}.`;
}

/** The board's line under the Blocks table (board 9), naming only the columns shown. */
export function blocksHint(heartRate: boolean, cadence: boolean): string {
  const parts = [
    "Average power against the target",
    heartRate ? "heart rate in bpm" : null,
    cadence ? "cadence in rpm" : null,
  ].filter((part): part is string => part !== null);
  const last = parts.pop() ?? "";
  const listed = parts.length === 0 ? last : `${parts.join(", ")} and ${last}`;
  return `${listed}, for each block of the workout.`;
}

/** "1 of 3 · 12:00" for a part of intervals, "10:00" otherwise. */
function rowFacts(row: Segment | BlockRow): string {
  const time = formatDuration(row.seconds);
  return "round" in row && row.round ? `${row.round.number} of ${row.round.of} · ${time}` : time;
}

interface RideTableProps {
  /** Segments of a free ride (board 10), or Blocks of a planned one (board 9). */
  kind: "segments" | "blocks";
  rows: readonly (Segment | BlockRow)[];
  /** Whether heart rate and cadence were recorded: a column only for what was. */
  heartRate: boolean;
  cadence: boolean;
  headingId: string;
}

function RideTable({ kind, rows, heartRate, cadence, headingId }: RideTableProps) {
  const columns = 1 + (heartRate ? 1 : 0) + (cadence ? 1 : 0);
  const missing = (value: number | null) => (value === null ? "—" : value);
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {kind === "blocks" ? "Blocks" : "Segments"}
      </h2>
      <div role="table" aria-labelledby={headingId} className={styles.table} data-columns={columns}>
        <div role="row" className={`${styles.row} ${styles.headRow}`}>
          <span role="columnheader" className={styles.segmentHead}>
            {kind === "blocks" ? "Block" : "Segment"}
          </span>
          <span role="columnheader" className={styles.number}>
            Avg power
          </span>
          {heartRate ? (
            <span role="columnheader" aria-label="Heart rate" className={styles.number}>
              HR
            </span>
          ) : null}
          {cadence ? (
            <span role="columnheader" aria-label="Cadence" className={styles.number}>
              Cad.
            </span>
          ) : null}
        </div>
        {rows.map((row, index) => (
          // Rows have no identity of their own: the place in the ride tells them apart.
          <div role="row" key={index} className={styles.row}>
            {/* One header cell for the badge and the name, under the first column's header. */}
            <span role="rowheader" className={styles.segment}>
              <span className={styles.segmentMark}>
                {row.kind === "ramp" ? (
                  <span aria-label={row.rising ? "Ramp up" : "Ramp down"} role="img">
                    <SegmentRampIcon rising={row.rising} />
                  </span>
                ) : (
                  <ZoneBadge zone={row.zone} />
                )}
              </span>
              <span className={styles.segmentName}>
                <span className={styles.segmentTitle}>{row.name}</span>
                <span className={styles.small}>{rowFacts(row)}</span>
              </span>
            </span>
            <span role="cell" className={styles.number}>
              <strong className={styles.segmentPower}>
                {row.averagePower === null ? "—" : `${row.averagePower} W`}
              </strong>
              <span className={styles.small}>{targetText(row)}</span>
            </span>
            {heartRate ? (
              <span role="cell" className={`${styles.number} ${styles.quiet}`}>
                {missing(row.averageHeartRate)}
              </span>
            ) : null}
            {cadence ? (
              <span role="cell" className={`${styles.number} ${styles.quiet}`}>
                {missing(row.averageCadence)}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <p className={styles.hint}>
        {kind === "blocks" ? blocksHint(heartRate, cadence) : segmentsHint(heartRate, cadence)}
      </p>
    </section>
  );
}
