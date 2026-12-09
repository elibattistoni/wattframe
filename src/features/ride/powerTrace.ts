import type { RecordedRows } from "../../platform/engine";

/** Seconds of the workout clock and the power measured then. */
export type PowerPoint = readonly [seconds: number, watts: number];

/** A live state may come a second late or skip one; more than this is seconds not seen. */
const SKIP_SECONDS = 2;

/**
 * The power ridden in a planned ride, one value a second of the workout clock (which stands
 * still while paused or on hold), for the graph's line. Missing power is kept as missing,
 * never as 0, so the line breaks there.
 *
 * Seconds come in order: the recording's when it is read, then each live state's. Adding
 * one keeps what is there, so a long ride is never copied or sorted again. Android may
 * pause the view (a locked phone) and drop states: a jump of more than 2 s says so, and the
 * caller reads the recording again to fill what was really measured.
 */
export class PowerTrace {
  private seconds: number[] = [];
  private watts: (number | null)[] = [];

  /** How many seconds it holds: changes whenever it does. */
  get length(): number {
    return this.seconds.length;
  }

  /** The last second it holds, or -1. */
  get last(): number {
    return this.seconds[this.seconds.length - 1] ?? -1;
  }

  /**
   * Adds the power of a second after the last one held. Returns true when seconds were
   * skipped since the last one: the recording should be read again. A second already held
   * changes nothing, so calling it twice for one state is harmless.
   */
  add(second: number, watts: number | null): boolean {
    const last = this.last;
    if (second <= last) return false;
    this.seconds.push(second);
    this.watts.push(watts);
    return last >= 0 && second - last > SKIP_SECONDS;
  }

  /**
   * Takes the ridden seconds of a recording: they replace what it held up to the last of
   * them, and what came live after that is kept.
   */
  load(rows: RecordedRows): void {
    const seconds: number[] = [];
    const watts: (number | null)[] = [];
    rows.state.forEach((state, index) => {
      const at = rows.workoutMs[index];
      if (state !== "running" || at === undefined) return;
      const second = Math.floor(at / 1000);
      // One value a second: the first row of a second wins, as the live view would show it.
      if (second <= (seconds[seconds.length - 1] ?? -1)) return;
      seconds.push(second);
      watts.push(rows.powerW[index] ?? null);
    });
    const recordedLast = seconds[seconds.length - 1] ?? -1;
    this.seconds.forEach((second, index) => {
      if (second <= recordedLast) return;
      seconds.push(second);
      watts.push(this.watts[index] ?? null);
    });
    this.seconds = seconds;
    this.watts = watts;
  }

  /**
   * The line to draw over a plot `columns` wide for a workout of `total` seconds: the
   * lowest and the highest power of each column, in the order ridden, so a peak is never
   * averaged away. A column without any measured power, or a gap of more than 2 s between
   * two measured seconds, ends a stretch: the line is drawn as separate stretches.
   */
  outline(total: number, columns: number): PowerPoint[][] {
    const stretches: PowerPoint[][] = [];
    if (total <= 0 || columns <= 0) return stretches;
    const width = total / columns;
    let stretch: PowerPoint[] = [];
    let column = -1;
    let low: PowerPoint | null = null;
    let high: PowerPoint | null = null;
    let lastMeasured = -Infinity;
    const flushColumn = () => {
      if (low && high) {
        if (low === high) stretch.push(low);
        else stretch.push(...(low[0] <= high[0] ? [low, high] : [high, low]));
      }
      low = null;
      high = null;
    };
    const endStretch = () => {
      flushColumn();
      if (stretch.length > 0) stretches.push(stretch);
      stretch = [];
    };
    this.seconds.forEach((second, index) => {
      const watts = this.watts[index];
      if (watts === null || watts === undefined) return;
      if (second - lastMeasured > SKIP_SECONDS) endStretch();
      lastMeasured = second;
      const at = Math.min(columns - 1, Math.floor(second / width));
      if (at !== column) {
        flushColumn();
        column = at;
      }
      const point: PowerPoint = [second, watts];
      if (!low || watts < low[1]) low = point;
      if (!high || watts > high[1]) high = point;
    });
    endStretch();
    return stretches;
  }
}
