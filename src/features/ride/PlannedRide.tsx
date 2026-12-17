import { useEffect, useRef } from "react";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { shownRideMetrics, type RideMetricId } from "../../domain/rideMetrics";
import { formatDuration, zoneOfWatts } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";
import { CheckIcon } from "../../ui/icons";
import { ZoneFill } from "../../ui/ZoneBadge";
import { cadenceUnavailable } from "../devices/deviceStatus";
import { BlockChangeEdge } from "./BlockChangeEdge";
import { planPlace, secondsLeft, stepProgress, workoutLeftMs, type PlanRow } from "./planProgress";
import { RideProgressGraph } from "./RideProgressGraph";
import { rideTime } from "./rideTexts";
import { ShownWhileRidingButton } from "./ShownWhileRidingSheet";
import { useBlockCountdown } from "./useBlockCountdown";
import { usePlannedRide } from "./usePlannedRide";
import styles from "./PlannedRide.module.css";

interface PlannedRideProps {
  state: EngineState;
  /** The notices' place, above the rest: why the ride is on hold, or a lost strap. */
  notice: React.ReactNode;
  /**
   * The graph gives its room to a notice: false while one shows, on every phone. The numbers
   * then move closer together, so a refused Resume has its line too at 360 × 728.
   */
  showGraph: boolean;
  /** "Target 189 W", or what Resume will apply after the trainer was lost. */
  target: React.ReactNode;
  /** The energy the view has added up (`rideTotals`), or null before there is any. */
  energyKj: number | null;
  /** Opens "Shown while riding"; null while the ride is not running (the icon is disabled). */
  onChooseShown: (() => void) | null;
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
 * the power with the target and its zone; "Block ends in"; the values the rider chose in
 * "Shown while riding" (the sliders icon; until then heart rate, cadence, the time ridden
 * and the workout left); the workout graph. Before each block change, the countdown
 * pulses the edge of the screen and plays the alert sound (board 19 of "Android v1"), unless
 * "Block change alerts" is off.
 */
export function PlannedRide({
  state,
  notice,
  showGraph,
  target,
  energyKj,
  onChooseShown,
}: PlannedRideProps) {
  const { ftp: profileFtp } = useProfile().profile;
  const { blockAlerts, planMetrics } = useRideSettings().settings;
  const ride = usePlannedRide(state, profileFtp);
  const hold = state.state === "hold";
  const ftp = ride?.ftp ?? profileFtp;
  const zone = ftp !== null && state.targetW !== null ? zoneOfWatts(state.targetW, ftp) : null;
  const rows = ride?.rows ?? NO_ROWS;
  const beat = useBlockCountdown(state, rows, blockAlerts);
  const current = rows.find((row) => row.index === state.stepIndex) ?? null;
  const place = planPlace(rows, state.stepIndex);
  const left = secondsLeft(state.stepRemainingMs);
  const workoutLeft = secondsLeft(workoutLeftMs(state));

  /** The value of a chosen metric, as board 3 shows it, with its short label. */
  const metric = (id: RideMetricId): { label: string; value: React.ReactNode } | null => {
    switch (id) {
      case "heartRate":
        return { label: "Heart rate", value: <Measured value={state.heartRateBpm} unit="bpm" /> };
      case "cadence":
        return {
          label: "Cadence",
          value: (
            <Measured
              value={state.cadenceRpm === null ? null : Math.round(state.cadenceRpm)}
              unit="rpm"
            />
          ),
        };
      case "elapsed":
        return { label: "Elapsed", value: rideTime(state) };
      case "energy":
        return { label: "Energy", value: <Measured value={energyKj} unit="kJ" /> };
      case "workoutLeft":
        return {
          label: "Workout left",
          value: workoutLeft === null ? "—" : formatDuration(workoutLeft),
        };
      case "timeInBlock":
        return {
          label: "In block",
          // The engine's own clock: it does not wait for the recording to be read.
          value: formatDuration(Math.floor(state.stepElapsedMs / 1000)),
        };
      default:
        // Free-ride values (Average power in zone) are never in a planned ride's list.
        return null;
    }
  };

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
        <ShownWhileRidingButton
          className={styles.sliders}
          disabled={onChooseShown === null}
          onClick={() => onChooseShown?.()}
        />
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

        <div className={styles.side} data-tight={!showGraph || undefined}>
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
            {shownRideMetrics(planMetrics, cadenceUnavailable(state)).map((id) => {
              const shown = metric(id);
              return shown ? (
                <div key={id}>
                  <dt className={styles.label}>{shown.label}</dt>
                  <dd className={styles.metric}>{shown.value}</dd>
                </div>
              ) : null;
            })}
          </dl>
        </div>
      </div>

      {ride && showGraph ? (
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
