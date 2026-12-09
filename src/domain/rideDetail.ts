import type { RecordedRide, RecordedRows, RecordedStep } from "../platform/engine";
import { categoryOf, type Category } from "./category";
import { rideSecondsInZones, threeSecondPower } from "./rideSummary";
import { wholePercents } from "./timeInZones";
import { zoneOfWatts } from "./workout";
import { ZONES, zoneOfLabel, type Zone } from "./zones";

/**
 * What the Completed workout view shows of a recorded ride, worked out from its recording.
 *
 * Only the seconds ridden count: a row whose state is "running". Paused and held seconds
 * are left out of every number and of the charts, whose time axis is the workout clock.
 * A value the trainer or the heart rate monitor did not send is missing, never 0: a
 * number that was never recorded is null, and the view shows no tile and no chart for it.
 */
export interface RideDetail {
  /** The FTP the ride's zones are worked out at: the ride's own, or the rider's now. */
  ftp: number;
  /** Null when no power was recorded: there is nothing to tell the category from. */
  category: Category | null;
  /** Time ridden: the workout clock at the end. */
  seconds: number;
  power: { average: number; max: number } | null;
  heartRate: { average: number; max: number } | null;
  cadence: { average: number } | null;
  /** Work in whole kilojoules: the sum of the power of each second ridden. */
  workKj: number | null;
  segments: Segment[];
  /** Time in each zone of 3-second power, in zone order, only the zones ridden in. */
  zones: RideZoneTime[];
  /** The seconds ridden, as the charts draw them. */
  series: RideSeries;
}

export interface RideZoneTime {
  zone: Zone;
  seconds: number;
  /** A whole percent; the percents of a ride add up to 100. */
  percent: number;
}

/**
 * One stretch of the ride at one kind of target: in free mode, a zone the rider rode in, or
 * a warm-up or cool-down ramp. Steady targets one after another in the same zone (the rider
 * moved the target by 5 W, say) are one segment.
 */
export interface Segment {
  kind: "steady" | "ramp";
  /** The zone of a steady target; for a ramp, the zone of its end. */
  zone: Zone;
  /** "Endurance", "Warm-up", "Cool-down", "Ramp". */
  name: string;
  /** Time ridden in it. */
  seconds: number;
  /** The targets in it: one number, a range of steady targets, or a ramp's start and end. */
  target: { from: number; to: number };
  /** Whether a ramp goes up or down: its icon. */
  rising: boolean;
  averagePower: number | null;
  averageHeartRate: number | null;
  averageCadence: number | null;
}

/** One point a second at most, fewer for a long ride (see [CHART_POINTS]). */
export interface RideSeries {
  /** The workout clock of each point, in seconds. */
  seconds: number[];
  powerW: (number | null)[];
  heartRateBpm: (number | null)[];
  cadenceRpm: (number | null)[];
  /** The targets as stretches of the workout clock, for the power chart. */
  targets: { from: number; to: number; startW: number; endW: number; zone: Zone }[];
  /** The end of the time axis, in seconds: the time ridden. */
  totalSeconds: number;
}

/**
 * The most points a chart line gets. A chart is about 320 px wide: two points a pixel are
 * as sharp as it gets, and a 24-hour ride (86,400 seconds) stays light to draw.
 */
export const CHART_POINTS = 640;

/** A number the recording holds, or null: anything else counts as not recorded. */
function value(item: unknown): number | null {
  return typeof item === "number" && Number.isFinite(item) ? item : null;
}

/** The rows of the seconds ridden, in order. */
function riddenRows(rows: RecordedRows): number[] {
  const out: number[] = [];
  rows.state.forEach((state, index) => {
    if (state === "running") out.push(index);
  });
  return out;
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, item) => sum + item, 0) / values.length;
}

/** The values of one column at [indexes], without the missing ones. */
function present(column: readonly unknown[], indexes: readonly number[]): number[] {
  const out: number[] = [];
  for (const index of indexes) {
    const item = value(column[index]);
    if (item !== null) out.push(item);
  }
  return out;
}

