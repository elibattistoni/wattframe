import { useEffect, useRef } from "react";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { formatDuration, zoneOfWatts } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";
import { CheckIcon } from "../../ui/icons";
import { ZoneFill } from "../../ui/ZoneBadge";
import { BlockChangeEdge } from "./BlockChangeEdge";
import { planPlace, secondsLeft, stepProgress, workoutLeftMs, type PlanRow } from "./planProgress";
import { RideProgressGraph } from "./RideProgressGraph";
import { rideTime } from "./RideSheets";
import { useBlockCountdown } from "./useBlockCountdown";
import { usePlannedRide } from "./usePlannedRide";
import styles from "./PlannedRide.module.css";

interface PlannedRideProps {
  state: EngineState;
  /** Why the ride is on hold, above the rest, when it is. */
  notice: React.ReactNode;
  /** "Target 189 W", or what Resume will apply after the trainer was lost. */
  target: React.ReactNode;
}

/** A measured value, or "—" when it is missing: never 0 for a value that did not come. */
function Measured({ value, unit }: { value: number | null; unit: string }) {
  if (value === null) return <>—</>;
  return (
    <>
      {value}
      <span className={styles.unit}>{unit}</span>
    </>
  );
}

/** No steps before the first read answers: one list for all, so the countdown keeps its timers. */
const NO_ROWS: PlanRow[] = [];

/** A zone's colour, from the design tokens. */
const colour = (zone: ZoneId) => `var(--zone-${zone})`;

/** "12:00 · Z4": a row's length, and the zone of its target for the current one. */
function zoneLabel(row: PlanRow): string {
  return row.zones.start === row.zones.end
    ? `Z${row.zones.start}`
    : `Z${row.zones.start}→Z${row.zones.end}`;
}

/**
 * The Ride view in plan mode (board 3 of "Ride v1", board 5 of "Android v1"), above its
 * buttons: the workout's name and where the ride is in it; the block list, one row for each
 * step, done steps dimmed with a check and the current one marked "NOW" with its progress;
 * the power with the target and its zone; "Block ends in"; heart rate, cadence, the time
 * ridden and the workout left; the workout graph. Before each block change, the countdown
 * pulses the edge of the screen and plays the alert sound (board 19 of "Android v1"), unless
 * "Block change alerts" is off.
 */
export function PlannedRide({ state, notice, target }: PlannedRideProps) {
  const { ftp: profileFtp } = useProfile().profile;
  const ride = usePlannedRide(state, profileFtp);
  const hold = state.state === "hold";
  const ftp = ride?.ftp ?? profileFtp;
  const zone = ftp !== null && state.targetW !== null ? zoneOfWatts(state.targetW, ftp) : null;
  const rows = ride?.rows ?? NO_ROWS;
  const beat = useBlockCountdown(state, rows, useRideSettings().settings.blockAlerts);
  const current = rows.find((row) => row.index === state.stepIndex) ?? null;
  const place = planPlace(rows, state.stepIndex);
  const left = secondsLeft(state.stepRemainingMs);
  const workoutLeft = secondsLeft(workoutLeftMs(state));

  // The list follows the ride: the current step is kept in sight, with the one before it.
  const nowRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const row = nowRow.current;
    const list = row?.parentElement;
    if (!row || !list) return;
    const before = row.previousElementSibling as HTMLElement | null;
    list.scrollTop = Math.max(0, (before ?? row).offsetTop - list.offsetTop);
  }, [state.stepIndex, rows.length]);

  return (
    <>
      <BlockChangeEdge beat={beat} />
      <div className={styles.head}>
        <h2 className={styles.title} tabIndex={-1}>
          {ride?.name ?? "Planned workout"}
        </h2>
        <p className={styles.place}>{place ?? " "}</p>
      </div>

      {notice}

      <div className={styles.body}>
        <ol aria-label="Workout blocks" className={styles.blocks}>
          {rows.map((row) => {
            const done = row.index < state.stepIndex;
            const now = row.index === state.stepIndex;
            const detail = row.round
              ? `${row.name} · ${row.round.number}/${row.round.of}`
              : row.name;
            return (
              <li
                key={row.index}
                ref={now ? nowRow : undefined}
                aria-current={now ? "step" : undefined}
                className={now ? styles.now : done ? styles.done : styles.next}
              >
                <span
                  aria-hidden="true"
                  className={styles.mark}
                  style={{
                    background: `linear-gradient(180deg, ${colour(row.zones.start)}, ${colour(row.zones.end)})`,
                  }}
                />
                <span className={styles.rowText}>
                  {now ? <span className={styles.nowLabel}>NOW</span> : null}
                  <span className={styles.length}>
                    {formatDuration(row.seconds)}
                    {now ? ` · ${zoneLabel(row)}` : null}
                  </span>
                  <span className={styles.detail}>{detail}</span>
                  {now ? (
                    <span aria-hidden="true" className={styles.progress}>
                      <span
                        className={styles.progressFill}
                        style={{
                          width: `${Math.round(stepProgress(state) * 100)}%`,
                          background: colour(row.zones.end),
                        }}
                      />
                    </span>
                  ) : null}
                </span>
                {done ? (
                  <span className={styles.check}>
                    <CheckIcon size={14} />
                    {/* Said, not only drawn: a label on a plain span is not reliably read. */}
                    <span className="visually-hidden">Done</span>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>

        <div className={styles.side}>
          <dl className={styles.big}>
            <dt className={styles.label}>Power</dt>
            <dd className={styles.bigValue}>
              {state.powerW ?? "—"}
              {state.powerW === null ? null : <span className={styles.bigUnit}>W</span>}
            </dd>
            <dd className={styles.target}>
              <span>{target}</span>
              {zone && !hold ? <ZoneFill zone={zone} /> : null}
            </dd>
          </dl>
          <dl className={styles.big}>
            <dt className={styles.label}>{hold ? "Left in block" : "Block ends in"}</dt>
            <dd className={styles.bigValue}>{left === null ? "—" : formatDuration(left)}</dd>
          </dl>
          <dl className={styles.metrics}>
            <div>
              <dt className={styles.label}>Heart rate</dt>
              <dd className={styles.metric}>
                <Measured value={state.heartRateBpm} unit="bpm" />
              </dd>
            </div>
            <div>
              <dt className={styles.label}>Cadence</dt>
              <dd className={styles.metric}>
                <Measured value={state.cadenceRpm} unit="rpm" />
              </dd>
            </div>
            <div>
              <dt className={styles.label}>Elapsed</dt>
              <dd className={styles.metric}>{rideTime(state)}</dd>
            </div>
            <div>
              <dt className={styles.label}>Workout left</dt>
              <dd className={styles.metric}>
                {workoutLeft === null ? "—" : formatDuration(workoutLeft)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {ride ? (
        <div className={styles.graph}>
          <RideProgressGraph
            steps={ride.steps}
            rows={ride.rows}
            ftp={ride.ftp}
            trace={ride.trace}
            traceRevision={ride.traceRevision}
            totalSeconds={(state.totalMs ?? 0) / 1000}
            nowSeconds={state.workoutMs / 1000}
            current={current}
          />
        </div>
      ) : null}
    </>
  );
}
