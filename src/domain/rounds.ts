import type { RecordedStep } from "../platform/engine";
import { isIntervals, ROUND_STEPS_MAX, ROUND_STEPS_MIN, type Block } from "./workout";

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
 * How many steps a round has. The workout kept with the ride says it. Without it (a workout
 * too big to be kept, or a damaged `info`) it is the shortest round that, repeated, gives the
 * steps: 2:00 at 200 W and 1:00 at 100 W, twice, are rounds of two.
 */
function roundLength(steps: readonly RecordedStep[], block: Block | undefined): number {
  if (block && isIntervals(block)) return block.steps.length;
  for (let length = ROUND_STEPS_MIN; length <= ROUND_STEPS_MAX; length++) {
    const repeated = steps.every((step, index) => {
      const same = steps[index % length] as RecordedStep;
      return (
        step.durationMs === same.durationMs &&
        step.startW === same.startW &&
        step.endW === same.endW
      );
    });
    if (steps.length % length === 0 && repeated) return length;
  }
  return steps.length;
}

/**
 * The place of each step of a planned ride, in the order given. Steps with the same block
 * index are the rounds of an intervals block; any other block gives one step. [blocks] is the
 * workout kept with the ride, when there is one.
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
  const lengths = new Map(
    [...perBlock].map(([block, own]) => [block, roundLength(own, blocks?.[block])]),
  );
  const seen = new Map<number, number>();
  return steps.map((step) => {
    const block = blockOf(step);
    const at = seen.get(block) ?? 0;
    seen.set(block, at + 1);
    const count = perBlock.get(block)?.length ?? 1;
    if (count === 1) return { block, round: null, first: true };
    const length = lengths.get(block) ?? count;
    return {
      block,
      round: { number: Math.floor(at / length) + 1, of: Math.ceil(count / length) },
      first: at % length === 0,
    };
  });
}