function stats(values: readonly number[]): { average: number; max: number } | null {
  const mean = average(values);
  if (mean === null) return null;
  // A loop, not Math.max(...values): a long ride has more seconds than a call takes arguments.
  let max = -Infinity;
  for (const item of values) if (item > max) max = item;
  return { average: Math.round(mean), max: Math.round(max) };
}

/** Time in zones of 3-second power, as the Planned workout view shows a workout's. */
export function rideZoneTimes(rows: RecordedRows, ftp: number): RideZoneTime[] {
  const seconds = rideSecondsInZones(threeSecondPower(rows), ftp);
  const used = ZONES.filter((zone) => seconds[zone.id] > 0);
  const percents = wholePercents(used.map((zone) => seconds[zone.id]));
  return used.map((zone, index) => ({
    zone,
    seconds: seconds[zone.id],
    percent: percents[index] ?? 0,
  }));
}

/** The name of a ramp from its label, as the Ride ready view labels a warm-up. */
function rampName(label: string): string {
  if (label === "warm-up") return "Warm-up";
  if (label === "cool-down") return "Cool-down";
  return "Ramp";
}

/** The target of one row: part of a ramp, or steady; `endW` is where it had got to. */
interface RowTarget {
  ramp: boolean;
  startW: number;
  endW: number;
}

/**
 * The target a row was ridden at. A ramp's step lasts until the next target in free mode: the
 * engine holds the ramp's last power once the ramp is over, so a row whose second starts after
 * the ramp's end is steady at that power. A ramp left early (a new target, the end of the ride)
 * reached only the power of its last row. A row whose step is not in the recording (its steps
 * file was lost) is steady at the watts it holds.
 */
function rowTarget(
  step: RecordedStep | undefined,
  rowWatts: number,
  workoutMs: number,
): RowTarget & { elapsedMs: number } {
  if (!step) return { ramp: false, startW: rowWatts, endW: rowWatts, elapsedMs: 0 };
  const elapsedMs = workoutMs - step.startMs;
  const ramp = step.startW !== step.endW && step.durationMs > 0;
  if (!ramp || elapsedMs - 1000 >= step.durationMs) {
    return { ramp: false, startW: step.endW, endW: step.endW, elapsedMs };
  }
  return { ramp: true, startW: step.startW, endW: rampAt(step, elapsedMs), elapsedMs };
}

/** A ramp's target [elapsedMs] into it, on the workout clock. */
function rampAt(step: RecordedStep, elapsedMs: number): number {
  const part = Math.min(1, Math.max(0, elapsedMs / step.durationMs));
  return Math.round(step.startW + (step.endW - step.startW) * part);
}

/**
 * A row's target as the segments count it. The 3 s ramp of a zone change (a step labelled
 * with a zone, `Z4`) is the zone it goes to, not a segment of its own: the rider chose the
 * zone, and the ramp only spares the legs a jump.
 */
function segmentTarget(
  step: RecordedStep | undefined,
  rowWatts: number,
  workoutMs: number,
): RowTarget & { elapsedMs: number } {
  const target = rowTarget(step, rowWatts, workoutMs);
  if (!target.ramp || !step || zoneOfLabel(step.label) === null) return target;
  return { ...target, ramp: false, startW: step.endW, endW: step.endW };
}

/**
 * The segments of a ride: the seconds ridden, cut where the target's kind or zone changes.
 * A row's target is the step it was ridden in; a row whose step is not in the recording
 * (its steps file was lost) counts as a steady target at the watts the row holds.
 */
