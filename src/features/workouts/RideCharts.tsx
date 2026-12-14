import type { RideSeries } from "../../domain/rideDetail";
import { zoneRanges } from "../../domain/zones";
import styles from "./RideCharts.module.css";

/**
 * The charts of a completed ride on one time axis, as the Completed workout view boards draw
 * them: power (the actual line over the faded targets), heart rate and cadence. A value
 * that was never recorded gets no chart; the time axis goes under the last chart shown.
 *
 * Every chart is 358 units wide, its plot from x = 34 to 352, as on the boards; the SVG
 * stretches 10 px into each gutter so the axis labels sit near the screen's edge.
 */

const LEFT = 34;
const RIGHT = 352;
/** The room the time axis takes under a chart: its ticks and labels. */
const AXIS = 16;
/**
 * Half of "1440 min" at the labels' 12 px, and a little more: a last time label centred past
 * this x would be cut, so it ends at its tick instead. The ticks are at least 63 units apart,
 * so it still clears the label before it. Change it with the labels' size
 * (RideCharts.module.css, .label).
 */
const LAST_LABEL_FITS = 358 - 28;
/**
 * The least distance between two power labels, in units: a label's digits are about 9 units
 * tall at 12 px. A zone limit closer than this to the label below it is left out.
 */
const LABEL_GAP = 12;

interface RideChartsProps {
  series: RideSeries;
  ftp: number;
  /** What the headings say: the averages, null for a value never recorded. */
  power: { average: number } | null;
  heartRate: { average: number; max: number } | null;
  cadence: { average: number } | null;
  /** Ids for the headings, so each chart is named by its own. */
  idPrefix: string;
}

export function RideCharts({ series, ftp, power, heartRate, cadence, idPrefix }: RideChartsProps) {
  const last = cadence ? "cadence" : heartRate ? "heartRate" : power ? "power" : null;
  const x = (seconds: number) =>
    LEFT + (series.totalSeconds > 0 ? (seconds / series.totalSeconds) * (RIGHT - LEFT) : 0);
  return (
    <>
      {power ? (
        <section aria-labelledby={`${idPrefix}-power`}>
          <div className={styles.head}>
            <h2 id={`${idPrefix}-power`} className={styles.heading}>
              Power
            </h2>
            <span className={styles.legend}>
              <span className={styles.key}>
                <span className={styles.actualKey} aria-hidden="true" />
                Actual
              </span>
              <span className={styles.key}>
                <span className={styles.targetKey} aria-hidden="true" />
                Target
              </span>
            </span>
          </div>
          <PowerChart
            series={series}
            ftp={ftp}
            average={power.average}
            x={x}
            axis={last === "power"}
          />
        </section>
      ) : null}
      {heartRate ? (
        <section aria-labelledby={`${idPrefix}-hr`}>
          <div className={styles.head}>
            <h2 id={`${idPrefix}-hr`} className={styles.heading}>
              Heart rate
            </h2>
            <span className={styles.legend}>
              avg {heartRate.average} · max {heartRate.max} bpm
            </span>
          </div>
          <LineChart
            values={series.heartRateBpm}
            series={series}
            x={x}
            axis={last === "heartRate"}
            line="heartRate"
            label={`Heart rate over time, average ${heartRate.average}, maximum ${heartRate.max} beats per minute.`}
          />
        </section>
      ) : null}
      {cadence ? (
        <section aria-labelledby={`${idPrefix}-cadence`}>
          <div className={styles.head}>
            <h2 id={`${idPrefix}-cadence`} className={styles.heading}>
              Cadence
            </h2>
            <span className={styles.legend}>avg {cadence.average} rpm</span>
          </div>
          <LineChart
            values={series.cadenceRpm}
            series={series}
            x={x}
            axis={last === "cadence"}
            line="cadence"
            label={`Cadence over time, average ${cadence.average} revolutions per minute.`}
          />
        </section>
      ) : null}
    </>
  );
}

