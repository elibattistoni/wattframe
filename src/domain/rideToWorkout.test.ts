import { expect, test } from "vitest";
import { recordedRide } from "../test/recordedRide";
import { rideTargets, type TargetStretch } from "./rideDetail";
import { rideToBlocks } from "./rideToWorkout";
import {
  BLOCKS_MAX,
  DURATION_MAX,
  WORKOUT_SECONDS_MAX,
  readBlock,
  totalSeconds,
  wattsOf,
  type Block,
} from "./workout";

// FTP 200: Z1 to 110 W, Z2 to 150 W, Z3 to 180 W, Z4 to 210 W.
const FTP = 200;

const steady = (watts: number, seconds: number): TargetStretch => ({
  kind: "steady",
  watts,
  seconds,
});

/** The blocks in watts at the ride's FTP, as the Builder would show them. */
function inWatts(blocks: Block[] | null) {
  return (blocks ?? []).map((block) =>
    block.type === "steady"
      ? [block.type, wattsOf(block.power, FTP), block.seconds]
      : block.type === "intervals"
        ? [block.type]
        : [block.type, wattsOf(block.from, FTP), wattsOf(block.to, FTP), block.seconds],
  );
}

test("a ride's targets: steady joined by watts, a ramp by its step, a zone change's ramp as its zone", () => {
  const ride = recordedRide(
    [
      {
        seconds: 120,
        watts: 140,
        target: { watts: 90, toWatts: 150, seconds: 60, label: "warm-up" },
      },
      { seconds: 30, watts: 170, target: { watts: 170, label: "Z3" } },
      { seconds: 20, watts: 175, target: { watts: 175, label: "Z3" } },
      { seconds: 30, watts: 200, target: { watts: 175, toWatts: 200, seconds: 3, label: "Z4" } },
    ],
    { ftp: FTP },
  );
  expect(rideTargets(ride)).toEqual([
    { kind: "ramp", label: "warm-up", fromW: 90, toW: 150, seconds: 60 },
    // The engine holds the warm-up's last power on its step.
    { kind: "steady", watts: 150, seconds: 60 },
    { kind: "steady", watts: 170, seconds: 30 },
    { kind: "steady", watts: 175, seconds: 20 },
    { kind: "steady", watts: 200, seconds: 30 },
  ]);
});

test("paused seconds are not ridden: they are no part of any target", () => {
  const ride = recordedRide(
    [
      { seconds: 60, watts: 140, target: { watts: 140, label: "Z2" } },
      { seconds: 30, watts: 0, state: "paused" },
      { seconds: 60, watts: 140 },
    ],
    { ftp: FTP },
  );
  expect(rideTargets(ride)).toEqual([{ kind: "steady", watts: 140, seconds: 120 }]);
});

test("a ramp left early ends at the power it had reached", () => {
  const ride = recordedRide(
    [
      {
        seconds: 30,
        watts: 100,
        target: { watts: 90, toWatts: 150, seconds: 60, label: "warm-up" },
      },
      { seconds: 60, watts: 170, target: { watts: 170, label: "Z3" } },
    ],
    { ftp: FTP },
  );
  expect(rideTargets(ride)[0]).toEqual({
    kind: "ramp",
    label: "warm-up",
    fromW: 90,
    toW: 120,
    seconds: 30,
  });
});

test("rule 2: a stretch under 30 s goes to the one after it, or the one before when last", () => {
  const blocks = rideToBlocks(
    [steady(140, 300), steady(170, 10), steady(200, 300), steady(240, 20)],
    FTP,
  );
  // 10 s at 170 W goes to the 200 W after it; 20 s at the end, to the 200 W before it.
  expect(inWatts(blocks)).toEqual([
    ["steady", 140, 300],
    ["steady", 200, 330],
  ]);
});

test("rule 3: steady targets in one zone, at most 10 W apart, join at their time-weighted average", () => {
  // 170 W for 4 minutes and 180 W for 2: 173.3 W, rounded to 175 W.
  expect(inWatts(rideToBlocks([steady(170, 240), steady(180, 120)], FTP))).toEqual([
    ["steady", 175, 360],
  ]);
  // 15 W apart: two blocks.
  expect(inWatts(rideToBlocks([steady(155, 240), steady(170, 120)], FTP))).toEqual([
    ["steady", 155, 240],
    ["steady", 170, 120],
  ]);
  // 10 W apart but in two zones (Z2 ends at 150 W): two blocks.
  expect(inWatts(rideToBlocks([steady(145, 240), steady(155, 120)], FTP))).toEqual([
    ["steady", 145, 240],
    ["steady", 155, 120],
  ]);
});

test("rule 3: 5 W steps cannot creep: a group is at most 10 W wide in all", () => {
  expect(
    inWatts(
      rideToBlocks([steady(155, 120), steady(160, 120), steady(165, 120), steady(170, 120)], FTP),
    ),
  ).toEqual([
    ["steady", 160, 360],
    ["steady", 170, 120],
  ]);
});

test("a block alone keeps its exact target", () => {
  expect(inWatts(rideToBlocks([steady(167, 600)], FTP))).toEqual([["steady", 167, 600]]);
});