export function rideSegments(ride: Pick<RecordedRide, "rows" | "steps">, ftp: number): Segment[] {
  const { rows } = ride;
  const steps = new Map<number, RecordedStep>();
  for (const step of ride.steps) steps.set(step.index, step);

  interface Open {
    segment: Segment;
    stepIndex: number;
    power: number[];
    heartRate: number[];
    cadence: number[];
    startMs: number;
    endMs: number;
  }
  const done: Open[] = [];
  let open: Open | null = null;
  // Where the last segment ended on the workout clock: the next one starts there.
  let clockMs = 0;

  for (const index of riddenRows(rows)) {
    const stepIndex = value(rows.stepIndex[index]) ?? -1;
    const step = steps.get(stepIndex);
    const workoutMs = value(rows.workoutMs[index]) ?? clockMs;
    const target = segmentTarget(step, value(rows.targetW[index]) ?? 0, workoutMs);
    const { startW, endW } = target;
    const kind = target.ramp ? "ramp" : "steady";
    // A ramp's zone is the one it climbs or falls to, as the step was set.
    const zone = zoneOfWatts(target.ramp && step ? step.endW : endW, ftp);

    // A ramp is a segment of its own; steady targets join while their zone stays the same.
    const same =
      open !== null &&
      (kind === "ramp"
        ? open.stepIndex === stepIndex && open.segment.kind === "ramp"
        : open.segment.kind === "steady" && open.segment.zone.id === zone.id);
    if (!same) {
      if (open) done.push(open);
      open = {
        segment: {
          kind,
          zone,
          name: kind === "ramp" ? rampName(step?.label ?? "") : zone.name,
          seconds: 0,
          target: { from: startW, to: endW },
          rising: step && target.ramp ? step.endW >= step.startW : true,
          averagePower: null,
          averageHeartRate: null,
          averageCadence: null,
        },
        stepIndex,
        power: [],
        heartRate: [],
        cadence: [],
        startMs: open ? open.endMs : clockMs,
        endMs: workoutMs,
      };
    } else if (open && kind === "ramp") {
      open.segment.target = { from: open.segment.target.from, to: endW };
    } else if (open && kind === "steady") {
      open.stepIndex = stepIndex;
      open.segment.target = {
        from: Math.min(open.segment.target.from, startW),
        to: Math.max(open.segment.target.to, startW),
      };
    }
    if (!open) continue;
    open.endMs = Math.max(open.endMs, workoutMs);
    clockMs = open.endMs;
    const power = value(rows.powerW[index]);
    const heartRate = value(rows.heartRateBpm[index]);
    const cadence = value(rows.cadenceRpm[index]);
    if (power !== null) open.power.push(power);
    if (heartRate !== null) open.heartRate.push(heartRate);
    if (cadence !== null) open.cadence.push(cadence);
  }
  if (open) done.push(open);

  return done.map(({ segment, power, heartRate, cadence, startMs, endMs }) => {
    const round = (item: number | null) => (item === null ? null : Math.round(item));
    return {
      ...segment,
      seconds: Math.max(0, Math.round((endMs - startMs) / 1000)),
      averagePower: round(average(power)),
      averageHeartRate: round(average(heartRate)),
      averageCadence: round(average(cadence)),
    };
  });
}

/**
 * One row of "Blocks", the table of a planned ride (board 9 of "Workouts v1"): a step of the
 * workout as the engine rode it. A steady block or a ramp is one row; intervals are a work
 * and a recovery for each round ("Work 1 of 3", "Recovery 1 of 3").
 */
export interface BlockRow extends Segment {
  /** For intervals: the round the row is part of, of how many. */
  round: { number: number; of: number } | null;
}

/**
 * The block a planned step comes from: the interface labels a step with its block's index in
 * whole digits (as `planRows` reads it). Any other label is a block of its own, with a key
 * no block index can have.
 */
function blockOfStep(step: RecordedStep): number {
  return /^\d{1,9}$/.test(step.label) ? Number(step.label) : -1 - step.index;
}

/**
 * The rows of "Blocks" for a planned ride: every step it reached, in order, with the time
 * ridden in it and its averages. The time is the step's own on the workout clock, cut where
 * the ride ended: a row on the line between two steps belongs to one of them, and counting
 * rows would give a block of 10:00 as 9:59. The averages are of the rows the engine wrote
 * for the step. The target is the step's, as planned (a ramp's start and end). Steps the
 * ride never reached (it was ended before them) are left out: their numbers would all be
 * missing. [blocks] are the workout kept with the ride, when it was: they name a ramp;
 * without them a ramp is "Ramp".
 */
