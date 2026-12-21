import { useLayoutEffect, useRef, useState } from "react";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { shownRideMetrics, type RideMetricId } from "../../domain/rideMetrics";
import { formatDuration, zoneOfWatts } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { EngineState } from "../../platform/engine";
import { ZoneBadge, ZoneTag } from "../../ui/ZoneBadge";
import { cadenceUnavailable } from "../devices/deviceStatus";
import { BlockChangeEdge } from "./BlockChangeEdge";
import { NextBlocks } from "./NextBlocks";
import {
  planPlace,
  rowDetail,
  secondsLeft,
  stepProgress,
  workoutLeftMs,
  zoneLabel,
  type PlanRow,
} from "./planProgress";
import type { PowerTrace } from "./powerTrace";
import { RideProgressGraph } from "./RideProgressGraph";
import { SoFarList, SoFarRamp, type SoFarRow } from "./RideSoFar";
import { zoneById } from "./rideChoices";
import { rideTime } from "./rideTexts";
import { ShownWhileRidingButton } from "./ShownWhileRidingSheet";
import { useBlockCountdown } from "./useBlockCountdown";
import { usePlannedRide } from "./usePlannedRide";
import { useMediaQuery, useScreenRoom } from "./useMediaQuery";
import styles from "./PlannedRide.module.css";

/**
 * The room under 700 px high, Android's bars left out (the design's is 728), and more at a
 * larger text size: smaller numbers and gaps, and the graph goes below Pause.
 */
const LOW_PX = 700;
/** Narrower than the design's 360 px. */
const NARROW = "(max-width: 359px)";
/** How many values stay above Pause on a phone both low and narrow (320 × 568). */
const VALUES_ON_SMALL = 2;

