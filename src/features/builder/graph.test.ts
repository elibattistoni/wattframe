import { expect, test } from "vitest";
import type { Block } from "../../domain/workout";
import {
  blockBoxes,
  blockZones,
  GRAPH,
  slotBox,
  timeline,
  timeLabels,
  timeTicks,
  yOfPower,
  zoneBands,
} from "./graph";

const steady = (power: number, seconds: number): Block => ({ type: "steady", power, seconds });

/** The graph on a 360 px phone and on a 320 px one: 6 px in at each side. */
const PHONE = 348;
const SMALL_PHONE = 308;
/** Units per second of the old 60-minute axis (288 units): the board's own numbers. */
const BOARD = 288 / 3600;
/** A time axis drawn at the board's scale, for the slot. */
const boardLine = { unit: 1, window: 144, perSecond: BOARD, content: 400 };
const minutes = (count: number) => steady(0.6, count * 60);

test("the heights are those of the design board", () => {
  expect(yOfPower(0)).toBe(176);
  expect(yOfPower(1)).toBeCloseTo(48.4, 5);
  expect(yOfPower(0.55)).toBeCloseTo(105.8, 1);
  expect(yOfPower(1.2)).toBeCloseTo(22.9, 1);
  // The highest target does not fit the plot: it stops at the top.
  expect(yOfPower(1.5)).toBe(GRAPH.top);
});

