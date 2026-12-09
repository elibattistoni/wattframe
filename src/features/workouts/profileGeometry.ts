import { totalSeconds, type Block } from "../../domain/workout";
import { GRAPH, yOfPower, type Box } from "../builder/graph";

/**
 * The graph of a planned workout's view: the Builder's drawing and power scale, but the
 * plot runs to x 352 (there is no slot to add a block) and the time axis is the workout's
 * own length, as on the board.
 */
export const PROFILE = { ...GRAPH, right: 352 } as const;

/** Tick steps in minutes, the smallest that gives at most seven ticks wins. */
const STEPS = [5, 10, 15, 20, 30, 60, 120] as const;

export function xOfSeconds(seconds: number, total: number): number {
  return PROFILE.left + (total > 0 ? seconds / total : 0) * (PROFILE.right - PROFILE.left);
}

/** Marks from 0 every few minutes, as far as the workout goes: every 10 min for 66 min. */
export function profileTicks(total: number): { x: number; minutes: number }[] {
  const minutes = total / 60;
  const step = STEPS.find((each) => Math.floor(minutes / each) <= 6) ?? Math.ceil(minutes / 6);
  return Array.from({ length: Math.floor(minutes / step) + 1 }, (_, index) => ({
    x: xOfSeconds(index * step * 60, total),
    minutes: index * step,
  }));
}

/** Where each block is drawn: as wide as its share of the workout, as tall as its power. */
export function profileBoxes(blocks: readonly Block[]): Box[] {
  const total = totalSeconds(blocks);
  let start = 0;
  return blocks.map((block) => {
    const x = xOfSeconds(start, total);
    start += block.seconds;
    // One unit less than its time, so two blocks of one zone do not run together.
    const width = Math.max(2, xOfSeconds(start, total) - x - 1);
    const y = Math.min(yOfPower(block.power), PROFILE.base - 2);
    return { x, y, width, height: PROFILE.base - y };
  });
}
