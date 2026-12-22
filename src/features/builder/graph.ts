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

/** The faint box the Builder draws behind the rounds of intervals starts here. */
export const INTERVALS_TOP = GRAPH.top + 6;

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

/** A place on a drawing `width` units wide as a share of its size, for an element laid over it. */
export function over(box: Box, width: number) {
  return {
    left: `${(box.x / width) * 100}%`,
    top: `${(box.y / GRAPH.height) * 100}%`,
    width: `${(box.width / width) * 100}%`,
    height: `${(box.height / GRAPH.height) * 100}%`,
  };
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
  /** The zone of each step of a round of intervals; empty for any other block. */
  steps: ZoneId[];
}

export function blockZones(block: Block, ftp: number): BlockZones {
  const { start, end } = zonesOfEnds(block, ftp);
  const steps = isIntervals(block) ? block.steps.map((step) => zoneOfStep(step, ftp).id) : [];
  return { start: start.id, end: end.id, steps };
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

/** The window always shows this much of the workout: the scale never changes. */
export const WINDOW_MINUTES = 30;
/** Time marks fall every five minutes. */
export const TICK_MINUTES = 5;
/** The window ends 16 px from the screen's right edge: the graph itself is 6 px in. */
const WINDOW_END_PX = 10;
/** After the + slot the content runs on a little, so the slot is not cut by the fade. */
const CONTENT_END = 8;
/** The slot sits this far after the last block. */
const SLOT_GAP = 2;

/**
 * The time axis on a graph `graphWidth` px wide. The watt labels keep their column (34
 * units); the window runs from there to 16 px from the screen's edge, and 30 minutes always
 * fill it: 10.2 px a minute on a 360 px phone, 9 on a 320 px one. A longer workout runs on
 * past the window and scrolls. All lengths but `unit` are in the drawing's units, the
 * window's x 0 at its left edge.
 */
export interface Timeline {
  /** Px per unit: the graph's width over the drawing's 381 units. */
  unit: number;
  /** The part of the time axis on screen at once. */
  window: number;
  /** Units per second of the workout. */
  perSecond: number;
  /** The whole time axis: the blocks, the + slot after them, never less than the window. */
  content: number;
}

export function timeline(blocks: readonly Block[], graphWidth: number): Timeline {
  const unit = graphWidth / GRAPH.width;
  const window = GRAPH.width - GRAPH.left - WINDOW_END_PX / unit;
  const perSecond = window / (WINDOW_MINUTES * 60);
  const end = totalSeconds(blocks) * perSecond + SLOT_GAP + SLOT_WIDTH + CONTENT_END;
  return { unit, window, perSecond, content: blocks.length === 0 ? window : Math.max(window, end) };
}

/** A mark every five minutes, from 0 as far as the content goes. */
export function timeTicks(line: Timeline): { x: number; minutes: number }[] {
  const ticks = [];
  for (let minutes = 0; minutes * 60 * line.perSecond <= line.content; minutes += TICK_MINUTES) {
    ticks.push({ x: minutes * 60 * line.perSecond, minutes });
  }
  return ticks;
}

export interface TimeLabel {
  minutes: number;
  x: number;
  anchor: "start" | "middle" | "end";
}

/** A digit of a time mark's number is at most about this share of the label size wide. */
const DIGIT_SHARE = 0.65;

/**
 * The numbers of the time marks with `from` to `to` of the content on screen: one only for
 * a minute that is there, and moved in from an edge that would cut it.
 */
export function timeLabels(
  ticks: readonly { x: number; minutes: number }[],
  from: number,
  to: number,
  size: number,
): TimeLabel[] {
  return ticks.flatMap(({ x, minutes }): TimeLabel[] => {
    // Half a unit of room: a scroll position is rounded.
    if (x < from - 0.5 || x > to + 0.5) return [];
    const half = (String(minutes).length * DIGIT_SHARE * size) / 2;
    if (x - half < from) return [{ minutes, x: from, anchor: "start" }];
    if (x + half > to) return [{ minutes, x: to, anchor: "end" }];
    return [{ minutes, x, anchor: "middle" }];
  });
}

/**
 * A block between two x, its power on the scale of the graph, never thinner than `min`
 * units and never lower than `minHeight` (by default `min`), so a block at 0 W can still
 * be seen.
 */
export function boxOfBlock(
  block: Block,
  x: number,
  end: number,
  base: number,
  min: number,
  minHeight = min,
): BlockBox {
  // One unit less than its time, so two blocks of one zone do not run together.
  const width = Math.max(min, end - x - 1);
  const yStart = Math.min(yOfPower(startPower(block)), base - minHeight);
  const yEnd = Math.min(yOfPower(endPower(block)), base - minHeight);
  if (isIntervals(block)) {
    const parts = partBoxes(block, x, end, base, minHeight);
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

/**
 * Where each block is drawn: as wide as its time, as tall as its power, from x 0. The
 * overview strip squeezes the drawing's height, so it asks for taller low blocks.
 */
export function blockBoxes(
  blocks: readonly Block[],
  perSecond: number,
  minHeight = BLOCK_MIN,
): BlockBox[] {
  let start = 0;
  return blocks.map((block) => {
    const x = start * perSecond;
    start += blockSeconds(block);
    return boxOfBlock(block, x, start * perSecond, GRAPH.base, BLOCK_MIN, minHeight);
  });
}

/** The dashed slot that adds a block: across the window when empty, else right after the last block. */
export function slotBox(blocks: readonly Block[], line: Timeline): Box {
  const last = blocks[blocks.length - 1];
  if (!last) {
    const y = yOfPower(1);
    return { x: 0, y, width: line.window, height: GRAPH.base - y };
  }
  const x = totalSeconds(blocks) * line.perSecond + SLOT_GAP;
  const y = Math.min(yOfPower(endPower(last)), GRAPH.base - SLOT_MIN_HEIGHT);
  return { x, y, width: SLOT_WIDTH, height: GRAPH.base - y };
}
