import { expect, test } from "vitest";
import { categoryOfWorkout, mainSet } from "./category";
import { timeInZones } from "./timeInZones";
import {
  blockKind,
  blockSeconds,
  clampIntervalDuration,
  endPower,
  expand,
  readBlock,
  readBlocks,
  keptBlock,
  maxRepeats,
  newIntervals,
  powerOf,
  RAMP_DEFAULT,
  sameBlocks,
  startPower,
  stepCount,
  totalSeconds,
  wattsOf,
  zoneStretches,
  type Block,
  type IntervalsBlock,
  type RoundStep,
} from "./workout";

const FTP = 205;

/** Whether a value read from a file is a block the app can use. */
const isBlock = (value: unknown) => readBlock(value) !== null;
const part = (watts: number, seconds: number) => ({ power: powerOf(watts, FTP), seconds });
const intervals = (
  work: [number, number],
  recovery: [number, number],
  repeats: number,
): IntervalsBlock => ({
  type: "intervals",
  steps: [part(...work), part(...recovery)],
  repeats,
});
const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: powerOf(watts, FTP),
  seconds,
});

/** Three steps a round: 1:00 at 225 W, 2:00 at 190 W, 2:00 at 105 W. */
const threeSteps: IntervalsBlock = {
  type: "intervals",
  steps: [part(225, 60), part(190, 120), part(105, 120)],
  repeats: 4,
};

/** The canvas's "Sweet Spot 3×12". */
const threeByTwelve = intervals([189, 720], [103, 240], 3);
const sweetSpot: Block[] = [
  { type: "warm-up", ...RAMP_DEFAULT["warm-up"], seconds: 600 },
  threeByTwelve,
  { type: "cool-down", ...RAMP_DEFAULT["cool-down"], seconds: 480 },
];

test("Sweet Spot 3×12 is Threshold · 66 min, as on the board", () => {
  expect(totalSeconds(sweetSpot)).toBe(66 * 60);
  expect(categoryOfWorkout(sweetSpot, FTP)).toBe(4);
});

test("Sweet Spot 3×12 spends 36:00 in Z4, 9:35 in Z2 and 20:25 in Z1: 55, 14 and 31 %", () => {
  const times = timeInZones(sweetSpot, FTP).map(({ zone, seconds, percent }) => [
    zone.id,
    seconds,
    percent,
  ]);
  // The board reads 9:36 and 20:24. The intervals give exactly 36:00 in Z4 and 12:00 in Z1;
  // the second of difference is the ramps', counted a second at a time with the engine's
  // rounding (Z2 is 114 to 154 W at 205 W): 6:31 of the warm-up and 3:04 of the cool-down.
  expect(times).toEqual([
    [1, 20 * 60 + 25, 31],
    [2, 9 * 60 + 35, 14],
    [4, 36 * 60, 55],
  ]);
});

test("an intervals block lasts every round, the last recovery included", () => {
  expect(blockSeconds(threeByTwelve)).toBe(3 * (720 + 240));
  expect(blockSeconds(intervals([300, 15], [100, 15], 1))).toBe(30);
  expect(blockKind(threeByTwelve)).toBe("Intervals");
});

test("an intervals block starts at its first step and ends at its last", () => {
  expect(startPower(threeByTwelve)).toBe(powerOf(189, FTP));
  expect(endPower(threeByTwelve)).toBe(powerOf(103, FTP));
  expect(startPower(threeSteps)).toBe(powerOf(225, FTP));
  expect(endPower(threeSteps)).toBe(powerOf(105, FTP));
});

test("an intervals block expands to a work and a recovery step per round, with its index", () => {
  const steps = expand([steady(150, 300), threeByTwelve], FTP);
  expect(steps).toEqual([
    { start: 0, duration: 300, watts: 150, block: 0 },
    { start: 300, duration: 720, watts: 189, block: 1 },
    { start: 1020, duration: 240, watts: 103, block: 1 },
    { start: 1260, duration: 720, watts: 189, block: 1 },
    { start: 1980, duration: 240, watts: 103, block: 1 },
    { start: 2220, duration: 720, watts: 189, block: 1 },
    { start: 2940, duration: 240, watts: 103, block: 1 },
  ]);
});

