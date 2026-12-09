import { expect, test } from "vitest";
import { categoryOfWorkout, mainSet } from "./category";
import { timeInZones } from "./timeInZones";
import {
  blockKind,
  blockSeconds,
  clampIntervalDuration,
  endPower,
  expand,
  isBlock,
  keptBlock,
  maxRepeats,
  newIntervals,
  powerOf,
  RAMP_DEFAULT,
  sameBlocks,
  startPower,
  totalSeconds,
  wattsOf,
  zoneStretches,
  type Block,
  type IntervalsBlock,
} from "./workout";

const FTP = 205;
const part = (watts: number, seconds: number) => ({ power: powerOf(watts, FTP), seconds });
const intervals = (
  work: [number, number],
  recovery: [number, number],
  repeats: number,
): IntervalsBlock => ({
  type: "intervals",
  work: part(...work),
  recovery: part(...recovery),
  repeats,
});
const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: powerOf(watts, FTP),
  seconds,
});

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

test("an intervals block starts at its work and ends at its recovery", () => {
  expect(startPower(threeByTwelve)).toBe(powerOf(189, FTP));
  expect(endPower(threeByTwelve)).toBe(powerOf(103, FTP));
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

test("time in zones follows every round; parts in the same zone join", () => {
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
  expect(maxRepeats(15, 15)).toBe(50);
  expect(maxRepeats(720, 240)).toBe(11);
  expect(maxRepeats(3600, 3600)).toBe(1);
  expect(maxRepeats(90, 90)).toBe(50);
  expect(maxRepeats(120, 120)).toBe(45);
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
  // Powers within the limits; both parts there.
  expect(isBlock({ ...threeByTwelve, work: { power: 1.6, seconds: 60 } })).toBe(false);
  expect(isBlock({ ...threeByTwelve, recovery: { power: -0.1, seconds: 60 } })).toBe(false);
  expect(isBlock({ type: "intervals", work: part(189, 720), repeats: 3 })).toBe(false);
  expect(isBlock({ type: "intervals", work: null, recovery: null, repeats: 3 })).toBe(false);
  // Other blocks too: whole seconds from 0:30.
  expect(isBlock(steady(150, 45))).toBe(true);
  expect(isBlock(steady(150, 29))).toBe(false);
});

test("an intervals block read from a file keeps only what the app knows", () => {
  const extra = {
    ...threeByTwelve,
    seconds: 60,
    note: "x",
    work: { ...threeByTwelve.work, zone: 4 },
  } as Block;
  expect(keptBlock(extra)).toEqual(threeByTwelve);
});

test("two workouts with intervals are the same only with the same rounds", () => {
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [103, 240], 3)])).toBe(true);
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [103, 240], 4)])).toBe(false);
  expect(sameBlocks([threeByTwelve], [intervals([189, 720], [104, 240], 3)])).toBe(false);
  expect(sameBlocks([threeByTwelve], [intervals([189, 705], [103, 240], 3)])).toBe(false);
  expect(sameBlocks([threeByTwelve], [steady(189, 2880)])).toBe(false);
  expect(sameBlocks([steady(189, 2880)], [threeByTwelve])).toBe(false);
});

test("new intervals: 5 rounds of 3:00 at the power a tap on Z5, then on Z1, gives", () => {
  const block = newIntervals(FTP);
  expect(wattsOf(block.work.power, FTP)).toBe(230);
  expect(wattsOf(block.recovery.power, FTP)).toBe(105);
  expect([block.work.seconds, block.recovery.seconds, block.repeats]).toEqual([180, 180, 5]);
  expect(isBlock(block)).toBe(true);
});

test("a work or a recovery is rounded to 15 s and kept from 0:15 to 60:00", () => {
  expect(clampIntervalDuration(20)).toBe(15);
  expect(clampIntervalDuration(23)).toBe(30);
  expect(clampIntervalDuration(0)).toBe(15);
  expect(clampIntervalDuration(4500)).toBe(3600);
  expect(clampIntervalDuration(705)).toBe(705);
});
