import { blockSeconds, totalSeconds, type Block } from "../../domain/workout";
import { boxOfBlock, GRAPH, type BlockBox } from "../builder/graph";

/**
 * The graph of a planned workout's view: the Builder's drawing and power scale, but the
 * plot runs to x 352 (there is no slot to add a block) and the time axis is the workout's
 * own length, as on the board.
 */
export const PROFILE = { ...GRAPH, width: 358, right: 352 } as const;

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

/**
 * The widths of the axis' 11.5 px text in the graph's units, and a little more: a digit,
 * " min", and the least space between two labels. Change them with the label's size
 * (WorkoutGraph.module.css, .axisLabel).
 */
const DIGIT = 7.5;
const UNIT = 24;
const GAP = 4;

export interface TimeLabel {
  x: number;
  anchor: "start" | "middle" | "end";
  text: string;
}

/**
 * The numbers under the marks, the last one with "min". "60 min" centred on a mark near the
 * plot's end would run off the drawing: it ends at the drawing's edge instead, past its
 * mark. A number that would then touch it is left out; its mark stays.
 */
export function profileLabels(total: number): TimeLabel[] {
  const ticks = profileTicks(total);
  const labels = ticks.map(({ x, minutes }, index) => {
    const last = index === ticks.length - 1 && index > 0;
    const text = last ? `${minutes} min` : `${minutes}`;
    const width = `${minutes}`.length * DIGIT + (last ? UNIT : 0);
    if (index === 0) return { x, anchor: "start" as const, text, left: x, right: x + width };
    const end = PROFILE.width - 2;
    if (last && x + width / 2 > end) {
      return { x: end, anchor: "end" as const, text, left: end - width, right: end };
    }
    return { x, anchor: "middle" as const, text, left: x - width / 2, right: x + width / 2 };
  });
  const last = labels.at(-1);
  return labels
    .filter((label) => label === last || !last || label.right + GAP <= last.left)
    .map(({ x, anchor, text }) => ({ x, anchor, text }));
}

/** Where each block is drawn: as wide as its share of the workout, as tall as its power. */
export function profileBoxes(blocks: readonly Block[]): BlockBox[] {
  const total = totalSeconds(blocks);
  let start = 0;
  return blocks.map((block) => {
    const x = xOfSeconds(start, total);
    start += blockSeconds(block);
    return boxOfBlock(block, x, xOfSeconds(start, total), PROFILE.base, 2);
  });
}
