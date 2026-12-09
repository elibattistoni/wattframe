import { useId } from "react";
import { formatDuration, type Block } from "../../domain/workout";
import type { RecordedStep } from "../../platform/engine";
import { BlockShape } from "../builder/BlockShape";
import { yOfPower } from "../builder/graph";
import { PROFILE, profileBoxes, profileTicks, xOfSeconds } from "../workouts/profileGeometry";
import graphStyles from "../builder/WorkoutGraph.module.css";
import { type PlanRow } from "./planProgress";
import styles from "./RideProgressGraph.module.css";

/** Seconds of the workout clock and the power measured then. */
export type PowerPoint = readonly [seconds: number, watts: number];

interface RideProgressGraphProps {
  steps: readonly RecordedStep[];
  rows: readonly PlanRow[];
  ftp: number;
  /** The power ridden, in the order ridden: one point a second. */
  points: readonly PowerPoint[];
  /** The time ridden, in seconds: where the "now" marker stands. */
  nowSeconds: number;
  /** The step being ridden, for the picture's description. */
  current: PlanRow | null;
}

/**
 * A step as the profile draws a block: a steady bar, or a ramp from its start to its end.
 * The kind of ramp only names it; its colours come from its two zones.
 */
function shapeOf(step: RecordedStep, ftp: number): Block {
  const seconds = step.durationMs / 1000;
  if (step.startW === step.endW) return { type: "steady", power: step.startW / ftp, seconds };
  return { type: "warm-up", from: step.startW / ftp, to: step.endW / ftp, seconds };
}

/**
 * The workout graph of the Ride view in plan mode (board 3 of "Ride v1"): the planned
 * steps, the part ridden faded with the line of the power ridden over it, and a white "now"
 * marker with the time ridden above it. It is drawn from the steps the engine recorded, so
 * it shows the workout as it is being ridden, whatever happened to the planned workout.
 */
export function RideProgressGraph({
  steps,
  rows,
  ftp,
  points,
  nowSeconds,
  current,
}: RideProgressGraphProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const shapes = steps.map((step) => shapeOf(step, ftp));
  const total = steps.reduce((sum, step) => sum + step.durationMs / 1000, 0);
  const boxes = profileBoxes(shapes);
  const ticks = profileTicks(total);
  const nowX = xOfSeconds(Math.min(nowSeconds, total), total);
  const line = points
    .map(([seconds, watts]) => {
      const x = xOfSeconds(Math.min(seconds, total), total);
      return `${x.toFixed(1)},${yOfPower(watts / ftp).toFixed(1)}`;
    })
    .join(" ");

  const drawn = boxes.map((box, index) => {
    const row = rows[index];
    return row ? (
      <BlockShape
        // The steps never change during a ride: their place tells them apart.
        key={index}
        block={shapes[index] as Block}
        box={box}
        zones={row.zones}
        base={PROFILE.base}
      />
    ) : null;
  });

  const label =
    `Workout progress: ${formatDuration(Math.floor(nowSeconds))} of ` +
    `${formatDuration(Math.round(total))} done.` +
    (current ? ` Now: ${current.name}, ${formatDuration(current.seconds)}.` : "");

  return (
    <svg
      viewBox={`0 0 ${PROFILE.width} ${PROFILE.height}`}
      width="100%"
      role="img"
      aria-label={label}
      className={`${graphStyles.drawing} ${styles.graph}`}
    >
      <defs>
        <clipPath id={`${id}-done`}>
          <rect x={0} y={0} width={nowX} height={PROFILE.height} />
        </clipPath>
        <clipPath id={`${id}-ahead`}>
          <rect x={nowX} y={0} width={PROFILE.width - nowX} height={PROFILE.height} />
        </clipPath>
      </defs>
      <line
        className={graphStyles.base}
        x1={PROFILE.left}
        x2={PROFILE.right}
        y1={PROFILE.base}
        y2={PROFILE.base}
      />
      <line
        className={graphStyles.ftpLine}
        x1={PROFILE.left}
        x2={PROFILE.right}
        y1={yOfPower(1)}
        y2={yOfPower(1)}
      />
      <g clipPath={`url(#${id}-done)`} className={styles.done}>
        {drawn}
      </g>
      <g clipPath={`url(#${id}-ahead)`}>{drawn}</g>
      {points.length > 1 ? <polyline className={styles.power} points={line} /> : null}
      <line className={styles.now} x1={nowX} x2={nowX} y1={PROFILE.top + 10} y2={PROFILE.base} />
      <circle className={styles.nowDot} cx={nowX} cy={PROFILE.top + 10} r={3} />
      <text
        className={styles.nowTime}
        x={Math.min(Math.max(nowX, PROFILE.left + 12), PROFILE.right - 12)}
        y={PROFILE.top + 4}
        textAnchor="middle"
      >
        {formatDuration(Math.floor(nowSeconds))}
      </text>
      <g className={graphStyles.axisLabel}>
        <text x={PROFILE.left} y={PROFILE.base + 15}>
          0
        </text>
        <text x={PROFILE.right} y={PROFILE.base + 15} textAnchor="end">
          {`${Math.round(total / 60)} min`}
        </text>
      </g>
      <g className={graphStyles.tick}>
        {ticks.map(({ x }) => (
          <line key={x} x1={x} x2={x} y1={PROFILE.base} y2={PROFILE.base + 4} />
        ))}
      </g>
    </svg>
  );
}