export function rideBlocks(
  ride: Pick<RecordedRide, "rows" | "steps" | "end">,
  blocks: readonly { type: string }[] | null,
  ftp: number,
): BlockRow[] {
  const { rows } = ride;
  const ordered = [...ride.steps].sort((a, b) => a.index - b.index);
  const perBlock = new Map<number, number>();
  for (const step of ordered) {
    const block = blockOfStep(step);
    perBlock.set(block, (perBlock.get(block) ?? 0) + 1);
  }

  // What was ridden in each step: time on the workout clock, and the values recorded.
  const ridden = new Map<number, { ms: number; power: number[]; hr: number[]; cad: number[] }>();
  let previousMs = 0;
  for (const index of riddenRows(rows)) {
    const workoutMs = value(rows.workoutMs[index]) ?? previousMs;
    const stepIndex = value(rows.stepIndex[index]) ?? -1;
    const into = ridden.get(stepIndex) ?? { ms: 0, power: [], hr: [], cad: [] };
    into.ms += Math.max(0, workoutMs - previousMs);
    previousMs = Math.max(previousMs, workoutMs);
    const power = value(rows.powerW[index]);
    const heartRate = value(rows.heartRateBpm[index]);
    const cadence = value(rows.cadenceRpm[index]);
    if (power !== null) into.power.push(power);
    if (heartRate !== null) into.hr.push(heartRate);
    if (cadence !== null) into.cad.push(cadence);
    ridden.set(stepIndex, into);
  }

  // Where the ride stopped on the workout clock: its recorded end, or its last row when
  // the end is missing or damaged.
  const endMs = recordedEndMs(ride) ?? previousMs;
  const seen = new Map<number, number>();
  const out: BlockRow[] = [];
  for (const step of ordered) {
    const block = blockOfStep(step);
    const place = seen.get(block) ?? 0;
    seen.set(block, place + 1);
    const done = ridden.get(step.index) ?? { ms: 0, power: [], hr: [], cad: [] };
    // A plan's steps all have their length; the clock's end is where the ride stopped.
    const ms =
      step.durationMs > 0 ? Math.min(step.durationMs, Math.max(0, endMs - step.startMs)) : done.ms;
    if (ms <= 0) continue;
    const intervals = (perBlock.get(block) ?? 1) > 1;
    const kept = blocks?.[block]?.type;
    const keptRamp = kept === "warm-up" || kept === "cool-down";
    const ramp = !intervals && (keptRamp || step.startW !== step.endW);
    const zone = zoneOfWatts(ramp ? step.endW : step.startW, ftp);
    const round = intervals
      ? { number: Math.floor(place / 2) + 1, of: Math.ceil((perBlock.get(block) ?? 2) / 2) }
      : null;
    const name = intervals
      ? place % 2 === 0
        ? "Work"
        : "Recovery"
      : ramp
        ? keptRamp
          ? rampName(kept)
          : "Ramp"
        : zone.name;
    const round1 = (item: number | null) => (item === null ? null : Math.round(item));
    out.push({
      kind: ramp ? "ramp" : "steady",
      zone,
      name,
      seconds: Math.round(ms / 1000),
      target: { from: step.startW, to: step.endW },
      rising: step.endW >= step.startW,
      averagePower: round1(average(done.power)),
      averageHeartRate: round1(average(done.hr)),
      averageCadence: round1(average(done.cad)),
      round,
    });
  }
  return out;
}

/**
 * A stretch of the seconds ridden at one target the rider chose: steady at some watts, or a
 * ramp from one power to another. A zone change's 3 s ramp counts as the zone it goes to
 * (`segmentTarget`), as in the segments.
 */
export type TargetStretch =
  | { kind: "steady"; watts: number; seconds: number }
  | { kind: "ramp"; label: string; fromW: number; toW: number; seconds: number };

