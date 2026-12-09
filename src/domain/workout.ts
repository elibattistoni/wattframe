import { zoneRanges, type Zone, type ZoneId } from "./zones";

/**
 * A workout is a list of blocks. A block's power is kept as a share of the FTP, so the
 * same workout gives other watts when the FTP changes. For riding it is expanded into a
 * flat list of steps in watts (`expand`): that list is what the session engine follows.
 * A block is steady (one power), a ramp (a warm-up or a cool-down, from one power to
 * another) or intervals (a work part and a recovery part, repeated).
 */

/** A stretch at one power. */
export interface SteadyBlock {
  type: "steady";
  /** The target as a share of the FTP: 1 is the FTP. */
  power: number;
  /** How long it lasts, in seconds. */
  seconds: number;
}

/** A warm-up or a cool-down: the power goes in a straight line from one target to another. */
export interface RampBlock {
  type: RampType;
  /** The target at the start, as a share of the FTP. */
  from: number;
  /** The target at the end, as a share of the FTP. */
  to: number;
  /** How long it lasts, in seconds. */
  seconds: number;
}

export type RampType = "warm-up" | "cool-down";

/** One part of an intervals block: a stretch at one power. */
export interface IntervalPart {
  /** The target as a share of the FTP: 1 is the FTP. */
  power: number;
  /** How long it lasts, in whole seconds (see `INTERVAL_STEP`). */
  seconds: number;
}

/**
 * Work then recovery, ridden `repeats` times: a round is one work and one recovery, and
 * the last round ends with its recovery too. Its duration is not stored: `blockSeconds`.
 */
export interface IntervalsBlock {
  type: "intervals";
  work: IntervalPart;
  recovery: IntervalPart;
  /** How many rounds. */
  repeats: number;
}

export type Block = SteadyBlock | RampBlock | IntervalsBlock;

export function isSteady(block: Block): block is SteadyBlock {
  return block.type === "steady";
}

export function isRamp(block: Block): block is RampBlock {
  return block.type === "warm-up" || block.type === "cool-down";
}

export function isIntervals(block: Block): block is IntervalsBlock {
  return block.type === "intervals";
}

/** How long a block lasts, in seconds: for intervals, every round. */
export function blockSeconds(block: Block): number {
  if (!isIntervals(block)) return block.seconds;
  return block.repeats * (block.work.seconds + block.recovery.seconds);
}

/** Where a block starts, as a share of the FTP: for intervals, the first work. */
export function startPower(block: Block): number {
  if (isRamp(block)) return block.from;
  return isIntervals(block) ? block.work.power : block.power;
}

/** Where a block ends, as a share of the FTP: for intervals, the last recovery. */
export function endPower(block: Block): number {
  if (isRamp(block)) return block.to;
  return isIntervals(block) ? block.recovery.power : block.power;
}

/** "Warm-up", "Cool-down". */
export function rampName(type: RampType): string {
  return type === "warm-up" ? "Warm-up" : "Cool-down";
}

/** What kind of block it is, in words: "Zone block", "Warm-up", "Cool-down", "Intervals". */
export function blockKind(block: Block): string {
  if (isRamp(block)) return rampName(block.type);
  return isIntervals(block) ? "Intervals" : "Zone block";
}

/**
 * One stretch of a ride, in the order they are ridden. A steady step holds `watts`; a ramp
 * goes from `watts` to `toWatts` in a straight line (see `rampWattsAt`).
 */
export interface Step {
  /** Seconds from the start of the workout. */
  start: number;
  /** Seconds it lasts. */
  duration: number;
  /** The target in whole watts; for a ramp, the target at its start. */
  watts: number;
  /** Only for a ramp: the target at its end, in whole watts. */
  toWatts?: number;
  /** The block it comes from, counted from 0. */
  block: number;
}

/** The highest target, as a share of the FTP. The lowest is 0 W. */
export const POWER_MAX = 1.5;
/**
 * Durations are whole seconds from 30 s to 3 hours. The steppers and typed durations move in
 * steps of 30 s; an imported workout keeps its durations to the second.
 */
