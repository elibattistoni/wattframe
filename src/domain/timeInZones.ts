import { secondsInZones, type Block } from "./workout";
import { ZONES, type Zone } from "./zones";

/**
 * Whole percents of a total, one per value, that add up to exactly 100: each value gets
 * its share rounded down, and the points that are left go to the largest remainders
 * (the first of two equal ones). A total of 0 gives 0 to every value.
 */
export function wholePercents(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((value) => (value * 100) / total);
  const percents = exact.map(Math.floor);
  const left = 100 - percents.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order.slice(0, left)) percents[index] = (percents[index] ?? 0) + 1;
  return percents;
}

export interface ZoneTime {
  zone: Zone;
  seconds: number;
  /** A whole percent of the workout; the percents of a workout add up to 100. */
  percent: number;
}

/**
 * How long a workout spends in each zone at an FTP, in zone order (Z1 first), with only
 * the zones it spends time in.
 */
export function timeInZones(blocks: readonly Block[], ftp: number): ZoneTime[] {
  const seconds = secondsInZones(blocks, ftp);
  const used = ZONES.filter((zone) => seconds[zone.id] > 0);
  const percents = wholePercents(used.map((zone) => seconds[zone.id]));
  return used.map((zone, index) => ({
    zone,
    seconds: seconds[zone.id],
    percent: percents[index] ?? 0,
  }));
}