/**
 * The targets of a ride, in order, with the time ridden at each on the workout clock:
 * steady rows join while their watts stay the same, a ramp's rows while they stay on its
 * step. A ramp left early ends at the power it had reached; one held past its end is steady
 * from there on. What "Save as planned workout" and "Ride again" build a free ride's blocks
 * from.
 */
export function rideTargets(
  ride: Pick<RecordedRide, "rows" | "steps"> & { end?: RecordedRide["end"] },
): TargetStretch[] {
  const { rows } = ride;
  const steps = new Map<number, RecordedStep>();
  for (const step of ride.steps) steps.set(step.index, step);
  const out: TargetStretch[] = [];
  let lastKey: string | null = null;
  let previousMs = 0;
  for (const index of riddenRows(rows)) {
    const stepIndex = value(rows.stepIndex[index]) ?? -1;
    const workoutMs = value(rows.workoutMs[index]) ?? previousMs;
    const step = steps.get(stepIndex);
    const target = segmentTarget(step, value(rows.targetW[index]) ?? 0, workoutMs);
    const startMs = previousMs;
    const seconds = Math.max(0, workoutMs - startMs) / 1000;
    previousMs = Math.max(previousMs, workoutMs);
    const key = target.ramp ? `ramp ${stepIndex}` : `steady ${target.endW}`;
    const last = out[out.length - 1];
    if (last && key === lastKey) {
      last.seconds += seconds;
      if (last.kind === "ramp") last.toW = target.endW;
      continue;
    }
    lastKey = key;
    out.push(
      target.ramp && step
        ? {
            kind: "ramp",
            label: step.label,
            // Where the ramp was when its first row began, as the power chart draws it.
            fromW: rampAt(step, startMs - step.startMs),
            toW: target.endW,
            seconds,
          }
        : { kind: "steady", watts: target.endW, seconds },
    );
  }
  // The seconds between the last row and the recorded end belong to the last target.
  const endMs = recordedEndMs(ride);
  const last = out[out.length - 1];
  if (last && endMs !== null && endMs > previousMs) last.seconds += (endMs - previousMs) / 1000;
  return out;
}

/** Where a ride ended on the workout clock, as recorded; null when missing or damaged. */
function recordedEndMs(ride: { end?: RecordedRide["end"] }): number | null {
  const endMs = ride.end?.workoutMs;
  return typeof endMs === "number" && Number.isFinite(endMs) && endMs > 0 ? endMs : null;
}

/**
 * The points of one chart line: the seconds ridden in [count] buckets of equal length, each
 * the average of the values it holds, or null (a gap in the line) when it holds none.
 */
function bucketed(
  column: readonly unknown[],
  ridden: readonly number[],
  count: number,
): (number | null)[] {
  const out: (number | null)[] = [];
  for (let bucket = 0; bucket < count; bucket++) {
    const from = Math.floor((bucket * ridden.length) / count);
    const to = Math.floor(((bucket + 1) * ridden.length) / count);
    const values = present(column, ridden.slice(from, to));
    out.push(average(values));
  }
  return out;
}

