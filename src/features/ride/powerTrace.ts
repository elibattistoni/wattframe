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
 * pause the view (a locked phone) and drop states: a jump of more than 2 s says so
 * (`wantsRead`), and the caller reads the recording again to fill what was really measured.
 */
export class PowerTrace {
  private seconds: number[] = [];
  private watts: (number | null)[] = [];
  private changes = 0;
  private skipped = false;

  /** Goes up at every change, a value replaced included: a drawing of it is kept until then. */
  get revision(): number {
    return this.changes;
  }

  /** The last second it holds, or -1. */
  get last(): number {
    return this.seconds[this.seconds.length - 1] ?? -1;
  }

  /**
   * True when live seconds were skipped since the recording was last asked for. It stays
   * true until the next read is asked for (`reading`), so a jump seen while a read is on its
   * way still asks for one more.
   */
  get wantsRead(): boolean {
    return this.skipped;
  }

  /** A read of the recording is being asked for: the seconds skipped until now are in it. */
  reading(): void {
    this.skipped = false;
  }

  /**
   * Adds the power of a second after the last one held, or fills the last one if it had no
   * power yet. A second already held otherwise changes nothing, so calling it twice for one
   * state is harmless.
   */
  add(second: number, watts: number | null): void {
    const last = this.last;
    if (second === last) {
      if (watts !== null && this.watts[this.watts.length - 1] === null) {
        this.watts[this.watts.length - 1] = watts;
        this.changes++;
      }
      return;
    }
    if (second < last) return;
    if (last >= 0 && second - last > SKIP_SECONDS) this.skipped = true;
    this.seconds.push(second);
    this.watts.push(watts);
    this.changes++;
  }

  /**
   * The average power of the seconds held from [from] up to [to] (not included), rounded to
   * whole watts; null when none of them has a power.
   */
  average(from: number, to: number): number | null {
    // The first second at or after [from]: the seconds are in order.
    let low = 0;
    let high = this.seconds.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.seconds[middle] ?? Infinity) < from) low = middle + 1;
      else high = middle;
    }
    let sum = 0;
    let count = 0;
    for (let index = low; index < this.seconds.length; index++) {
      if ((this.seconds[index] ?? Infinity) >= to) break;
      const watts = this.watts[index];
      if (watts === null || watts === undefined) continue;
      sum += watts;
      count++;
    }
    return count > 0 ? Math.round(sum / count) : null;
  }

  /**
   * Takes the ridden seconds of a recording, merged with what it held, second by second:
   * the recorded power where there is one, otherwise the power the view measured live. A
   * value seen is never lost to a recording that misses it.
   */
  load(rows: RecordedRows): void {
    const recordedSeconds: number[] = [];
    const recordedWatts: (number | null)[] = [];
    rows.state.forEach((state, index) => {
      const at = rows.workoutMs[index];
      if (state !== "running" || at === undefined) return;
      const second = Math.floor(at / 1000);
      const watts = rows.powerW[index] ?? null;
      const last = recordedSeconds.length - 1;
      if (second < (recordedSeconds[last] ?? -1)) return;
      // One value a second: the first row of a second with power.
      if (second === recordedSeconds[last]) {
        if (recordedWatts[last] === null) recordedWatts[last] = watts;
        return;
      }
      recordedSeconds.push(second);
      recordedWatts.push(watts);
    });

    const seconds: number[] = [];
    const watts: (number | null)[] = [];
    let r = 0;
    let l = 0;
    while (r < recordedSeconds.length || l < this.seconds.length) {
      const recorded = recordedSeconds[r] ?? Infinity;
      const live = this.seconds[l] ?? Infinity;
      const second = Math.min(recorded, live);
      const fromRecording = recorded === second ? (recordedWatts[r++] ?? null) : null;
      const fromLive = live === second ? (this.watts[l++] ?? null) : null;
      seconds.push(second);
      watts.push(fromRecording ?? fromLive);
    }
    this.seconds = seconds;
    this.watts = watts;
    this.changes++;
  }

  /**
   * The line to draw over a plot `columns` wide for a workout of `total` seconds, as
   * stretches of points: the lowest and the highest power of each column, in the order
   * ridden, so a peak is never averaged away, and the first and last second of each
   * stretch. A stretch ends where seconds without power are wider than a column (a narrower
   * gap could not be seen) and wider than 2 s. Each column belongs to one stretch at most,
   * so the line has at most four points a column, however patchy the power.
   */
  outline(total: number, columns: number): PowerPoint[][] {
    const stretches: PowerPoint[][] = [];
    if (total <= 0 || columns <= 0) return stretches;
    const width = total / columns;
    const gap = Math.max(SKIP_SECONDS, width);
    let stretch: PowerPoint[] = [];
    let first: PowerPoint | null = null;
    let previous: PowerPoint | null = null;
    let column = -1;
    let low: PowerPoint | null = null;
    let high: PowerPoint | null = null;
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
      if (first && previous) {
        // Its ends always count, so equal power over a column is still a line.
        if (stretch[0] !== first) stretch.unshift(first);
        if (stretch[stretch.length - 1] !== previous) stretch.push(previous);
        stretches.push(stretch);
      }
      stretch = [];
      first = null;
      column = -1;
    };
    this.seconds.forEach((second, index) => {
      const watts = this.watts[index];
      // A second past the plot has no column of its own: it is left out, not piled up.
      if (watts === null || watts === undefined || second > total) return;
      if (previous && second - previous[0] > gap) endStretch();
      const point: PowerPoint = [second, watts];
      first ??= point;
      previous = point;
      const at = Math.min(columns - 1, Math.floor(second / width));
      if (at !== column) {
        flushColumn();
        column = at;
      }
      if (!low || watts < low[1]) low = point;
      if (!high || watts > high[1]) high = point;
    });
    endStretch();
    return stretches;
  }
}