test("a round of three steps is ridden in order, every round", () => {
  expect(blockSeconds(threeSteps)).toBe(20 * 60);
  expect(stepCount(threeSteps)).toBe(12);
  const steps = expand([threeSteps, steady(150, 300)], FTP);
  expect(steps.slice(0, 4)).toEqual([
    { start: 0, duration: 60, watts: 225, block: 0 },
    { start: 60, duration: 120, watts: 190, block: 0 },
    { start: 180, duration: 120, watts: 105, block: 0 },
    { start: 300, duration: 60, watts: 225, block: 0 },
  ]);
  expect(steps).toHaveLength(13);
  expect(steps[12]).toEqual({ start: 1200, duration: 300, watts: 150, block: 1 });
  expect(zoneStretches({ ...threeSteps, repeats: 1 }, FTP)).toEqual([
    { zone: 5, seconds: 60 },
    { zone: 4, seconds: 120 },
    { zone: 1, seconds: 120 },
  ]);
});

test("time in zones follows every round; steps in the same zone join", () => {
  expect(zoneStretches(threeByTwelve, FTP)).toEqual([
    { zone: 4, seconds: 720 },
    { zone: 1, seconds: 240 },
    { zone: 4, seconds: 720 },
    { zone: 1, seconds: 240 },
    { zone: 4, seconds: 720 },
    { zone: 1, seconds: 240 },
  ]);
  // 100 W and 110 W are both Z1 at 205 W: one stretch.
  expect(zoneStretches(intervals([110, 60], [100, 60], 4), FTP)).toEqual([
    { zone: 1, seconds: 480 },
  ]);
});

test("intervals are part of the main set: work and recovery give the category", () => {
  expect(mainSet(sweetSpot)).toEqual([threeByTwelve]);
  // Six 1-minute Z6 efforts with 4 minutes in Z1: the recoveries do not dilute the label.
  expect(categoryOfWorkout([intervals([300, 60], [100, 240], 6)], FTP)).toBe(6);
});

test("rounds fit in 3 hours, and there are at most 50", () => {
  const most = (...seconds: number[]) => maxRepeats(seconds.map((each) => ({ seconds: each })));
  expect(most(15, 15)).toBe(50);
  expect(most(720, 240)).toBe(11);
  expect(most(3600, 3600)).toBe(1);
  expect(most(90, 90)).toBe(50);
  expect(most(120, 120)).toBe(45);
  // 5:00 a round: 36 rounds. Three hours of steps fit once, more never do.
  expect(most(60, 120, 120)).toBe(36);
  expect(most(3600, 3600, 3600)).toBe(1);
  expect(most(3600, 3600, 3600, 15)).toBe(0);
});

test("an intervals block read from a file is checked like any block", () => {
  expect(isBlock(threeByTwelve)).toBe(true);
  expect(isBlock(intervals([300, 15], [100, 3600], 2))).toBe(true);
  expect(isBlock(intervals([300, 3600], [100, 3600], 1))).toBe(true);
  // Whole seconds inside intervals, from 0:15 to 60:00: an imported block keeps its own.
  expect(isBlock(intervals([300, 20], [100, 60], 2))).toBe(true);
  expect(isBlock(intervals([300, 20.5], [100, 60], 2))).toBe(false);
  expect(isBlock(intervals([300, 14], [100, 60], 2))).toBe(false);
  expect(isBlock(intervals([300, 0], [100, 60], 2))).toBe(false);
  expect(isBlock(intervals([300, 3615], [100, 60], 2))).toBe(false);
  // 1 to 50 rounds, and 3 hours at most.
  expect(isBlock(intervals([300, 15], [100, 15], 0))).toBe(false);
  expect(isBlock(intervals([300, 15], [100, 15], 51))).toBe(false);
  expect(isBlock(intervals([300, 15], [100, 15], 2.5))).toBe(false);
  expect(isBlock(intervals([189, 720], [103, 240], 12))).toBe(false);
  // Powers within the limits, in every step.
  const [first, second] = threeByTwelve.steps as [RoundStep, RoundStep];
  expect(isBlock({ ...threeByTwelve, steps: [{ power: 1.6, seconds: 60 }, second] })).toBe(false);
  expect(isBlock({ ...threeByTwelve, steps: [first, { power: -0.1, seconds: 60 }] })).toBe(false);
  expect(isBlock({ ...threeByTwelve, steps: [first, second, null] })).toBe(false);
  // 2 to 6 steps, in a list.
  const round = (count: number) => ({
    ...threeByTwelve,
    steps: Array.from({ length: count }, () => part(150, 60)),
  });
  expect([0, 1, 2, 6, 7].map((count) => isBlock(round(count)))).toEqual([
    false,
    false,
    true,
    true,
    false,
  ]);
  expect(isBlock({ ...threeByTwelve, steps: { 0: first, 1: second, length: 2 } })).toBe(false);
  expect(isBlock({ ...threeByTwelve, steps: null })).toBe(false);
  // A round alone may not pass 3 hours either.
  const long = (seconds: number) => [3600, 3600, seconds, 15].map((each) => part(150, each));
  expect(isBlock({ ...threeByTwelve, steps: long(3585), repeats: 1 })).toBe(true);
  expect(isBlock({ ...threeByTwelve, steps: long(3600), repeats: 1 })).toBe(false);
  // Other blocks too: whole seconds from 0:30.
  expect(isBlock(steady(150, 45))).toBe(true);
  expect(isBlock(steady(150, 29))).toBe(false);
});

