import {
  blockSeconds,
  endPower,
  isIntervals,
  startPower,
  totalSeconds,
  type Block,
  type IntervalsBlock,
  zoneOfStep,
  zonesOfEnds,
} from "../../domain/workout";
import { ZONES, type ZoneId } from "../../domain/zones";

/**
 * The geometry of the workout graph, in the units of the design board: a drawing 381 wide
 * and 198 tall, with the plot between x 34 and 322 and between y 8 and 176 (0 W).
 */
export const GRAPH = { width: 381, height: 198, left: 34, right: 322, top: 8, base: 176 } as const;

/** How tall the FTP is: the board draws the FTP line at y 48.4. */
const FTP_HEIGHT = 127.6;
/** The empty slot is at least this tall, so it stays easy to tap (55 units give 44 px on a 320 px screen). */
const SLOT_MIN_HEIGHT = 55;
const SLOT_WIDTH = 55;
/** A block is never thinner or lower than this, so a short block or 0 W can still be seen. */
const BLOCK_MIN = 2;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One step of one round of an intervals block, as it is drawn. */
export interface PartBox extends Box {
  /** Its place in the round, counted from 0. */
  step: number;
}

/** The zones that give a block its colours. */
export interface BlockZones {
  /** The zones of its two ends. */
  start: ZoneId;
  end: ZoneId;
  /** For intervals: the zone of each step of a round. */
  steps?: ZoneId[];
}

export function blockZones(block: Block, ftp: number): BlockZones {
  const { start, end } = zonesOfEnds(block, ftp);
  const ends = { start: start.id, end: end.id };
  return isIntervals(block)
    ? { ...ends, steps: block.steps.map((step) => zoneOfStep(step, ftp).id) }
    : ends;
}

/**
 * Where a block is drawn. `y` is the top of its higher end; `yStart` and `yEnd` are the
 * tops of its left and right edges, the same for a steady block, apart for a ramp. An
 * intervals block also has a bar for every step of every round, in the order ridden.
 */
export interface BlockBox extends Box {
  yStart: number;
  yEnd: number;
  parts?: PartBox[];
}

/** The y of a power given as a share of the FTP. Anything above the plot stops at its top. */
export function yOfPower(power: number): number {
  return Math.max(GRAPH.top, GRAPH.base - power * FTP_HEIGHT);
}

/** The band of each zone behind the blocks: from the top of the zone below it to its own top. */
export function zoneBands(): { zone: ZoneId; y: number; height: number }[] {
  const tops = ZONES.map((zone) => (zone.upTo === null ? GRAPH.top : yOfPower(zone.upTo / 100)));
  return ZONES.map((zone, index) => {
    const y = tops[index] as number;
    return { zone: zone.id, y, height: (tops[index - 1] ?? GRAPH.base) - y };
  });
}

/** Short drafts grow in five-minute steps. From an hour on, keep the half-hour steps. */
export function axisMinutes(seconds: number): number {
  if (seconds === 0) return 60;
  const step = seconds <= 30 * 60 ? 5 : seconds <= 60 * 60 ? 10 : 30;
  return Math.ceil(seconds / (step * 60)) * step;
}

export function xOfSeconds(seconds: number, axis: number): number {
  return GRAPH.left + (seconds / (axis * 60)) * (GRAPH.right - GRAPH.left);
}

/** Include both ends with at most seven whole-minute labels. */
export function axisTicks(axis: number): { x: number; minutes: number }[] {
  const count = axis % 6 === 0 ? 6 : 5;
  return Array.from({ length: count + 1 }, (_, index) => {
    const minutes = (axis / count) * index;
    return { x: xOfSeconds(minutes * 60, axis), minutes };
  });
}

/**
 * A block between two x, its power on the scale of the graph, never lower than `min`
 * units, so a block at 0 W can still be seen.
 */
export function boxOfBlock(
  block: Block,
  x: number,
  end: number,
  base: number,
  min: number,
): BlockBox {
  // One unit less than its time, so two blocks of one zone do not run together.
  const width = Math.max(min, end - x - 1);
  const yStart = Math.min(yOfPower(startPower(block)), base - min);
  const yEnd = Math.min(yOfPower(endPower(block)), base - min);
  if (isIntervals(block)) {
    const parts = partBoxes(block, x, end, base, min);
    const y = Math.min(...parts.map((part) => part.y));
    return { x, y, width, height: base - y, yStart, yEnd, parts };
  }
  const y = Math.min(yStart, yEnd);
  return { x, y, width, height: base - y, yStart, yEnd };
}

/**
 * Every step of every round of an intervals block between two x. Each bar is as wide
 * as its time, less one unit so that two bars do not run together; when the bars are
 * thinner than 3 units there is no room for that, and they touch, spread over one unit
 * less than the block's time: the last bar then ends where the block's box does, as with
 * the unit-apart bars, and no bar is wider than its time.
 */
function partBoxes(
  block: IntervalsBlock,
  x: number,
  end: number,
  base: number,
  min: number,
): PartBox[] {
  const span = end - x;
  const narrowest =
    (Math.min(...block.steps.map((step) => step.seconds)) * span) / blockSeconds(block);
  const gap = narrowest >= 3 ? 1 : 0;
  const scale = (gap === 1 ? span : Math.max(span - 1, span / 2)) / blockSeconds(block);
  const parts: PartBox[] = [];
  let at = x;
  for (let round = 0; round < block.repeats; round++) {
    for (const [step, { power, seconds }] of block.steps.entries()) {
      const wide = seconds * scale;
      const y = Math.min(yOfPower(power), base - min);
      parts.push({ step, x: at, y, width: wide - gap, height: base - y });
      at += wide;
    }
  }
  return parts;
}

/** Where each block is drawn: as wide as its time, as tall as its power. */
export function blockBoxes(blocks: readonly Block[], axis: number): BlockBox[] {
  let start = 0;
  return blocks.map((block) => {
    const x = xOfSeconds(start, axis);
    start += blockSeconds(block);
    return boxOfBlock(block, x, xOfSeconds(start, axis), GRAPH.base, BLOCK_MIN);
  });
}

/** The dashed slot that adds a block: over the plot when empty, else right after the last block. */
export function slotBox(blocks: readonly Block[], axis: number): Box {
  const last = blocks[blocks.length - 1];
  if (!last) {
    const y = yOfPower(1);
    return { x: GRAPH.left, y, width: GRAPH.right - GRAPH.left, height: GRAPH.base - y };
  }
  const x = xOfSeconds(totalSeconds(blocks), axis) + 2;
  const y = Math.min(yOfPower(endPower(last)), GRAPH.base - SLOT_MIN_HEIGHT);
  return { x, y, width: SLOT_WIDTH, height: GRAPH.base - y };
}
