import { useId, useMemo } from "react";
import { formatDuration } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { RecordedStep } from "../../platform/engine";
import { type PlanRow } from "./planProgress";
import type { PowerTrace } from "./powerTrace";
import styles from "./RideProgressGraph.module.css";

/**
 * The geometry of the board's graph (board 3 of "Ride v1"): a drawing 358 wide and 100
 * tall, the plot from x 4 to 354, 0 W at y 84 and the FTP at y 24.8 (dashed). The "now"
 * marker starts at y 14, with no dot, and its time stands above it (WF-66: "Ride v2").
 */
export const PROGRESS = {
  width: 358,
  height: 100,
  left: 4,
  right: 354,
  top: 12,
  /** Where the "now" line starts: lower than the plot's top, so its time has room above. */
  nowTop: 14,
  base: 84,
  ftp: 24.8,
} as const;

const FTP_HEIGHT = PROGRESS.base - PROGRESS.ftp;
/** Half the width of the longest marker time ("1:09:58"), and a little more. */
const NOW_TIME_HALF = 28;

/**
 * Where the marker's time goes: centred over the marker, or lined up with the end of the
 * drawing when the marker is near it, so that a long time stays inside the drawing.
 */
function nowTimePlace(x: number): { x: number; textAnchor: "start" | "middle" | "end" } {
  if (x < PROGRESS.left + NOW_TIME_HALF) return { x: PROGRESS.left, textAnchor: "start" };
  if (x > PROGRESS.right - NOW_TIME_HALF) return { x: PROGRESS.right, textAnchor: "end" };
  return { x, textAnchor: "middle" };
}
/** A step is never lower than this, so 0 W can still be seen. */
const MIN = 1.5;
/** The plot's width in columns: the power line gets a lowest and a highest value for each. */
const COLUMNS = PROGRESS.right - PROGRESS.left;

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
  /** The power ridden, one value a second of the workout clock. */
  trace: PowerTrace;
  /** Goes up whenever the trace changes: the line is drawn again only then. */
  traceRevision: number;
  /**
   * The workout's length, in seconds, as the engine rides it (`totalMs`): the time axis, so
   * the plot stays right even if a step could not be written to the recording. 0 uses the
   * recorded steps.
   */
  totalSeconds: number;
  /** The time ridden, in seconds: where the "now" marker stands. */
  nowSeconds: number;
  /** The step being ridden, for the picture's description. */
  current: PlanRow | null;
}

/**
 * The workout graph of the Ride view in plan mode: the planned steps in their zones' colours
 * (a ramp is a slope whose colour goes from its start zone to its end zone), the part
 * ridden faded with the line of the power ridden over it, and a white "now" line with the
 * time ridden above it. It is drawn from the steps the engine recorded, so it shows the
 * workout as it is being ridden, whatever happened to the planned workout since.
 */
export function RideProgressGraph({
  steps,
  rows,
  ftp,
  trace,
  traceRevision,
  totalSeconds,
  nowSeconds,
  current,
}: RideProgressGraphProps) {
  // An id that is safe in `url(#…)`: React's ids hold characters a URL reference does not.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const total =
    totalSeconds > 0 ? totalSeconds : steps.reduce((sum, step) => sum + step.durationMs / 1000, 0);
  const nowX = xAt(nowSeconds, total);

  // The steps change only when the ride does: they are drawn once, not every second.
  const { gradients, shapes } = useMemo(
    () => stepShapes(steps, rows, ftp, total, id),
    [steps, rows, ftp, total, id],
  );
  // The line, only as fine as the plot: one path, a stretch for each run of measured
  // seconds; a stretch of one second is a short dash, so it can still be seen.
  const line = useMemo(
    () =>
      traceRevision > 0
        ? trace
            .outline(total, COLUMNS)
            .map((stretch) => {
              const [head, ...rest] = stretch.map(
                ([seconds, watts]) =>
                  `${xAt(seconds, total).toFixed(1)},${yAt(watts, ftp).toFixed(1)}`,
              );
              return rest.length > 0 ? `M${head} L${rest.join(" ")}` : `M${head} h0.6`;
            })
            .join(" ")
        : "",
    [trace, traceRevision, total, ftp],
  );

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
      {line ? <path className={styles.power} d={line} /> : null}
      <line className={styles.now} x1={nowX} x2={nowX} y1={PROGRESS.nowTop} y2={PROGRESS.base} />
      <text className={styles.nowTime} {...nowTimePlace(nowX)} y={PROGRESS.top - 4}>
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

/**
 * The shape of each step: a bar, or a slope whose colour goes from its start zone to its end
 * zone. A shape never reaches past its own time, so a short step in a long workout is thin
 * rather than drawn over the next ones; the gap between two shapes shrinks with them.
 */
function stepShapes(
  steps: readonly RecordedStep[],
  rows: readonly PlanRow[],
  ftp: number,
  total: number,
  id: string,
): { gradients: React.ReactNode[]; shapes: React.ReactNode[] } {
  const gradients: React.ReactNode[] = [];
  const shapes = steps.map((step, index) => {
    const row = rows[index];
    const start = step.startMs / 1000;
    const x = xAt(start, total);
    const until = xAt(start + step.durationMs / 1000, total);
    // A gap of one unit, or a quarter of a narrow step, so two steps of one zone stay apart.
    const end = until - Math.min(1, (until - x) / 4);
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
          rx={end - x >= 2 ? 1 : 0}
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
  return { gradients, shapes };
}