/** A line through [points], broken where a value is missing: a gap is never drawn as 0. */
function Lines({
  points,
  className,
}: {
  points: readonly (readonly [number, number] | null)[];
  className: string | undefined;
}) {
  const runs: string[] = [];
  let run: string[] = [];
  for (const point of points) {
    if (point === null) {
      if (run.length > 0) runs.push(run.join(" "));
      run = [];
    } else {
      run.push(`${point[0].toFixed(1)},${point[1].toFixed(1)}`);
    }
  }
  if (run.length > 0) runs.push(run.join(" "));
  return (
    <>
      {runs.map((line, index) =>
        // One second alone in a run is still drawn: a dot as wide as the line.
        line.includes(" ") ? (
          <polyline key={index} points={line} className={className} />
        ) : (
          <polyline key={index} points={`${line} ${line}`} className={className} />
        ),
      )}
    </>
  );
}

/** Minutes between two ticks of the time axis: at most five ticks, on round numbers. */
const TICK_MINUTES = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360];

/**
 * The ticks of the time axis, in seconds: 0, then every so many minutes, 5 ticks at most.
 * Past 30 hours the step is whole hours, so a damaged clock (a ride of 10¹⁵ ms, say) still
 * gets 5 ticks, not one every 6 hours.
 */
export function timeTicks(totalSeconds: number): number[] {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return [0];
  const minutes =
    TICK_MINUTES.find((item) => totalSeconds / (item * 60) <= 5) ??
    Math.ceil(totalSeconds / 5 / 3600) * 60;
  const step = minutes * 60;
  const ticks: number[] = [];
  // At most 5: for a huge clock the step can round to just under a fifth of the total.
  for (let at = 0; (at < totalSeconds || at === 0) && ticks.length < 5; at += step) {
    ticks.push(at);
  }
  return ticks;
}

function TimeAxis({
  base,
  totalSeconds,
  x,
}: {
  base: number;
  totalSeconds: number;
  x: (s: number) => number;
}) {
  const ticks = timeTicks(totalSeconds);
  return (
    <>
      <g className={styles.tick}>
        {ticks.map((at) => (
          <line key={at} x1={x(at)} x2={x(at)} y1={base} y2={base + 4} />
        ))}
      </g>
      <g className={styles.label}>
        {ticks.map((at, index) => {
          const last = index === ticks.length - 1;
          const anchor = index === 0 ? "start" : last && x(at) > LAST_LABEL_FITS ? "end" : "middle";
          return (
            <text key={at} x={x(at)} y={base + 16} textAnchor={anchor}>
              {at / 60}
              {last ? " min" : ""}
            </text>
          );
        })}
      </g>
    </>
  );
}

interface PowerChartProps {
  series: RideSeries;
  ftp: number;
  average: number;
  x: (seconds: number) => number;
  axis: boolean;
}

/** The plot of the power chart: 0 W at y = 176, the top at y = 8. */
const POWER_BASE = 176;
const POWER_TOP = 8;

/**
 * The power labels that can be read, lowest first: going up from "0 W", a limit is kept only
 * [LABEL_GAP] units or more above the last label kept. A sprint stretches the scale and
 * brings the limits close together; the scale itself stays the same.
 */
export function spacedLimits(limits: readonly number[], y: (watts: number) => number): number[] {
  const kept: number[] = [];
  let lastY = y(0);
  for (const watts of limits) {
    if (lastY - y(watts) < LABEL_GAP) continue;
    kept.push(watts);
    lastY = y(watts);
  }
  return kept;
}