export const DURATION_STEP = 30;
export const DURATION_MIN = 30;
export const DURATION_MAX = 3 * 60 * 60;
export const DURATION_DEFAULT = 10 * 60;

/**
 * Work and recovery are whole seconds from 15 s to 60 minutes. The steppers and typed
 * durations move in steps of 15 s; an imported workout keeps its durations to the second.
 */
export const INTERVAL_STEP = 15;
export const INTERVAL_MIN = 15;
export const INTERVAL_MAX = 60 * 60;
export const REPEATS_MIN = 1;
export const REPEATS_MAX = 50;

/**
 * The most a workout may hold. An imported workout is checked against them before it reaches
 * the Builder: time in zones counts a ramp a second at a time, so a crafted file must not
 * bring in days of ramps. The engine rides at most 24 hours and 2,000 steps.
 */
export const BLOCKS_MAX = 100;
export const WORKOUT_SECONDS_MAX = 24 * 60 * 60;
export const STEPS_MAX = 2000;

/** How many steps a block gives when it is expanded: two per round of intervals. */
export function stepCount(block: Block): number {
  return isIntervals(block) ? 2 * block.repeats : 1;
}

/**
 * One step down from a duration: the multiple of the step below it. A duration on a step
 * goes one step down; an imported one off the steps goes to the step under it (7:13 → 7:00
 * with steps of 30 s).
 */
export function stepDown(seconds: number, step: number): number {
  return Math.ceil(seconds / step) * step - step;
}

/** One step up from a duration: the multiple of the step above it (7:13 → 7:30). */
export function stepUp(seconds: number, step: number): number {
  return Math.floor(seconds / step) * step + step;
}

/**
 * The most rounds that fit: at most `REPEATS_MAX`, and the whole block at most
 * `DURATION_MAX` (3 hours), like any other block. The engine rides at most 24 hours, and
 * one block of 50 rounds of 60 + 60 minutes would last 100. A round longer than 3 hours
 * cannot be: work and recovery are each at most 60 minutes.
 */
export function maxRepeats(work: number, recovery: number): number {
  return Math.min(REPEATS_MAX, Math.floor(DURATION_MAX / (work + recovery)));
}

/** Rounds to a whole step of 15 s and keeps it inside the limits of a work or a recovery. */
export function clampIntervalDuration(seconds: number): number {
  const steps = Math.round(seconds / INTERVAL_STEP) * INTERVAL_STEP;
  return Math.min(INTERVAL_MAX, Math.max(INTERVAL_MIN, steps));
}

/** A new intervals block: 5 rounds of 3:00 of work and 3:00 of recovery, as on the board. */
export const INTERVALS_DEFAULT = {
  work: { zone: 5, seconds: 3 * 60 },
  recovery: { zone: 1, seconds: 3 * 60 },
  repeats: 5,
} as const satisfies {
  work: { zone: ZoneId; seconds: number };
  recovery: { zone: ZoneId; seconds: number };
  repeats: number;
};

/**
 * A new warm-up or cool-down, as shares of the FTP. The warm-up is the design's 45 % → 75 %
 * (92 → 154 W at 205 W), the same as the warm-up of a free ride; the cool-down is the
 * design's 65 % → 40 % (133 → 82 W at 205 W).
 */
export const RAMP_DEFAULT: Record<RampType, { from: number; to: number }> = {
  "warm-up": { from: 0.45, to: 0.75 },
  "cool-down": { from: 0.65, to: 0.4 },
};

/**
 * The target in whole watts: the product as the computer holds it, rounded, a half up.
 * A product that is a half only on paper is not one here: 1.15 × 50 is held as
 * 57.49999999999999 and gives 57 W. Kotlin's `(power * ftp).roundToInt()` gives the same.
 */
export function wattsOf(power: number, ftp: number): number {
  return Math.round(power * ftp);
}

export function powerOf(watts: number, ftp: number): number {
  return watts / ftp;
}

/** The highest whole watt that is not above the limit. */
export function maxWatts(ftp: number): number {
  return Math.floor(POWER_MAX * ftp);
}

