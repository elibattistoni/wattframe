import { isRamp, secondsInZones, type Block } from "./workout";
import type { ZoneId } from "./zones";

/**
 * A workout's category is one of the six zones, shown by the zone's name: Recovery,
 * Endurance, Tempo, Threshold, VO2max, Anaerobic.
 */
export type Category = ZoneId;

/** A zone gives the category when it holds at least 3 tenths of the time above Z1. */
const TENTHS = 3;

/** Less than this share (5 hundredths) of the whole time above Z1 is still Recovery. */
const RECOVERY_HUNDREDTHS = 5;

const ABOVE_Z1 = [6, 5, 4, 3, 2] as const;

/**
 * The category of a ride or a workout, from the seconds spent in each zone of its main
 * set: the highest zone that holds at least 30 % of the time above Z1. A ride with less
 * than 5 % of its whole time above Z1 is Recovery, so a few seconds above Z1 do not make an
 * easy ride Endurance. The same rule serves a planned workout (its targets) and a completed ride
 * (its recorded power).
 *
 * Where no zone reaches 30 % (the time above Z1 is spread over four or five zones), the
 * zone with the most time gives the category, the higher one if two have the same.
 */
export function categoryOf(seconds: Readonly<Record<ZoneId, number>>): Category {
  const above = ABOVE_Z1.reduce((sum, zone) => sum + seconds[zone], 0);
  const total = above + seconds[1];
  // Whole numbers on both sides: 5 % of a number of seconds is not always one.
  if (above === 0 || above * 100 < total * RECOVERY_HUNDREDTHS) return 1;
  // Whole numbers on both sides: 30 % of a number of seconds is not always one.
  const enough = ABOVE_Z1.find((zone) => seconds[zone] * 10 >= above * TENTHS);
  if (enough !== undefined) return enough;
  return ABOVE_Z1.reduce((most, zone) => (seconds[zone] > seconds[most] ? zone : most));
}

/**
 * The blocks that give a planned workout its category: its main set, without warm-up and
 * cool-down. A workout that is all warm-up and cool-down is its own main set.
 */
export function mainSet(blocks: readonly Block[]): readonly Block[] {
  const main = blocks.filter((block) => !isRamp(block));
  return main.length > 0 ? main : blocks;
}

/** The category of a planned workout at an FTP, from its main set. */
export function categoryOfWorkout(blocks: readonly Block[], ftp: number): Category {
  return categoryOf(secondsInZones(mainSet(blocks), ftp));
}