function PowerChart({ series, ftp, average, x, axis }: PowerChartProps) {
  const highest = Math.max(
    ftp * 1.32,
    ...series.targets.map((target) => Math.max(target.startW, target.endW) * 1.1),
    ...series.powerW.map((watts) => (watts ?? 0) * 1.05),
  );
  const y = (watts: number) => POWER_BASE - (watts / highest) * (POWER_BASE - POWER_TOP);
  // The limits of Z1 to Z4 as the scale, as on the board; those that fit.
  const limits = spacedLimits(
    zoneRanges(ftp)
      .slice(0, 4)
      .map((range) => range.to)
      .filter((to): to is number => to !== null && y(to) > POWER_TOP + 6),
    y,
  );
  const height = 198 + (axis ? AXIS : 0);
  return (
    <svg
      viewBox={`0 0 358 ${height}`}
      role="img"
      aria-label={`Power: actual power line over the targets of the ride. Average ${average} watts.`}
      className={styles.chart}
    >
      <line x1={LEFT} x2={RIGHT} y1={POWER_BASE} y2={POWER_BASE} className={styles.base} />
      <line x1={LEFT} x2={RIGHT} y1={y(ftp)} y2={y(ftp)} className={styles.ftp} />
      <text x={RIGHT - 2} y={y(ftp) - 3.4} textAnchor="end" className={styles.ftpLabel}>
        FTP
      </text>
      <g className={styles.label} textAnchor="end">
        {limits.map((watts) => (
          <text key={watts} x={30} y={y(watts) + 3}>
            {watts}
          </text>
        ))}
        <text x={30} y={POWER_BASE + 3}>
          0 W
        </text>
      </g>
      <g className={styles.targets}>
        {series.targets.map((target, index) => {
          const from = x(target.from);
          // A hair between two targets, as on the board.
          const to = Math.max(from + 0.5, x(target.to) - 1);
          return target.startW === target.endW ? (
            <rect
              key={index}
              x={from}
              y={y(target.startW)}
              width={to - from}
              height={POWER_BASE - y(target.startW)}
              rx={2}
              data-zone={target.zone.id}
            />
          ) : (
            <polygon
              key={index}
              points={`${from},${POWER_BASE} ${from},${y(target.startW)} ${to},${y(target.endW)} ${to},${POWER_BASE}`}
              data-zone={target.zone.id}
            />
          );
        })}
      </g>
      <Lines
        points={series.powerW.map((watts, index) =>
          watts === null ? null : [x(series.seconds[index] ?? 0), y(watts)],
        )}
        className={styles.powerLine}
      />
      {axis ? <TimeAxis base={POWER_BASE} totalSeconds={series.totalSeconds} x={x} /> : null}
    </svg>
  );
}

/** Round limits around the values, 10 apart at least, for the heart rate and cadence scales. */
export function lineScale(values: readonly (number | null)[]): { low: number; high: number } {
  const present = values.filter((value): value is number => value !== null);
  const min = Math.min(...present);
  const max = Math.max(...present);
  let low = Math.floor((min - 5) / 10) * 10;
  let high = Math.ceil((max + 5) / 10) * 10;
  // Three labels on whole numbers: the middle one needs an even span.
  if ((high - low) % 20 !== 0) high += 10;
  low = Math.max(0, low);
  return { low, high };
}

interface LineChartProps {
  values: readonly (number | null)[];
  series: RideSeries;
  x: (seconds: number) => number;
  axis: boolean;
  line: "heartRate" | "cadence";
  label: string;
}

/** The heart rate or cadence chart: three grid lines at y = 8, 44 and 80, as on the board. */
function LineChart({ values, series, x, axis, line, label }: LineChartProps) {
  const { low, high } = lineScale(values);
  const y = (value: number) => 80 - ((value - low) / (high - low)) * 72;
  const middle = (low + high) / 2;
  return (
    <svg
      viewBox={`0 0 358 ${96 + (axis ? AXIS : 0)}`}
      role="img"
      aria-label={label}
      className={styles.chart}
    >
      <g className={styles.grid}>
        <line x1={LEFT} x2={RIGHT} y1={8} y2={8} />
        <line x1={LEFT} x2={RIGHT} y1={44} y2={44} />
        <line x1={LEFT} x2={RIGHT} y1={80} y2={80} className={styles.base} />
      </g>
      <g className={styles.label} textAnchor="end">
        <text x={30} y={11}>
          {high}
        </text>
        <text x={30} y={47}>
          {middle}
        </text>
        <text x={30} y={83}>
          {low}
        </text>
      </g>
      <Lines
        points={values.map((value, index) =>
          value === null ? null : [x(series.seconds[index] ?? 0), y(value)],
        )}
        className={line === "heartRate" ? styles.heartRateLine : styles.cadenceLine}
      />
      {axis ? <TimeAxis base={80} totalSeconds={series.totalSeconds} x={x} /> : null}
    </svg>
  );
}
