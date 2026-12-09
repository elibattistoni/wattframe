import { useId } from "react";
import { formatDuration } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { RecordedStep } from "../../platform/engine";
import { type PlanRow } from "./planProgress";
import styles from "./RideProgressGraph.module.css";

/** Seconds of the workout clock and the power measured then. */
export type PowerPoint = readonly [seconds: number, watts: number];

/**
 * The geometry of the board's graph (board 3 of "Ride v1"): a drawing 358 wide and 100
 * tall, the plot from x 4 to 354, 0 W at y 84 and the FTP at y 24.8 (dashed). The "now"
 * marker's dot is at y 12, its time above it.
 */
export const PROGRESS = {
  width: 358,
  height: 100,
  left: 4,
  right: 354,
  top: 12,
  base: 84,
  ftp: 24.8,
} as const;

const FTP_HEIGHT = PROGRESS.base - PROGRESS.ftp;
/** A step is never thinner or lower than this, so a short step or 0 W can still be seen. */
const MIN = 1.5;

export function xAt(seconds: number, total: number): number {
  const share = total > 0 ? Math.min(1, Math.max(0, seconds / total)) : 0;
  return PROGRESS.left + share * (PROGRESS.right - PROGRESS.left);
}

/** The y of a power, in watts at an FTP. Anything above the plot stops at its top. */
export function yAt(watts: number, ftp: number): number {
  return Math.min(
    PROGRESS.base - MIN,
    Math.max(PROGRESS.top, PROGRESS.base - (watts / ftp) * FTP_HEIGHT),
  );
}

const colour = (zone: ZoneId) => `var(--zone-${zone})`;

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
 * The workout graph of the Ride view in plan mode: the planned steps in their zones' colours
 * (a ramp is a slope whose colour goes from its start zone to its end zone), the part
 * ridden faded with the line of the power ridden over it, and a white "now" marker with the
 * time ridden above it. It is drawn from the steps the engine recorded, so it shows the
 * workout as it is being ridden, whatever happened to the planned workout since.
 */
export function RideProgressGraph({
  steps,
  rows,
  ftp,
  points,
  nowSeconds,
  current,
}: RideProgressGraphProps) {
  // An id that is safe in `url(#…)`: React's ids hold characters a URL reference does not.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const total = steps.reduce((sum, step) => sum + step.durationMs / 1000, 0);
  const nowX = xAt(nowSeconds, total);

  const gradients: React.ReactNode[] = [];
  const shapes = steps.map((step, index) => {
    const row = rows[index];
    const start = step.startMs / 1000;
    const x = xAt(start, total);
    // One unit less than its time, so two steps of one zone do not run together.
    const end = Math.max(x + MIN, xAt(start + step.durationMs / 1000, total) - 1);
    const zones = row?.zones ?? { start: 1, end: 1 };
    if (step.startW === step.endW) {
      const y = yAt(step.startW, ftp);
      return (
        <rect
          key={index}
          x={x}
          y={y}
          width={end - x}
          height={PROGRESS.base - y}
          rx={1}
          style={{ fill: colour(zones.start) }}
        />
      );
    }
    const gradient = `${id}-ramp-${index}`;
    gradients.push(
      <linearGradient key={gradient} id={gradient} x1="0" x2="1">
        <stop offset="0" style={{ stopColor: colour(zones.start) }} />
        <stop offset="1" style={{ stopColor: colour(zones.end) }} />
      </linearGradient>,
    );
    const yStart = yAt(step.startW, ftp);
    const yEnd = yAt(step.endW, ftp);
    return (
      <polygon
        key={index}
        points={`${x},${PROGRESS.base} ${x},${yStart} ${end},${yEnd} ${end},${PROGRESS.base}`}
        fill={`url(#${gradient})`}
      />
    );
  });

  const line = points
    .map(([seconds, watts]) => `${xAt(seconds, total).toFixed(1)},${yAt(watts, ftp).toFixed(1)}`)
    .join(" ");

  const label =
    `Workout progress: ${formatDuration(Math.floor(nowSeconds))} of ` +
    `${formatDuration(Math.round(total))} done.` +
    (current ? ` Now: ${current.name}, ${formatDuration(current.seconds)}.` : "");

  return (
    <svg
      viewBox={`0 0 ${PROGRESS.width} ${PROGRESS.height}`}
      width="100%"
      role="img"
      aria-label={label}
      className={styles.graph}
    >
      <defs>
        {gradients}
        <clipPath id={`${id}-done`}>
          <rect x={0} y={0} width={nowX} height={PROGRESS.height} />
        </clipPath>
        <clipPath id={`${id}-ahead`}>
          <rect x={nowX} y={0} width={PROGRESS.width - nowX} height={PROGRESS.height} />
        </clipPath>
      </defs>
      <line
        className={styles.base}
        x1={PROGRESS.left}
        x2={PROGRESS.right}
        y1={PROGRESS.base}
        y2={PROGRESS.base}
      />
      <line
        className={styles.ftp}
        x1={PROGRESS.left}
        x2={PROGRESS.right}
        y1={PROGRESS.ftp}
        y2={PROGRESS.ftp}
      />
      <g clipPath={`url(#${id}-done)`} className={styles.done}>
        {shapes}
      </g>
      <g clipPath={`url(#${id}-ahead)`}>{shapes}</g>
      {points.length > 1 ? <polyline className={styles.power} points={line} /> : null}
      <line className={styles.now} x1={nowX} x2={nowX} y1={PROGRESS.top} y2={PROGRESS.base} />
      <circle className={styles.nowDot} cx={nowX} cy={PROGRESS.top} r={3} />
      <text
        className={styles.nowTime}
        // Kept inside the drawing at either end.
        x={Math.min(Math.max(nowX, PROGRESS.left + 12), PROGRESS.right - 12)}
        y={PROGRESS.top - 4}
        textAnchor="middle"
      >
        {formatDuration(Math.floor(nowSeconds))}
      </text>
      <g className={styles.axis}>
        <text x={PROGRESS.left} y={97}>
          0
        </text>
        <text x={PROGRESS.right} y={97} textAnchor="end">
          {`${Math.round(total / 60)} min`}
        </text>
      </g>
    </svg>
  );
}
