import { categoryOfWorkout } from "./category";
import { characters } from "./characters";
import {
  isIntervals,
  isSteady,
  zoneOfBlock,
  zoneOfPart,
  type Block,
  type IntervalsBlock,
  type SteadyBlock,
} from "./workout";
import { ZONES } from "./zones";

/** A workout's name is kept trimmed and at most this many characters long, as a reader counts them. */
export const WORKOUT_NAME_MAX = 60;

/** The first characters of a typed name, up to the limit. Never half an emoji. */
export function cutWorkoutName(typed: string): string {
  return characters(typed).slice(0, WORKOUT_NAME_MAX).join("");
}

/** What is saved for a typed name: trimmed and cut to the limit; null when nothing is left. */
export function cleanWorkoutName(typed: string): string | null {
  const name = cutWorkoutName(typed.trim()).trim();
  return name === "" ? null : name;
}

/** "20′" for 20 minutes, "7:30" when there are seconds. */
function shortDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}′` : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/**
 * The name the Save sheet starts with, from the main block.
 *
 * - The main block is the intervals block with the most work time (the first of them if
 *   several have as much): "3×12′ Threshold" for 3 rounds of 12 minutes of work in Z4. The
 *   zone is that of the work, whatever the workout's category.
 * - Without intervals, it is the longest steady block in the zone that gives the workout its
 *   category (the first of them if several are as long): "60′ Endurance" for 60 minutes in
 *   Z2. Warm-up and cool-down are never the main block: a workout with no steady block in
 *   that zone gets the zone's name alone.
 */
export function suggestName(blocks: readonly Block[], ftp: number): string {
  const intervals = blocks
    .filter(isIntervals)
    .reduce<IntervalsBlock | null>(
      (most, block) => (most === null || workSeconds(block) > workSeconds(most) ? block : most),
      null,
    );
  if (intervals !== null) {
    const zone = zoneOfPart(intervals.work, ftp);
    return `${intervals.repeats}×${shortDuration(intervals.work.seconds)} ${zone.name}`;
  }
  const category = categoryOfWorkout(blocks, ftp);
  const name = ZONES.find((zone) => zone.id === category)?.name ?? "";
  const main = blocks
    .filter(isSteady)
    .filter((block) => zoneOfBlock(block, ftp).id === category)
    .reduce<SteadyBlock | null>(
      (longest, block) => (longest === null || block.seconds > longest.seconds ? block : longest),
      null,
    );
  return main === null ? name : `${shortDuration(main.seconds)} ${name}`;
}

/** The time an intervals block spends at work, every round. */
function workSeconds(block: IntervalsBlock): number {
  return block.repeats * block.work.seconds;
}