test("intervals saved with a work and a recovery are read as a round of two steps", () => {
  const old = {
    type: "intervals",
    work: part(189, 720),
    recovery: part(103, 240),
    repeats: 3,
  };
  expect(readBlock(old)).toEqual(threeByTwelve);
  expect(readBlocks([steady(150, 60), old])).toEqual([steady(150, 60), threeByTwelve]);
  // The limits are the same as for steps, and both parts must be there.
  expect(readBlock({ ...old, work: part(189, 14) })).toBeNull();
  expect(readBlock({ ...old, repeats: 12 })).toBeNull();
  expect(readBlock({ type: "intervals", work: part(189, 720), repeats: 3 })).toBeNull();
  expect(readBlock({ ...old, work: null, recovery: null })).toBeNull();
});

test("one unusable block makes the whole list unusable, and only a list is one", () => {
  expect(readBlocks([steady(150, 60), { type: "steady" }])).toBeNull();
  expect(readBlocks({ 0: steady(150, 60), length: 1 })).toBeNull();
  expect(readBlocks([])).toEqual([]);
});

test("an intervals block read from a file keeps only what the app knows", () => {
  const extra = {
    ...threeByTwelve,
    seconds: 60,
    note: "x",
    steps: threeByTwelve.steps.map((step) => ({ ...step, zone: 4 })),
  };
  expect(keptBlock(extra)).toEqual(threeByTwelve);
  expect(readBlock(extra)).toEqual(threeByTwelve);
});

test("two workouts with intervals are the same only with the same rounds", () => {
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [103, 240], 3)])).toBe(true);
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [103, 240], 4)])).toBe(false);
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [104, 240], 3)])).toBe(false);
  expect(sameBlocks([threeByTwelve], [intervals([189, 705], [103, 240], 3)])).toBe(false);
  const [first, second] = threeSteps.steps as [RoundStep, RoundStep];
  const { steps } = threeSteps;
  expect(sameBlocks([threeSteps], [{ ...threeSteps, steps: [...steps] }])).toBe(true);
  expect(sameBlocks([threeSteps], [{ ...threeSteps, steps: [first, second] }])).toBe(false);
  expect(sameBlocks([{ ...threeSteps, steps: [first, second] }], [threeSteps])).toBe(false);
  expect(sameBlocks([threeSteps], [{ ...threeSteps, steps: [...steps].reverse() }])).toBe(false);
  expect(sameBlocks([threeByTwelve], [steady(189, 2880)])).toBe(false);
  expect(sameBlocks([steady(189, 2880)], [threeByTwelve])).toBe(false);
});

test("new intervals: 5 rounds of 3:00 at the power a tap on Z5, then on Z1, gives", () => {
  const block = newIntervals(FTP);
  expect(block.steps.map(({ power, seconds }) => [wattsOf(power, FTP), seconds])).toEqual([
    [230, 180],
    [105, 180],
  ]);
  expect(block.repeats).toBe(5);
  expect(isBlock(block)).toBe(true);
});

test("a step of a round is rounded to 15 s and kept from 0:15 to 60:00", () => {
  expect(clampIntervalDuration(20)).toBe(15);
  expect(clampIntervalDuration(23)).toBe(30);
  expect(clampIntervalDuration(0)).toBe(15);
  expect(clampIntervalDuration(4500)).toBe(3600);
  expect(clampIntervalDuration(705)).toBe(705);
});