interface PlannedRideProps {
  state: EngineState;
  /** The notices' place, above the rest: why the ride is on hold, or a lost strap. */
  notice: React.ReactNode;
  /**
   * The graph gives its room to a notice: false while one shows, on every phone, so a
   * refused Resume and End and save have their place too at 360 × 728.
   */
  showGraph: boolean;
  /** "Target 189 W", or what Resume will apply after the trainer was lost. */
  target: React.ReactNode;
  /** The energy the view has added up (`rideTotals`), or null before there is any. */
  energyKj: number | null;
  /** Opens "Shown while riding"; null while the ride is not running (the icon is disabled). */
  onChooseShown: (() => void) | null;
  /** The ride's section: it fills the first screen, with Pause at its bottom. */
  className?: string;
  /** Pause, or Resume and End and save: at the bottom of the first screen. */
  actions: React.ReactNode;
  /** The ride's sheets. */
  sheets: React.ReactNode;
  /** Moves the focus to Pause (or Resume): the Next row that had it is gone. */
  focusMain: () => void;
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

/**
 * The Ride view in plan mode (direction B · Strip of "Ride v2", WF-65; it replaced board 3
 * of "Ride v1"). On the first screen, top to bottom: the workout's name and where the ride
 * is in it; the power with the target and its zone; the NOW band (the current block, its
 * countdown and progress); the values chosen in "Shown while riding"; "Next", the blocks
 * still to come in a row that scrolls sideways (none on the last block); the workout graph;
 * Pause. Below Pause, reached by scrolling: the values and the graph that did not fit a
 * smaller phone, then "Completed blocks". Before each block change the countdown pulses
 * the edge of the screen and plays the alert sound, unless "Block change alerts" is off.
 */
export function PlannedRide({
  state,
  notice,
  showGraph,
  target,
  energyKj,
  onChooseShown,
  className,
  actions,
  sheets,
  focusMain,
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
  const next = rows.filter((row) => row.index > state.stepIndex);
  const done = rows.filter((row) => row.index < state.stepIndex);
  const place = planPlace(rows, state.stepIndex);
  const left = secondsLeft(state.stepRemainingMs);
  const workoutLeft = secondsLeft(workoutLeftMs(state));
  const { low, textScale } = useScreenRoom(LOW_PX);
  const narrow = useMediaQuery(NARROW);

  // The band's content rises into place at a block change, not when the view opens.
  const [firstStep] = useState(state.stepIndex);

  /** The value of a chosen metric, with its short label. */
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
  const values = shownRideMetrics(planMetrics, cadenceUnavailable(state));
  // On a phone both low and narrow (320 × 568) only the first two stay above Pause.
  const valuesAbove = low && narrow ? values.slice(0, VALUES_ON_SMALL) : values;
  const valuesBelow = values.slice(valuesAbove.length);
  const valueList = (ids: readonly RideMetricId[], below = false) =>
    ids.length === 0 ? null : (
      <dl className={below ? styles.valuesBelow : styles.values}>
        {ids.map((id) => {
          const shown = metric(id);
          return shown ? (
            <div key={id}>
              <dt className={styles.label}>{shown.label}</dt>
              <dd className={styles.value}>{shown.value}</dd>
            </div>
          ) : null;
        })}
      </dl>
    );

  const graph =
    ride && showGraph ? (
      <div className={low ? styles.graphBelow : styles.graph}>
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
    ) : null;

  const completed = ride ? completedRows(done, ride.trace) : [];

  // On the last block, or on hold, the Next row goes. If it had the focus, the focus would be
  // lost with it: it goes to Pause (or Resume) instead. The browser says nothing when a
  // focused element is removed, so where the focus was is kept as it moves.
  const showNext = next.length > 0 && !hold;
  const focusInNext = useRef(false);
  useLayoutEffect(() => {
    if (showNext || !focusInNext.current) return;
    focusInNext.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) focusMain();
  }, [showNext, focusMain]);

  return (
    <>
      <section
        className={className}
        data-low={low || undefined}
        style={{ "--text-scale": textScale } as React.CSSProperties}
      >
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

        <div className={styles.powerRow}>
          <dl className={styles.power}>
            <dt className={styles.label}>Power</dt>
            <dd className={styles.powerValue}>
              {state.powerW ?? "—"}
              {state.powerW === null ? null : <span className={styles.powerUnit}>W</span>}
            </dd>
          </dl>
          <div className={styles.aside}>
            <p className={styles.target}>{target}</p>
            {zone && !hold ? <ZoneTag zone={zone} /> : null}
          </div>
        </div>

        <div className={styles.band} aria-current="step">
          <span
            aria-hidden="true"
            className={styles.bandMark}
            style={
              current
                ? {
                    background: `linear-gradient(180deg, ${colour(current.zones.start)}, ${colour(current.zones.end)})`,
                  }
                : undefined
            }
          />
          <div className={styles.bandMain}>
            <div
              key={state.stepIndex}
              className={styles.bandContent}
              data-enter={state.stepIndex !== firstStep || undefined}
            >
              <p className={styles.bandText}>
                <span className={styles.bandSmall}>NOW</span>
                <span className={styles.bandLength}>
                  {current ? `${formatDuration(current.seconds)} · ${zoneLabel(current)}` : " "}
                </span>
                <span className={styles.bandDetail}>{current ? rowDetail(current) : " "}</span>
              </p>
              <dl className={styles.countdown}>
                <dt className={styles.countdownLabel}>
                  {hold ? "Left in block" : "Block ends in"}
                </dt>
                <dd className={styles.countdownValue}>
                  {left === null ? "—" : formatDuration(left)}
                </dd>
              </dl>
            </div>
            <span aria-hidden="true" className={styles.progress}>
              <span
                className={styles.progressFill}
                style={{
                  width: `${Math.round(stepProgress(state) * 100)}%`,
                  background: current ? colour(current.zones.end) : undefined,
                }}
              />
            </span>
          </div>
        </div>

        {valueList(valuesAbove)}

        {/*
         * On the last block there is nothing next: the free height goes above Pause. On hold
         * the ride stands still, and the row gives its room to the hold's notice, Resume and
         * End and save, as the graph does: at 360 × 728 they fit without scrolling.
         */}
        {showNext ? (
          <NextBlocks rows={next} stepIndex={state.stepIndex} focused={focusInNext} />
        ) : null}

        {low ? null : graph}

        <div className={styles.fill} />
        {actions}
        {sheets}
      </section>

      {valuesBelow.length > 0 || (low && graph) || completed.length > 0 ? (
        <div className={styles.below}>
          {valueList(valuesBelow, true)}
          {low ? graph : null}
          <SoFarList title="Completed blocks" rows={completed} />
        </div>
      ) : null}
    </>
  );
}

/**
 * "Completed blocks": the blocks ridden, newest first, as the free ride lists its segments.
 * The name is what was planned ("189 W · 1/3", "Warm-up"); the power is the average of the
 * power ridden in it, which the view already keeps for the graph, or a ramp's watts.
 */
function completedRows(done: readonly PlanRow[], trace: PowerTrace): SoFarRow[] {
  return done
    .map((row) => {
      const startSecond = row.startSeconds;
      const average = trace.average(startSecond, startSecond + row.seconds);
      return {
        key: row.index,
        mark: row.ramp ? (
          <SoFarRamp rising={row.watts.end >= row.watts.start} />
        ) : (
          <ZoneBadge zone={zoneById(row.zones.start)} />
        ),
        name: rowDetail(row),
        seconds: row.seconds,
        power: row.ramp
          ? `${row.watts.start}→${row.watts.end} W`
          : average === null
            ? "avg —"
            : `avg ${average} W`,
      };
    })
    .reverse();
}