/** The chart lines and target stretches of a ride. */
export function rideSeries(
  ride: Pick<RecordedRide, "rows" | "steps">,
  ftp: number,
  totalSeconds: number,
): RideSeries {
  const { rows } = ride;
  const ridden = riddenRows(rows);
  const count = Math.min(CHART_POINTS, ridden.length);
  const seconds: number[] = [];
  for (let bucket = 0; bucket < count; bucket++) {
    const from = Math.floor((bucket * ridden.length) / count);
    const to = Math.floor(((bucket + 1) * ridden.length) / count);
    // The middle of the bucket on the workout clock, a row's clock being the end of its second.
    const first = value(rows.workoutMs[ridden[from] ?? -1]) ?? 0;
    const last = value(rows.workoutMs[ridden[to - 1] ?? -1]) ?? first;
    seconds.push((first + last) / 2000 - 0.5);
  }

  // The target of each second ridden, joined while it stays on one step.
  const targets: RideSeries["targets"] = [];
  const keys: string[] = [];
  const steps = new Map<number, RecordedStep>();
  for (const step of ride.steps) steps.set(step.index, step);
  let previousMs = 0;
  for (const index of ridden) {
    const stepIndex = value(rows.stepIndex[index]) ?? -1;
    const workoutMs = value(rows.workoutMs[index]) ?? previousMs;
    const step = steps.get(stepIndex);
    const target = rowTarget(step, value(rows.targetW[index]) ?? 0, workoutMs);
    const last = targets[targets.length - 1];
    const lastKey = keys[keys.length - 1];
    // A ramp's rows join while they stay on its step; steady rows while the watts stay.
    const key = target.ramp ? `ramp ${stepIndex}` : `steady ${target.endW}`;
    if (last && lastKey === key && last.to === previousMs / 1000) {
      last.to = workoutMs / 1000;
      last.endW = target.endW;
      last.zone = zoneOfWatts(Math.max(last.startW, last.endW), ftp);
    } else {
      // A ramp's stretch starts where the ramp was when its first row began.
      const startW = target.ramp && step ? rampAt(step, previousMs - step.startMs) : target.startW;
      targets.push({
        from: previousMs / 1000,
        to: workoutMs / 1000,
        startW,
        endW: target.endW,
        zone: zoneOfWatts(Math.max(startW, target.endW), ftp),
      });
      keys.push(key);
    }
    previousMs = workoutMs;
  }

  return {
    seconds,
    powerW: bucketed(rows.powerW, ridden, count),
    heartRateBpm: bucketed(rows.heartRateBpm, ridden, count),
    cadenceRpm: bucketed(rows.cadenceRpm, ridden, count),
    targets,
    totalSeconds,
  };
}

/**
 * Everything the Completed workout view shows of a ride. Its zones come from the FTP it was
 * ridden at; [fallbackFtp] (the rider's FTP now) serves only a ride recorded without one.
 */
export function rideDetail(ride: RecordedRide, fallbackFtp: number): RideDetail {
  const ftp = ride.ftp ?? fallbackFtp;
  const { rows } = ride;
  const ridden = riddenRows(rows);
  const power = present(rows.powerW, ridden);
  // A damaged end (missing, not a number, not after the start) gives way to the last row.
  const lastMs = Math.max(0, value(rows.workoutMs[rows.workoutMs.length - 1]) ?? 0);
  const seconds = Math.round((recordedEndMs(ride) ?? lastMs) / 1000);
  const zones = rideZoneTimes(rows, ftp);
  const powerStats = stats(power);
  const cadence = average(present(rows.cadenceRpm, ridden));
  return {
    ftp,
    category: powerStats ? categoryOf(rideSecondsInZones(threeSecondPower(rows), ftp)) : null,
    seconds,
    power: powerStats,
    heartRate: stats(present(rows.heartRateBpm, ridden)),
    cadence: cadence === null ? null : { average: Math.round(cadence) },
    // Each row is one second: watts × 1 s = joules.
    workKj: powerStats ? Math.round(power.reduce((sum, item) => sum + item, 0) / 1000) : null,
    segments: rideSegments(ride, ftp),
    zones,
    series: rideSeries(ride, ftp, seconds),
  };
}

/** The most a name may change `info` by: the limit the engine keeps, in bytes. */
const MAX_INFO_BYTES = 64 * 1024;

/**
 * The ride's `info` with [name] in place of its name, everything else as it was. `info` that
 * is not a JSON object (none, or damaged) becomes `{ version: 1, name }`: what the Ride views
 * write. Null if the result would be longer than the engine keeps.
 */
export function infoWithName(info: string | null, name: string): string | null {
  let data: Record<string, unknown> = { version: 1 };
  try {
    const parsed: unknown = JSON.parse(info ?? "null");
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON: a new info with the name.
  }
  const text = JSON.stringify({ ...data, name });
  return new TextEncoder().encode(text).length > MAX_INFO_BYTES ? null : text;
}
