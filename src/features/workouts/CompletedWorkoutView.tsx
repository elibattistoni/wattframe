import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LAST_RESORT_FTP, useCompletedRides } from "../../app/CompletedRidesContext";
import { useProfile } from "../../app/ProfileContext";
import type { SavedHow } from "../../app/navigation";
import { formatRideDay, formatTimeOfDay } from "../../domain/dates";
import { infoWithName, rideDetail, type RideDetail, type Segment } from "../../domain/rideDetail";
import { rideName } from "../../domain/rideSummary";
import { formatDuration } from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import type { RecordedRide } from "../../platform/engine";
import { SecondaryButton } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { EmptyState } from "../../ui/EmptyState";
import { EmptyRideArt, MoreIcon } from "../../ui/icons";
import { Message } from "../../ui/Message";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { RenameSheet } from "./RenameSheet";
import { RideActionsSheet } from "./RideActionsSheet";
import { RideCharts } from "./RideCharts";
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
}

type Loaded =
  { status: "loading" } | { status: "failed" } | { status: "ready"; ride: RecordedRide };

type Open = "actions" | "rename" | "delete";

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
 * One completed ride in free mode (Workouts board 10): its name, summary, charts, segments
 * and time in zones, with Rename and Delete ride behind "⋯". It fills the screen; the top
 * bar's "‹ Workouts" and system back return to the Completed list. "Ride again" and "Save as
 * planned workout" come in R0.2 slice 14.
 *
 * It reads the ride whole when it opens; an answer that arrives after it closed is dropped.
 */
export function CompletedWorkoutView({
  id,
  justSaved,
  onGone,
  onDeleted,
}: CompletedWorkoutViewProps) {
  const headingId = useId();
  const { readRide, renameRide, deleteRide } = useCompletedRides();
  const { profile } = useProfile();
  const fallbackFtp = profile.ftp ?? LAST_RESORT_FTP;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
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
  const close = () => setOpen(null);

  return (
    <article className={styles.view} aria-labelledby={`${headingId}-name`}>
      <div className={styles.titleRow}>
        <h1 id={`${headingId}-name`} ref={titleRef} className={styles.title} tabIndex={-1}>
          {name}
        </h1>
        <button
          type="button"
          className={styles.more}
          aria-label="More actions for this ride"
          aria-haspopup="dialog"
          onClick={() => setOpen("actions")}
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
        {detail.segments.length > 0 ? (
          <Segments
            segments={detail.segments}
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

      <Message
        text={
          justSaved === "ended"
            ? "Workout complete"
            : justSaved === "interrupted"
              ? "Ride saved"
              : null
        }
        detail={justSaved === "interrupted" ? "in Completed" : "saved in Completed"}
      />

      {open === "actions" ? (
        <RideActionsSheet
          name={name}
          subtitle={`Completed · ${day}`}
          onRename={() => setOpen("rename")}
          onDelete={() => setOpen("delete")}
          onClose={close}
        />
      ) : null}
      {open === "rename" ? (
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
      {open === "delete" ? (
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

/** The board's line under the table, naming only the columns shown. */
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

interface SegmentsProps {
  segments: Segment[];
  /** Whether heart rate and cadence were recorded: a column only for what was. */
  heartRate: boolean;
  cadence: boolean;
  headingId: string;
}

function Segments({ segments, heartRate, cadence, headingId }: SegmentsProps) {
  const columns = 1 + (heartRate ? 1 : 0) + (cadence ? 1 : 0);
  const missing = (value: number | null) => (value === null ? "—" : value);
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        Segments
      </h2>
      <div role="table" aria-labelledby={headingId} className={styles.table} data-columns={columns}>
        <div role="row" className={`${styles.row} ${styles.headRow}`}>
          <span role="columnheader" className={styles.segmentHead}>
            Segment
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
        {segments.map((segment, index) => (
          // Segments have no identity of their own: the place in the ride tells them apart.
          <div role="row" key={index} className={styles.row}>
            {/* One header cell for the badge and the name, under the "Segment" header. */}
            <span role="rowheader" className={styles.segment}>
              <span className={styles.segmentMark}>
                {segment.kind === "ramp" ? (
                  <span aria-label={segment.rising ? "Ramp up" : "Ramp down"} role="img">
                    <SegmentRampIcon rising={segment.rising} />
                  </span>
                ) : (
                  <ZoneBadge zone={segment.zone} />
                )}
              </span>
              <span className={styles.segmentName}>
                <span className={styles.segmentTitle}>{segment.name}</span>
                <span className={styles.small}>{formatDuration(segment.seconds)}</span>
              </span>
            </span>
            <span role="cell" className={styles.number}>
              <strong className={styles.segmentPower}>
                {segment.averagePower === null ? "—" : `${segment.averagePower} W`}
              </strong>
              <span className={styles.small}>{targetText(segment)}</span>
            </span>
            {heartRate ? (
              <span role="cell" className={`${styles.number} ${styles.quiet}`}>
                {missing(segment.averageHeartRate)}
              </span>
            ) : null}
            {cadence ? (
              <span role="cell" className={`${styles.number} ${styles.quiet}`}>
                {missing(segment.averageCadence)}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <p className={styles.hint}>{segmentsHint(heartRate, cadence)}</p>
    </section>
  );
}