export function clampWatts(watts: number, ftp: number): number {
  return Math.min(maxWatts(ftp), Math.max(0, Math.round(watts)));
}

/** "76" for 155 W at an FTP of 205 W. */
export function percentOfFtp(watts: number, ftp: number): number {
  return Math.round((watts * 100) / ftp);
}

/** The zone a number of watts falls in, with the same limits as the zone list. */
export function zoneOfWatts(watts: number, ftp: number): Zone {
  return zoneIn(zoneRanges(ftp), watts);
}

/** `zoneOfWatts` with the zone list already worked out, for many watts at one FTP. */
function zoneIn(ranges: ReturnType<typeof zoneRanges>, watts: number): Zone {
  const range = ranges.find(({ to }) => to === null || watts <= to) ?? ranges[ranges.length - 1];
  return (range as (typeof ranges)[number]).zone;
}

/** Where a new block in a zone starts, as a share of the FTP. */
const ZONE_START: Record<ZoneId, number> = { 1: 0.5, 2: 0.65, 3: 0.83, 4: 0.98, 5: 1.13, 6: 1.3 };

/**
 * The watts a block gets when the rider picks a zone: near the middle of the zone, on a
 * multiple of 5 W where the zone has one, and always inside the zone.
 */
export function zoneStartWatts(zone: ZoneId, ftp: number): number {
  const range = zoneRanges(ftp).find((item) => item.zone.id === zone);
  if (!range) throw new Error(`no zone ${zone}`);
  const to = Math.min(range.to ?? maxWatts(ftp), maxWatts(ftp));
  const near = Math.round((ZONE_START[zone] * ftp) / 5) * 5;
  return Math.min(to, Math.max(range.from, near));
}

/** A new intervals block at an FTP: each part at the power a tap on its zone gives. */
export function newIntervals(ftp: number): IntervalsBlock {
  const { work, recovery, repeats } = INTERVALS_DEFAULT;
  return {
    type: "intervals",
    work: { power: powerOf(zoneStartWatts(work.zone, ftp), ftp), seconds: work.seconds },
    recovery: {
      power: powerOf(zoneStartWatts(recovery.zone, ftp), ftp),
      seconds: recovery.seconds,
    },
    repeats,
  };
}

/** Rounds to a whole step and keeps it inside the limits. */
export function clampDuration(seconds: number): number {
  const steps = Math.round(seconds / DURATION_STEP) * DURATION_STEP;
  return Math.min(DURATION_MAX, Math.max(DURATION_MIN, steps));
}