test("the zone bands fill the plot from 0 W to its top, without gaps", () => {
  const bands = zoneBands();
  expect(bands.map(({ zone }) => zone)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(bands[0]?.y).toBeCloseTo(105.8, 1);
  expect((bands[0]?.y ?? 0) + (bands[0]?.height ?? 0)).toBe(176);
  expect(bands[5]?.y).toBe(GRAPH.top);
  bands.slice(1).forEach((band, index) => {
    expect(band.y + band.height).toBeCloseTo(bands[index]?.y ?? 0, 5);
  });
});

test("30 minutes always fill the window: 10.2 px a minute at 360 px, 9 at 320 px", () => {
  const phone = timeline([], PHONE);
  expect(phone.window * phone.unit).toBeCloseTo(307, 0);
  expect(phone.perSecond * 60 * phone.unit).toBeCloseTo(10.2, 1);
  expect(phone.perSecond * 300 * phone.unit).toBeCloseTo(51, 0);
  const small = timeline([], SMALL_PHONE);
  expect(Math.abs(small.window * small.unit - 271)).toBeLessThan(1);
  expect(small.perSecond * 60 * small.unit).toBeCloseTo(9, 1);
  // The window starts after the watt labels' column and ends 16 px from the screen's edge.
  expect((GRAPH.left + phone.window) * phone.unit).toBeCloseTo(PHONE - 10, 5);
});

test("a 61-minute workout keeps the scale of a 59-minute one, and of an empty one", () => {
  const scale = timeline([], PHONE).perSecond;
  for (const length of [5, 30, 59, 60, 61, 90, 180]) {
    expect(timeline([minutes(length)], PHONE).perSecond).toBe(scale);
  }
});

test("the content is the window, or the blocks and the + slot when they are wider", () => {
  const empty = timeline([], PHONE);
  expect(empty.content).toBe(empty.window);
  // 10 minutes and the slot fit in the window: nothing scrolls.
  expect(timeline([minutes(10)], PHONE).content).toBe(empty.window);
  // 30 minutes fill it: the slot after them runs past it.
  const full = timeline([minutes(30)], PHONE);
  expect(full.content).toBeCloseTo(full.window + 2 + 55 + 8, 5);
  const long = timeline([minutes(61)], PHONE);
  expect(long.content).toBeCloseTo(61 * 60 * long.perSecond + 65, 5);
});

test("time marks every 5 minutes, as far as the content goes: at 0, 30, 61 and 95 minutes", () => {
  const marks = (blocks: Block[]) => timeTicks(timeline(blocks, PHONE)).map((t) => t.minutes);
  expect(marks([])).toEqual([0, 5, 10, 15, 20, 25, 30]);
  expect(marks([minutes(30)])).toEqual([0, 5, 10, 15, 20, 25, 30, 35]);
  // 61 minutes and the slot reach past 65 minutes.
  expect(marks([minutes(61)]).at(-1)).toBe(65);
  expect(marks([minutes(95)]).at(-1)).toBe(100);
  // Each mark is where its minute is, from the window's left edge.
  const line = timeline([minutes(61)], PHONE);
  for (const tick of timeTicks(line)) {
    expect(tick.x).toBeCloseTo(tick.minutes * 60 * line.perSecond, 5);
    expect(tick.x).toBeLessThanOrEqual(line.content);
  }
});

test("a time mark's number is shown whole or not at all, at both edges", () => {
  const line = timeline([minutes(61)], PHONE);
  const { window, perSecond } = line;
  const at = (minute: number) => minute * 60 * perSecond;
  const shown = (from: number) => timeLabels(timeTicks(line), from, from + window, 12.3);
  // At the start: 0 and 30 sit on the edges and are moved in, 35 is not on screen yet.
  const start = shown(0);
  expect(start.map((label) => label.minutes)).toEqual([0, 5, 10, 15, 20, 25, 30]);
  expect(start[0]).toEqual({ minutes: 0, x: 0, anchor: "start" });
  expect(start[1]).toEqual({ minutes: 5, x: at(5), anchor: "middle" });
  expect(start.at(-1)).toEqual({ minutes: 30, x: window, anchor: "end" });
  // A little further, 0 has left and 5 is well inside.
  expect(shown(at(1))[0]).toEqual({ minutes: 5, x: at(5), anchor: "middle" });
  // A mark just inside the left edge starts at the edge.
  expect(shown(at(5) - 2)[0]).toEqual({ minutes: 5, x: at(5) - 2, anchor: "start" });
});

test("a block is as wide as its time and as tall as its power, as on the board", () => {
  // The board's second block: 10 minutes after a 10 minute block.
  const boxes = blockBoxes([steady(0.5, 600), steady(0.683, 600)], BOARD);
  expect(boxes[1]?.x).toBe(48);
  expect(boxes[1]?.width).toBe(47);
  expect(boxes[1]?.y).toBeCloseTo(88.9, 0);
  expect((boxes[1]?.y ?? 0) + (boxes[1]?.height ?? 0)).toBe(176);
});

test("a block of 30 seconds or of 0 W can still be seen", () => {
  const [short, flat] = blockBoxes([steady(1, 30), steady(0, 600)], BOARD / 3);
  expect(short?.width).toBe(2);
  expect(flat?.height).toBe(2);
});

test("the empty slot covers the window up to the FTP line", () => {
  expect(slotBox([], boardLine)).toEqual({
    x: 0,
    y: yOfPower(1),
    width: 144,
    height: 176 - yOfPower(1),
  });
});

test("a low block is at least 2 units tall, or as tall as the strip asks", () => {
  const [graph] = blockBoxes([steady(0, 600)], BOARD);
  const [strip] = blockBoxes([steady(0, 600)], BOARD, 16.8);
  expect(graph?.height).toBe(2);
  expect(strip?.height).toBeCloseTo(16.8, 5);
  // The width does not change.
  expect(strip?.width).toBe(graph?.width);
});

test("the slot after the last block is as tall as that block, and never too low to tap", () => {
  const high = slotBox([steady(0.75, 600)], boardLine);
  expect(high.x).toBe(50);
  expect(high.width).toBe(55);
  expect(high.y).toBeCloseTo(80.3, 1);
  expect(high.y + high.height).toBe(176);

  const low = slotBox([steady(0.1, 600)], boardLine);
  expect(low.height).toBe(55);
});

test("the slot after a long workout ends 8 units before the end of the content", () => {
  const line = timeline([steady(0.5, 3660)], PHONE);
  const slot = slotBox([steady(0.5, 3660)], line);
  expect(slot.x + slot.width + 8).toBeCloseTo(line.content, 5);
});

test("a warm-up is a slope from its start power to its end power, as on the board", () => {
  const warmUp: Block = { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 };
  const [box] = blockBoxes([warmUp], BOARD);
  // The board: "34,176 34,118.8 81,80.2 81,176" for 92 → 154 W at 205 W over 10 minutes,
  // here from the window's left edge.
  expect(box?.x).toBe(0);
  expect(box?.width).toBeCloseTo(47, 5);
  expect(box?.yStart).toBeCloseTo(118.8, 0);
  expect(box?.yEnd).toBeCloseTo(80.2, 0);
  // Its top is its higher end, and the slot after it is as tall as where it ends.
  expect(box?.y).toBe(box?.yEnd);
  expect(slotBox([warmUp], boardLine).y).toBe(box?.yEnd);
});

test("a cool-down slopes down, and its low end never drops out of sight", () => {
  const [box] = blockBoxes([{ type: "cool-down", from: 0.65, to: 0, seconds: 600 }], BOARD);
  expect(box?.yStart).toBeCloseTo(176 - 0.65 * 127.6, 5);
  expect(box?.yEnd).toBe(174);
  expect(box?.y).toBe(box?.yStart);
});

test("intervals are a bar per step of every round, as wide as their time, a unit apart", () => {
  const intervals: Block = {
    type: "intervals",
    steps: [
      { power: 1.1, seconds: 180 },
      { power: 0.5, seconds: 180 },
    ],
    repeats: 5,
  };
  // 3 minutes of a 60-minute axis are 14.4 units: a bar of 13.4 and a unit of room.
  const parts = blockBoxes([intervals], BOARD)[0]?.parts ?? [];
  expect(parts.map(({ step }) => step)).toEqual(Array.from({ length: 5 }, () => [0, 1]).flat());
  expect(parts[0]?.x).toBe(0);
  expect(parts[0]?.width).toBeCloseTo(13.4, 5);
  expect(parts[1]?.x).toBeCloseTo(14.4, 5);
  expect(parts[0]?.y).toBeCloseTo(yOfPower(1.1), 5);
  expect(parts[1]?.y).toBeCloseTo(yOfPower(0.5), 5);
  // The block reaches as high as its work, and the slot after it sits at its recovery.
  expect(blockBoxes([intervals], BOARD)[0]?.y).toBeCloseTo(yOfPower(1.1), 5);
  expect(slotBox([intervals], boardLine).y).toBe(Math.min(yOfPower(0.5), GRAPH.base - 55));
});

test("a round of three steps has three bars, each in its own zone", () => {
  const intervals: Block = {
    type: "intervals",
    steps: [
      { power: 1.1, seconds: 60 },
      { power: 0.93, seconds: 120 },
      { power: 0.5, seconds: 120 },
    ],
    repeats: 2,
  };
  const parts = blockBoxes([intervals], BOARD)[0]?.parts ?? [];
  expect(parts.map(({ step }) => step)).toEqual([0, 1, 2, 0, 1, 2]);
  // The second round starts after 5 minutes: 24 units of the 60-minute axis.
  expect(parts[3]?.x).toBeCloseTo(24, 5);
  expect(blockZones(intervals, 205)).toEqual({ start: 5, end: 1, steps: [5, 4, 1] });
  expect(blockZones({ type: "steady", power: 0.93, seconds: 60 }, 205)).toEqual({
    start: 4,
    end: 4,
    steps: [],
  });
});

test("bars thinner than 3 units touch, so many short rounds still fill their time", () => {
  const intervals: Block = {
    type: "intervals",
    steps: [
      { power: 1.2, seconds: 15 },
      { power: 0.5, seconds: 15 },
    ],
    repeats: 50,
  };
  const box = blockBoxes([intervals], BOARD)[0];
  const parts = box?.parts ?? [];
  expect(parts).toHaveLength(100);
  // 25 minutes are 120 units: the bars share 119, the unit before the next block stays free.
  expect(parts[0]?.width).toBeCloseTo(1.19, 5);
  expect(parts[99]?.x).toBeCloseTo(99 * 1.19, 5);
  expect((parts[99]?.x ?? 0) + (parts[99]?.width ?? 0)).toBeCloseTo(
    (box?.x ?? 0) + (box?.width ?? 0),
    5,
  );
});

/** Each bar starts where the one before it ends, or later, and the last ends in the box. */
function expectInside(blocks: Block[], perSecond: number, index: number) {
  const box = blockBoxes(blocks, perSecond)[index];
  const parts = box?.parts ?? [];
  expect(parts.length).toBeGreaterThan(0);
  for (const [i, part] of parts.entries()) {
    expect(part.width).toBeGreaterThan(0);
    const next = parts[i + 1];
    if (next) expect(part.x + part.width).toBeLessThanOrEqual(next.x + 1e-9);
  }
  const last = parts.at(-1);
  expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(
    (box?.x ?? 0) + (box?.width ?? 0) + 1e-9,
  );
}

test("a short last recovery ends inside the block's box, where a tap still reaches it", () => {
  // One round of 3:00 and 0:15 after an hour: at a third less than the board's scale the
  // bars touch.
  const blocks: Block[] = [
    { type: "steady", power: 0.65, seconds: 3600 },
    {
      type: "intervals",
      steps: [
        { power: 1.1, seconds: 180 },
        { power: 0.5, seconds: 15 },
      ],
      repeats: 1,
    },
  ];
  expectInside(blocks, (BOARD * 60) / 90, 1);
});

test("bars thinner than half a unit are never wider than their time", () => {
  // 50 × (3:15 + 0:15) at a third of the board's scale: a recovery is about 0.4 units.
  const blocks: Block[] = [
    {
      type: "intervals",
      steps: [
        { power: 1.1, seconds: 195 },
        { power: 0.5, seconds: 15 },
      ],
      repeats: 50,
    },
  ];
  expectInside(blocks, BOARD / 3, 0);
});
