import { expect, test } from "vitest";
import type { Block } from "../../domain/workout";
import {
  axisMinutes,
  axisTicks,
  blockBoxes,
  blockZones,
  GRAPH,
  slotBox,
  xOfSeconds,
  yOfPower,
  zoneBands,
} from "./graph";

const steady = (power: number, seconds: number): Block => ({ type: "steady", power, seconds });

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

test("the time axis fits short drafts, then grows by half hours beyond 60 minutes", () => {
  expect(axisMinutes(0)).toBe(60);
  expect(axisMinutes(30)).toBe(5);
  expect(axisMinutes(300)).toBe(5);
  expect(axisMinutes(301)).toBe(10);
  expect(axisMinutes(601)).toBe(15);
  expect(axisMinutes(1801)).toBe(40);
  expect(axisMinutes(86400)).toBe(1440);
  for (const axis of [5, 10, 15, 20, 25, 30, 40, 50, 60, 90, 120, 1440]) {
    const ticks = axisTicks(axis);
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(ticks.every(({ minutes }) => Number.isInteger(minutes))).toBe(true);
    expect(ticks.at(-1)).toEqual({ x: GRAPH.right, minutes: axis });
  }
  expect(axisMinutes(3600)).toBe(60);
  expect(axisMinutes(3630)).toBe(90);
  expect(axisMinutes(5400)).toBe(90);
  expect(axisMinutes(3 * 3600)).toBe(180);
  expect(axisTicks(60).map(({ x, minutes }) => [x, minutes])).toEqual([
    [34, 0],
    [82, 10],
    [130, 20],
    [178, 30],
    [226, 40],
    [274, 50],
    [322, 60],
  ]);
  expect(axisTicks(90).map(({ minutes }) => minutes)).toEqual([0, 15, 30, 45, 60, 75, 90]);
  expect(xOfSeconds(2700, 90)).toBe(178);
});

test("a block is as wide as its time and as tall as its power, as on the board", () => {
  // The board's second block: 10 minutes after a 10 minute block.
  const boxes = blockBoxes([steady(0.5, 600), steady(0.683, 600)], 60);
  expect(boxes[1]?.x).toBe(82);
  expect(boxes[1]?.width).toBe(47);
  expect(boxes[1]?.y).toBeCloseTo(88.9, 0);
  expect((boxes[1]?.y ?? 0) + (boxes[1]?.height ?? 0)).toBe(176);
});

test("a block of 30 seconds or of 0 W can still be seen", () => {
  const [short, flat] = blockBoxes([steady(1, 30), steady(0, 600)], 180);
  expect(short?.width).toBe(2);
  expect(flat?.height).toBe(2);
});

test("the empty slot covers the plot up to the FTP line", () => {
  expect(slotBox([], 60)).toEqual({ x: 34, y: yOfPower(1), width: 288, height: 176 - yOfPower(1) });
});

test("the slot after the last block is as tall as that block, and never too low to tap", () => {
  const high = slotBox([steady(0.75, 600)], 60);
  expect(high.x).toBe(84);
  expect(high.width).toBe(55);
  expect(high.y).toBeCloseTo(80.3, 1);
  expect(high.y + high.height).toBe(176);

  const low = slotBox([steady(0.1, 600)], 60);
  expect(low.height).toBe(55);
});

test("the slot stays inside the drawing when the workout fills the axis", () => {
  const slot = slotBox([steady(0.5, 3600)], 60);
  expect(slot.x).toBe(324);
  expect(slot.x + slot.width).toBe(GRAPH.width - 2);
});

test("a warm-up is a slope from its start power to its end power, as on the board", () => {
  const warmUp: Block = { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 };
  const [box] = blockBoxes([warmUp], 60);
  // The board: "34,176 34,118.8 81,80.2 81,176" for 92 → 154 W at 205 W over 10 minutes.
  expect(box?.x).toBe(34);
  expect(box?.width).toBeCloseTo(47, 5);
  expect(box?.yStart).toBeCloseTo(118.8, 0);
  expect(box?.yEnd).toBeCloseTo(80.2, 0);
  // Its top is its higher end, and the slot after it is as tall as where it ends.
  expect(box?.y).toBe(box?.yEnd);
  expect(slotBox([warmUp], 60).y).toBe(box?.yEnd);
});

test("a cool-down slopes down, and its low end never drops out of sight", () => {
  const [box] = blockBoxes([{ type: "cool-down", from: 0.65, to: 0, seconds: 600 }], 60);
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
  const parts = blockBoxes([intervals], 60)[0]?.parts ?? [];
  expect(parts.map(({ step }) => step)).toEqual(Array.from({ length: 5 }, () => [0, 1]).flat());
  expect(parts[0]?.x).toBe(GRAPH.left);
  expect(parts[0]?.width).toBeCloseTo(13.4, 5);
  expect(parts[1]?.x).toBeCloseTo(GRAPH.left + 14.4, 5);
  expect(parts[0]?.y).toBeCloseTo(yOfPower(1.1), 5);
  expect(parts[1]?.y).toBeCloseTo(yOfPower(0.5), 5);
  // The block reaches as high as its work, and the slot after it sits at its recovery.
  expect(blockBoxes([intervals], 60)[0]?.y).toBeCloseTo(yOfPower(1.1), 5);
  expect(slotBox([intervals], 60).y).toBe(Math.min(yOfPower(0.5), GRAPH.base - 55));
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
  const parts = blockBoxes([intervals], 60)[0]?.parts ?? [];
  expect(parts.map(({ step }) => step)).toEqual([0, 1, 2, 0, 1, 2]);
  // The second round starts after 5 minutes: 24 units of the 60-minute axis.
  expect(parts[3]?.x).toBeCloseTo(GRAPH.left + 24, 5);
  expect(blockZones(intervals, 205)).toEqual({ start: 5, end: 1, steps: [5, 4, 1] });
  expect(blockZones({ type: "steady", power: 0.93, seconds: 60 }, 205)).toEqual({
    start: 4,
    end: 4,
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
  const box = blockBoxes([intervals], 60)[0];
  const parts = box?.parts ?? [];
  expect(parts).toHaveLength(100);
  // 25 minutes are 120 units: the bars share 119, the unit before the next block stays free.
  expect(parts[0]?.width).toBeCloseTo(1.19, 5);
  expect(parts[99]?.x).toBeCloseTo(GRAPH.left + 99 * 1.19, 5);
  expect((parts[99]?.x ?? 0) + (parts[99]?.width ?? 0)).toBeCloseTo(
    (box?.x ?? 0) + (box?.width ?? 0),
    5,
  );
});

/** Each bar starts where the one before it ends, or later, and the last ends in the box. */
function expectInside(blocks: Block[], axis: number, index: number) {
  const box = blockBoxes(blocks, axis)[index];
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
  // One round of 3:00 and 0:15 after an hour: on a 90-minute axis the bars touch.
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
  expectInside(blocks, 90, 1);
});

test("bars thinner than half a unit are never wider than their time", () => {
  // 50 × (3:15 + 0:15) lasts 2:55:00: a recovery is about 0.4 units.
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
  expectInside(blocks, 180, 0);
});
