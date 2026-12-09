import { zoneRanges, type Zone, type ZoneId } from "./zones";

/**
 * A workout is a list of blocks. A block's power is kept as a share of the FTP, so the
 * same workout gives other watts when the FTP changes. For riding it is expanded into a
 * flat list of steps in watts (`expand`): that list is what the session engine follows.
 */

/** A stretch at one power. */
export interface SteadyBlock {
  type: "steady";
  /** The target as a share of the FTP: 1 is the FTP. */
  power: number;
  /** How long it lasts, in seconds. */
  seconds: number;
}

/** Warm-up, cool-down and intervals join later. */
export type Block = SteadyBlock;

/** One stretch of a ride at one target, in the order they are ridden. */
export interface Step {
  /** Seconds from the start of the workout. */
  start: number;
  /** Seconds it lasts. */
  duration: number;
  /** The target in whole watts. */
  watts: number;
  /** The block it comes from, counted from 0. */
  block: number;
}

/** The highest target, as a share of the FTP. The lowest is 0 W. */
export const POWER_MAX = 1.5;
/** Durations are whole steps of 30 s, from 30 s to 3 hours. */
export const DURATION_STEP = 30;
export const DURATION_MIN = 30;
export const DURATION_MAX = 3 * 60 * 60;
export const DURATION_DEFAULT = 10 * 60;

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
  const ranges = zoneRanges(ftp);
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

/** The zone a block is in at an FTP: the zone of its target in whole watts. */
export function zoneOfBlock(block: Block, ftp: number): Zone {
  return zoneOfWatts(wattsOf(block.power, ftp), ftp);
}

/** How long a workout spends in each zone, in seconds. */
export function secondsInZones(blocks: readonly Block[], ftp: number): Record<ZoneId, number> {
  const seconds: Record<ZoneId, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const block of blocks) seconds[zoneOfBlock(block, ftp).id] += block.seconds;
  return seconds;
}

/** Whether two lists hold the same blocks, in the same order. */
export function sameBlocks(a: readonly Block[], b: readonly Block[]): boolean {
  return (
    a.length === b.length &&
    a.every((block, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        block.type === other.type &&
        block.power === other.power &&
        block.seconds === other.seconds
      );
    })
  );
}

export function totalSeconds(blocks: readonly Block[]): number {
  return blocks.reduce((sum, block) => sum + block.seconds, 0);
}

/** The steps of a workout in watts, for an FTP. */
export function expand(blocks: readonly Block[], ftp: number): Step[] {
  let start = 0;
  return blocks.map((block, index) => {
    const step = { start, duration: block.seconds, watts: wattsOf(block.power, ftp), block: index };
    start += block.seconds;
    return step;
  });
}

/** Whether a value read from a file is a block the app can use. */
export function isBlock(value: unknown): value is Block {
  if (typeof value !== "object" || value === null) return false;
  const { type, power, seconds } = value as Record<string, unknown>;
  return (
    type === "steady" &&
    typeof power === "number" &&
    Number.isFinite(power) &&
    power >= 0 &&
    power <= POWER_MAX &&
    typeof seconds === "number" &&
    Number.isInteger(seconds) &&
    seconds >= DURATION_MIN &&
    seconds <= DURATION_MAX &&
    seconds % DURATION_STEP === 0
  );
}