/** "10:00", "0:30", or "1:05:00" from an hour on. */
export function formatDuration(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

/**
 * The seconds a typed duration means, or null when it is not one. "45" is 45 minutes;
 * "7:30" is minutes and seconds ("7.30" and "7,30" too: number keyboards have no colon);
 * "1:05:00" is hours, minutes and seconds.
 */
export function parseDuration(typed: string): number | null {
  const parts = typed.trim().split(/[:.,]/);
  if (parts.length === 0 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const numbers = parts.map(Number) as [number, ...number[]];
  if (numbers.length === 1) return numbers[0] * 60;
  if (numbers.slice(1).some((value) => value > 59)) return null;
  const [first, second = 0, third = 0] = numbers;
  return numbers.length === 2 ? first * 60 + second : first * 3600 + second * 60 + third;
}

/** The zone a steady block is in at an FTP: the zone of its target in whole watts. */
export function zoneOfBlock(block: SteadyBlock, ftp: number): Zone {
  return zoneOfWatts(wattsOf(block.power, ftp), ftp);
}

/** The zone a part of an intervals block is in at an FTP. */
export function zoneOfPart(part: IntervalPart, ftp: number): Zone {
  return zoneOfWatts(wattsOf(part.power, ftp), ftp);
}

/** The zones a block starts and ends in: the same zone twice for a steady block. */
export function zonesOfEnds(block: Block, ftp: number): { start: Zone; end: Zone } {
  return {
    start: zoneOfWatts(wattsOf(startPower(block), ftp), ftp),
    end: zoneOfWatts(wattsOf(endPower(block), ftp), ftp),
  };
}

/**
 * The target of a ramp after some time, in whole watts: a straight line from `startW` to
 * `endW`, rounded a half up. It is the engine's rule (`Step.targetAt` in Kotlin, with
 * `roundToInt`), in the same order of operations, so what the app counts is what the
 * trainer is asked for. Like `wattsOf`, the half is the value as the computer holds it:
 * 3 → 207 W over 600 s is 113.5 W at second 325 on paper, 113.49999999999999 in both
 * languages, and gives 113 W.
 */
export function rampWattsAt(startW: number, endW: number, duration: number, at: number): number {
  if (at <= 0) return startW;
  if (at >= duration) return endW;
  return Math.round(startW + (endW - startW) * (at / duration));
}

/** A stretch of a block in one zone. */
export interface ZoneStretch {
  zone: ZoneId;
  seconds: number;
}

/** Adds a stretch after the others, joined to the last one when it is in the same zone. */
function pushStretch(stretches: ZoneStretch[], zone: ZoneId, seconds: number): void {
  const last = stretches[stretches.length - 1];
  if (last?.zone === zone) last.seconds += seconds;
  else stretches.push({ zone, seconds });
}

/**
 * The zones a block passes through, in order, with the seconds in each. A steady block is
 * one stretch; intervals are a work and a recovery for each round, joined where two
 * follow in the same zone. A ramp is counted a second at a time, each second at the target
 * the engine gives at its start, so its time in zones is that of the ride.
 */
export function zoneStretches(block: Block, ftp: number): ZoneStretch[] {
  if (isSteady(block)) return [{ zone: zoneOfBlock(block, ftp).id, seconds: block.seconds }];
  const stretches: ZoneStretch[] = [];
  if (isIntervals(block)) {
    const work = zoneOfPart(block.work, ftp).id;
    const recovery = zoneOfPart(block.recovery, ftp).id;
    for (let round = 0; round < block.repeats; round++) {
      pushStretch(stretches, work, block.work.seconds);
      pushStretch(stretches, recovery, block.recovery.seconds);
    }
    return stretches;
  }
  const ranges = zoneRanges(ftp);
  const startW = wattsOf(block.from, ftp);
  const endW = wattsOf(block.to, ftp);
  for (let at = 0; at < block.seconds; at++) {
    pushStretch(stretches, zoneIn(ranges, rampWattsAt(startW, endW, block.seconds, at)).id, 1);
  }
  return stretches;
}

/** How long blocks spend in each zone, in seconds. */
export function secondsInZones(blocks: readonly Block[], ftp: number): Record<ZoneId, number> {
  const seconds: Record<ZoneId, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const block of blocks) {
    for (const stretch of zoneStretches(block, ftp)) seconds[stretch.zone] += stretch.seconds;
  }
  return seconds;
}

const samePart = (a: IntervalPart, b: IntervalPart) =>
  a.power === b.power && a.seconds === b.seconds;

/** Whether two blocks are the same: same type, same targets, same durations, same rounds. */
export function sameBlock(a: Block, b: Block): boolean {
  if (isIntervals(a) || isIntervals(b)) {
    return (
      isIntervals(a) &&
      isIntervals(b) &&
      a.repeats === b.repeats &&
      samePart(a.work, b.work) &&
      samePart(a.recovery, b.recovery)
    );
  }
  if (a.type !== b.type || a.seconds !== b.seconds) return false;
  if (isRamp(a)) return isRamp(b) && a.from === b.from && a.to === b.to;
  return isSteady(b) && a.power === b.power;
}

/** Whether two lists hold the same blocks, in the same order. */
export function sameBlocks(a: readonly Block[], b: readonly Block[]): boolean {
  return (
    a.length === b.length &&
    a.every((block, index) => {
      const other = b[index];
      return other !== undefined && sameBlock(block, other);
    })
  );
}

/** What gives a workout its watts: its blocks, and its own FTP if it has one. */
export interface Plan {
  blocks: readonly Block[];
  /** Absent when it follows the Profile FTP. */
  ftp?: number;
}

/**
 * The same workout to ride: the same blocks and the same FTP. A custom FTP of 220 W is not
 * the same as following a Profile FTP of 220 W: only one of them changes with the Profile.
 */
export function samePlan(a: Plan, b: Plan): boolean {
  return a.ftp === b.ftp && sameBlocks(a.blocks, b.blocks);
}

/** A copy with this FTP of its own, or without one (following the Profile) for undefined. */
export function withFtp<T extends Plan>(item: T, ftp: number | undefined): T {
  const copy = { ...item };
  delete copy.ftp;
  return ftp === undefined ? copy : { ...copy, ftp };
}

export function totalSeconds(blocks: readonly Block[]): number {
  return blocks.reduce((sum, block) => sum + blockSeconds(block), 0);
}

/**
 * The steps of a workout in watts, for an FTP: one per steady block or ramp, and two per
 * round of intervals (the work, then the recovery), each with the index of its block. A
 * ramp's step has the whole watts of both ends; the engine draws the straight line between
 * them. The engine needs nothing else for intervals: their steps are steady steps.
 */
export function expand(blocks: readonly Block[], ftp: number): Step[] {
  let start = 0;
  const steps: Step[] = [];
  const push = (duration: number, watts: number, block: number, toWatts?: number) => {
    steps.push(
      toWatts === undefined
        ? { start, duration, watts, block }
        : { start, duration, watts, toWatts, block },
    );
    start += duration;
  };
  blocks.forEach((block, index) => {
    if (isRamp(block)) {
      push(block.seconds, wattsOf(block.from, ftp), index, wattsOf(block.to, ftp));
    } else if (isIntervals(block)) {
      const work = wattsOf(block.work.power, ftp);
      const recovery = wattsOf(block.recovery.power, ftp);
      for (let round = 0; round < block.repeats; round++) {
        push(block.work.seconds, work, index);
        push(block.recovery.seconds, recovery, index);
      }
    } else {
      push(block.seconds, wattsOf(block.power, ftp), index);
    }
  });
  return steps;
}

function isPower(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= POWER_MAX;
}

function isDuration(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= DURATION_MIN &&
    value <= DURATION_MAX
  );
}

