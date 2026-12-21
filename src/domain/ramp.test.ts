import { expect, test } from "vitest";
import { categoryOfWorkout, mainSet } from "./category";
import { timeInZones } from "./timeInZones";
import {
  expand,
  readBlock,
  keptBlock,
  powerOf,
  RAMP_DEFAULT,
  rampWattsAt,
  sameBlocks,
  secondsInZones,
  wattsOf,
  zoneStretches,
  type Block,
  type RampBlock,
} from "./workout";

/** Whether a value read from a file is a block the app can use. */
const isBlock = (value: unknown) => readBlock(value) !== null;
import { suggestName } from "./workoutName";

const FTP = 205;
const warmUp: RampBlock = { type: "warm-up", ...RAMP_DEFAULT["warm-up"], seconds: 600 };
const coolDown: RampBlock = { type: "cool-down", ...RAMP_DEFAULT["cool-down"], seconds: 480 };
const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: powerOf(watts, FTP),
  seconds,
});

test("a new warm-up is 45 % to 75 % of the FTP: 92 to 154 W at 205 W", () => {
  expect(wattsOf(warmUp.from, FTP)).toBe(92);
  expect(wattsOf(warmUp.to, FTP)).toBe(154);
});

test("a new cool-down is 65 % to 40 % of the FTP: 133 to 82 W at 205 W", () => {
  expect(wattsOf(coolDown.from, FTP)).toBe(133);
  expect(wattsOf(coolDown.to, FTP)).toBe(82);
});

test("a ramp's target is a straight line between whole watts, rounded a half up", () => {
  expect(rampWattsAt(92, 154, 600, 0)).toBe(92);
  expect(rampWattsAt(92, 154, 600, 300)).toBe(123);
  expect(rampWattsAt(92, 154, 600, 600)).toBe(154);
  // 100 + 1 × 0.5 = 100.5: up, as Kotlin's roundToInt does.
  expect(rampWattsAt(100, 101, 60, 30)).toBe(101);
  // Down too: 101 − 1 × 0.5 = 100.5, up to 101.
  expect(rampWattsAt(101, 100, 60, 30)).toBe(101);
  expect(rampWattsAt(133, 82, 480, 480)).toBe(82);
  // A half only on paper: 3 + 204 × 325/600 is 113.49999999999999 as computed, so 113 W, as
  // Kotlin gives it too (RequestsTest).
  expect(rampWattsAt(3, 207, 600, 325)).toBe(113);
});

test("a ramp expands to one step with the whole watts of both ends", () => {
  expect(expand([warmUp, steady(170, 1200), coolDown], FTP)).toEqual([
    { start: 0, duration: 600, watts: 92, toWatts: 154, block: 0 },
    { start: 600, duration: 1200, watts: 170, block: 1 },
    { start: 1800, duration: 480, watts: 133, toWatts: 82, block: 2 },
  ]);
});

test("a ramp spends in each zone the seconds the engine gives it there", () => {
  // 92 → 154 W over 600 s: the target is 113 W (top of Z1) up to second 208, 114 W from 209.
  expect(zoneStretches(warmUp, FTP)).toEqual([
    { zone: 1, seconds: 209 },
    { zone: 2, seconds: 391 },
  ]);
  for (let at = 0; at < 600; at++) {
    const watts = rampWattsAt(92, 154, 600, at);
    expect(watts <= 113).toBe(at <= 208);
  }
  // A cool-down goes the other way: Z2 first.
  expect(zoneStretches(coolDown, FTP).map((stretch) => stretch.zone)).toEqual([2, 1]);
  expect(zoneStretches(coolDown, FTP).reduce((sum, part) => sum + part.seconds, 0)).toBe(480);
});

test("a ramp that stays in one zone is one stretch; a steady block is always one", () => {
  const flat: RampBlock = { type: "warm-up", from: 0.3, to: 0.5, seconds: 300 };
  expect(zoneStretches(flat, FTP)).toEqual([{ zone: 1, seconds: 300 }]);
  expect(zoneStretches(steady(170, 1200), FTP)).toEqual([{ zone: 3, seconds: 1200 }]);
});