test("rule 4: durations on 30 s steps; the longest block makes the total the ride's", () => {
  // 7:15 + 2:45 + 1:45 = 11:45 ridden, 12:00 on the steps. Alone they round to 7:30, 3:00
  // and 2:00 (12:30): the longest gives back 30 s.
  const blocks = rideToBlocks([steady(100, 435), steady(170, 165), steady(240, 105)], FTP);
  expect(inWatts(blocks)).toEqual([
    ["steady", 100, 420],
    ["steady", 170, 180],
    ["steady", 240, 120],
  ]);
  expect(totalSeconds(blocks ?? [])).toBe(720);
});

test("rule 5: a warm-up and a cool-down stay ramps, as ridden", () => {
  const blocks = rideToBlocks(
    [
      { kind: "ramp", label: "warm-up", fromW: 90, toW: 150, seconds: 600 },
      steady(170, 1200),
      { kind: "ramp", label: "cool-down", fromW: 170, toW: 110, seconds: 300 },
    ],
    FTP,
  );
  expect(inWatts(blocks)).toEqual([
    ["warm-up", 90, 150, 600],
    ["steady", 170, 1200],
    ["cool-down", 170, 110, 300],
  ]);
});

test("rule 6: repeated efforts stay blocks of their own", () => {
  const efforts = [steady(240, 180), steady(100, 120), steady(240, 180), steady(100, 120)];
  expect(rideToBlocks(efforts, FTP)).toHaveLength(4);
});

test("rule 7: targets are shares of the ride's FTP", () => {
  const blocks = rideToBlocks([steady(150, 600)], 250);
  expect(blocks).toEqual([{ type: "steady", power: 0.6, seconds: 600 }]);
});

test("a ride under 30 s still gives one block of 30 s", () => {
  expect(inWatts(rideToBlocks([steady(140, 8), steady(170, 12)], FTP))).toEqual([
    ["steady", 170, 30],
  ]);
});

test("nothing ridden gives no blocks", () => {
  expect(rideToBlocks([], FTP)).toBeNull();
});

test("a block over 3 hours is cut into blocks the Builder takes", () => {
  const blocks = rideToBlocks([steady(140, 4 * 3600 + 900)], FTP) ?? [];
  expect(blocks.map((block) => (block.type === "steady" ? block.seconds : 0))).toEqual([
    7650, 7650,
  ]);
  expect(
    blocks.every((block) => readBlock(block) !== null && totalSeconds([block]) <= DURATION_MAX),
  ).toBe(true);
});

test("past 100 blocks the shortest join their neighbours", () => {
  const many: TargetStretch[] = [];
  for (let i = 0; i < 130; i++) many.push(steady(i % 2 === 0 ? 100 : 240, i < 30 ? 60 : 120));
  const blocks = rideToBlocks(many, FTP) ?? [];
  expect(blocks).toHaveLength(BLOCKS_MAX);
  expect(totalSeconds(blocks)).toBe(30 * 60 + 100 * 120);
  expect(blocks.every(readBlock)).toBe(true);
});

test("every block made is one the Builder takes", () => {
  const ride = recordedRide(
    [
      {
        seconds: 600,
        watts: 120,
        target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
      },
      { seconds: 7, watts: 160, target: { watts: 160, label: "Z3" } },
      { seconds: 400, watts: 300, target: { watts: 300, label: "Z6" } },
      { seconds: 95, watts: 120, target: { watts: 120, label: "Z2" } },
    ],
    { ftp: FTP },
  );
  const blocks = rideToBlocks(rideTargets(ride), FTP) ?? [];
  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks.every(readBlock)).toBe(true);
  expect(totalSeconds(blocks)).toBe(1110);
});

test("the seconds between the last row and the recorded end belong to the last target", () => {
  const ride = recordedRide([{ seconds: 44, watts: 140, target: { watts: 140, label: "Z2" } }], {
    ftp: FTP,
  });
  if (!ride.end) throw new Error("a recorded ride has an end");
  // The ride ended 1.2 s after its last row: 45.2 s ridden, which rounds to 1:00, not 0:30.
  ride.end.workoutMs = 45_200;
  const targets = rideTargets(ride);
  expect(targets).toHaveLength(1);
  expect(targets[0]?.seconds).toBeCloseTo(45.2);
  expect(totalSeconds(rideToBlocks(targets, FTP) ?? [])).toBe(60);

  // A damaged end (not a number, or not after the start) adds nothing.
  ride.end.workoutMs = Number.NaN;
  expect(rideTargets(ride)[0]?.seconds).toBe(44);
  ride.end.workoutMs = 0;
  expect(rideTargets(ride)[0]?.seconds).toBe(44);
});

test("a ride longer than the engine rides a plan for, or with a damaged clock, gives no blocks", () => {
  // 24 h is the longest plan the engine starts; 24 h 00:30 is not one.
  expect(totalSeconds(rideToBlocks([steady(140, WORKOUT_SECONDS_MAX)], FTP) ?? [])).toBe(
    WORKOUT_SECONDS_MAX,
  );
  expect(rideToBlocks([steady(140, WORKOUT_SECONDS_MAX + 30)], FTP)).toBeNull();
  // A clock read from a damaged file: answered at once, without making millions of blocks.
  expect(rideToBlocks([steady(140, 1e12)], FTP)).toBeNull();
  expect(rideToBlocks([steady(140, Number.POSITIVE_INFINITY)], FTP)).toBeNull();
  expect(rideToBlocks([steady(140, Number.NaN)], FTP)).toBeNull();
});