function isPart(value: unknown): value is IntervalPart {
  if (typeof value !== "object" || value === null) return false;
  const { power, seconds } = value as Record<string, unknown>;
  return (
    isPower(power) &&
    typeof seconds === "number" &&
    Number.isInteger(seconds) &&
    seconds >= INTERVAL_MIN &&
    seconds <= INTERVAL_MAX
  );
}

function isIntervalsValue(record: Record<string, unknown>): boolean {
  const { work, recovery, repeats } = record;
  return (
    isPart(work) &&
    isPart(recovery) &&
    typeof repeats === "number" &&
    Number.isInteger(repeats) &&
    repeats >= REPEATS_MIN &&
    repeats <= maxRepeats(work.seconds, recovery.seconds)
  );
}

/** Whether a value read from a file is a block the app can use. */
export function isBlock(value: unknown): value is Block {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const { type, power, from, to, seconds } = record;
  if (type === "intervals") return isIntervalsValue(record);
  if (!isDuration(seconds)) return false;
  if (type === "steady") return isPower(power);
  return (type === "warm-up" || type === "cool-down") && isPower(from) && isPower(to);
}

const keptPart = (part: IntervalPart): IntervalPart => ({
  power: part.power,
  seconds: part.seconds,
});

/** A copy of a block read from a file with only what the app knows: nothing else is carried along. */
export function keptBlock(block: Block): Block {
  if (isIntervals(block)) {
    return {
      type: block.type,
      work: keptPart(block.work),
      recovery: keptPart(block.recovery),
      repeats: block.repeats,
    };
  }
  return isRamp(block)
    ? { type: block.type, from: block.from, to: block.to, seconds: block.seconds }
    : { type: block.type, power: block.power, seconds: block.seconds };
}