test("time in zones counts the ramps, a second at a time", () => {
  const seconds = secondsInZones([warmUp, steady(170, 1200), coolDown], FTP);
  const cool = zoneStretches(coolDown, FTP);
  expect(seconds[1]).toBe(209 + (cool[1]?.seconds ?? 0));
  expect(seconds[2]).toBe(391 + (cool[0]?.seconds ?? 0));
  expect(seconds[3]).toBe(1200);
  const zones = timeInZones([warmUp, steady(170, 1200), coolDown], FTP);
  expect(zones.map((each) => each.zone.id)).toEqual([1, 2, 3]);
  expect(zones.reduce((sum, each) => sum + each.percent, 0)).toBe(100);
});

test("warm-up and cool-down are left out of the category", () => {
  // Ramps through Z2 around 20 minutes in Z4: Threshold.
  const blocks = [warmUp, steady(200, 1200), coolDown];
  expect(mainSet(blocks)).toEqual([blocks[1]]);
  expect(categoryOfWorkout(blocks, FTP)).toBe(4);
  // With the ramps counted, a short main set in Z3 would lose to their time in Z2.
  const short = [warmUp, steady(170, 120), coolDown];
  expect(categoryOfWorkout(short, FTP)).toBe(3);
});

test("a workout that is only warm-up and cool-down is its own main set", () => {
  expect(mainSet([warmUp, coolDown])).toEqual([warmUp, coolDown]);
  expect(categoryOfWorkout([warmUp, coolDown], FTP)).toBe(2);
});

test("a ramp is never the main block of the suggested name", () => {
  expect(suggestName([warmUp, steady(200, 1200), coolDown], FTP)).toBe("20′ Threshold");
  expect(suggestName([warmUp, coolDown], FTP)).toBe("Endurance");
});

test("a ramp read from a file is valid only with both powers inside the limits", () => {
  expect(isBlock(warmUp)).toBe(true);
  expect(isBlock(coolDown)).toBe(true);
  expect(isBlock({ type: "warm-up", from: 0, to: 1.5, seconds: 30 })).toBe(true);
  expect(isBlock({ type: "warm-up", from: 0.45, seconds: 600 })).toBe(false);
  expect(isBlock({ type: "cool-down", from: 0.65, to: 1.6, seconds: 600 })).toBe(false);
  expect(isBlock({ type: "cool-down", from: -0.1, to: 0.4, seconds: 600 })).toBe(false);
  // Durations are whole seconds: an imported ramp keeps its own, off the Builder's steps.
  expect(isBlock({ type: "warm-up", from: 0.45, to: 0.75, seconds: 45 })).toBe(true);
  expect(isBlock({ type: "warm-up", from: 0.45, to: 0.75, seconds: 45.5 })).toBe(false);
  expect(isBlock({ type: "ramp", from: 0.45, to: 0.75, seconds: 600 })).toBe(false);
  // A steady block needs its power, whatever else it has.
  expect(isBlock({ type: "steady", from: 0.45, to: 0.75, seconds: 600 })).toBe(false);
});

test("only what the app knows of a block is kept", () => {
  expect(keptBlock({ ...warmUp, power: 1, note: "x" } as Block)).toEqual(warmUp);
  expect(keptBlock({ type: "steady", power: 0.5, seconds: 60, from: 1 } as Block)).toEqual({
    type: "steady",
    power: 0.5,
    seconds: 60,
  });
});

test("two workouts are the same only with the same ramps", () => {
  expect(sameBlocks([warmUp], [{ ...warmUp }])).toBe(true);
  expect(sameBlocks([warmUp], [{ ...warmUp, to: 0.8 }])).toBe(false);
  expect(sameBlocks([warmUp], [{ ...warmUp, type: "cool-down" }])).toBe(false);
  expect(sameBlocks([warmUp], [steady(92, 600)])).toBe(false);
});
