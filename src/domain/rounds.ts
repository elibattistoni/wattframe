import type { RecordedStep } from "../platform/engine";
import {
  isIntervals,
  REPEATS_MAX,
  ROUND_STEPS_MAX,
  ROUND_STEPS_MIN,
  stepCount,
  type Block,
} from "./workout";

/** Where a planned step stands in its workout. */
export interface StepPlace {
  /** The block it comes from, counted from 0. */
  block: number;
  /** For intervals: the round it is part of, of how many. */
  round: { number: number; of: number } | null;
  /** Whether it is the first step of its round. */
  first: boolean;
}

/**
 * The block a step comes from: the engine keeps the interface's label as given, the block's
 * index in whole digits. Any other label is a block of its own, with a key no block index
 * can have (below 0), so it never joins another step into a round.
 */
function blockOf(step: RecordedStep): number {
  return /^\d{1,9}$/.test(step.label) ? Number(step.label) : -1 - step.index;
}

/**
 * How many steps a round has when the workout was not kept with the ride (one too big to be
 * kept, or a damaged `info`): the shortest round that, repeated, gives the steps. 2:00 at
 * 200 W and 1:00 at 100 W, twice, are rounds of two.
 */
function roundLength(steps: readonly RecordedStep[]): number {
  for (let length = ROUND_STEPS_MIN; length <= ROUND_STEPS_MAX; length++) {
    const rounds = steps.length / length;
    if (!Number.isInteger(rounds) || rounds > REPEATS_MAX) continue;
    const repeated = steps.every((step, index) => {
      const same = steps[index % length] as RecordedStep;
      return (
        step.durationMs === same.durationMs &&
        step.startW === same.startW &&
        step.endW === same.endW
      );
    });
    if (repeated) return length;
  }
  return steps.length;
}

/**
 * The place of each step of a planned ride, in the order given. [blocks] is the workout kept
 * with the ride, when there is one: a step's index then says which round it is in, also when
 * a damaged recording lost other steps. Without it, steps with the same block index are the
 * rounds of an intervals block; any other block gives one step.
 */
export function stepPlaces(
  steps: readonly RecordedStep[],
  blocks: readonly Block[] | null,
): StepPlace[] {
  const perBlock = new Map<number, RecordedStep[]>();
  for (const step of steps) {
    const block = blockOf(step);
    const own = perBlock.get(block);
    if (own) own.push(step);
    else perBlock.set(block, [step]);
  }
  const places = new Map<RecordedStep, StepPlace>();
  for (const [block, own] of perBlock) {
    const kept = blocks?.[block];
    const intervals = kept && isIntervals(kept) ? kept : null;
    const length = intervals ? intervals.steps.length : roundLength(own);
    const of = intervals ? intervals.repeats : own.length / length;
    // The index of the block's first step in the whole workout.
    const start = (blocks ?? []).slice(0, block).reduce((sum, each) => sum + stepCount(each), 0);
    for (const [place, step] of own.entries()) {
      const at = intervals ? step.index - start : place;
      // A damaged recording can also hold an index outside its block: in no round then.
      const inside = at >= 0 && at < length * of;
      places.set(
        step,
        inside && (intervals || own.length > 1)
          ? { block, round: { number: Math.floor(at / length) + 1, of }, first: at % length === 0 }
          : { block, round: null, first: true },
      );
    }
  }
  return steps.map((step) => places.get(step) as StepPlace);
}
