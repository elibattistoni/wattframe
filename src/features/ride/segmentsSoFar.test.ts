import { expect, test } from "vitest";
import type { EngineState } from "../../platform/engine";
import { recordedRide } from "../../test/recordedRide";
import { finishedSegments, liveSegment, segmentKey, type LiveSegment } from "./segmentsSoFar";

// FTP 205: Z2 114–154 W, Z3 155–185 W, Z4 186–215 W.
const FTP = 205;

const state = (changes: Partial<EngineState>): EngineState =>
  ({
    targetW: 170,
    stepIndex: 0,
    stepLabel: "Z3",
    stepRemainingMs: null,
    ...changes,
  }) as EngineState;

test("the segment the ride is in: a running ramp is its step, anything else its zone", () => {
  expect(liveSegment(state({}), FTP)).toEqual({ kind: "steady", zone: 3 });
  expect(
    liveSegment(state({ stepLabel: "warm-up", stepRemainingMs: 5_000, stepIndex: 2 }), FTP),
  ).toEqual({ kind: "ramp", stepIndex: 2 });
  // A warm-up that ended holds its power: the zone of that power.
  expect(liveSegment(state({ stepLabel: "warm-up", targetW: 154 }), FTP)).toEqual({
    kind: "steady",
    zone: 2,
  });
  // A zone change's 3 s ramp is already the zone it goes to.
  expect(
    liveSegment(state({ stepLabel: "Z4", targetW: 175, stepRemainingMs: 2_000 }), FTP),
  ).toEqual({ kind: "steady", zone: 4 });
  expect(liveSegment(state({ targetW: null }), FTP)).toBeNull();
});

test("the key changes with the segment, not with a ±5 W step inside a zone", () => {
  const key = (changes: Partial<EngineState>) => segmentKey(liveSegment(state(changes), FTP));
  expect(key({ targetW: 170, stepIndex: 1 })).toBe(key({ targetW: 175, stepIndex: 2 }));
  expect(key({ targetW: 170 })).not.toBe(key({ targetW: 190, stepLabel: "Z4" }));
  expect(key({ stepLabel: "warm-up", stepRemainingMs: 1, stepIndex: 1 })).not.toBe(
    key({ stepLabel: "warm-up", stepRemainingMs: 1, stepIndex: 3 }),
  );
});

const warmUpThenZ2ThenZ3 = recordedRide(
  [
    { seconds: 60, watts: 120, target: { watts: 92, toWatts: 154, seconds: 60, label: "warm-up" } },
    { seconds: 30, watts: 140, target: { watts: 140, label: "Z2" } },
    { seconds: 20, watts: 172, target: { watts: 170, label: "Z3" } },
  ],
  { ftp: FTP },
);

test("the segments that ended, newest first, without the one the ride is in", () => {
  const now: LiveSegment = { kind: "steady", zone: 3 };
  expect(
    finishedSegments(warmUpThenZ2ThenZ3, FTP, now).map(({ name, seconds, averagePower }) => [
      name,
      seconds,
      averagePower,
    ]),
  ).toEqual([
    ["Endurance", 30, 140],
    ["Warm-up", 60, 120],
  ]);
});

test("a segment just left, before a second of the next was recorded, has ended too", () => {
  // The rider moved to Z4; the recording does not have a second of it yet.
  const now: LiveSegment = { kind: "steady", zone: 4 };
  expect(finishedSegments(warmUpThenZ2ThenZ3, FTP, now).map(({ name }) => name)).toEqual([
    "Tempo",
    "Endurance",
    "Warm-up",
  ]);
});

test("a ramp is the current segment only while its own step is being ridden", () => {
  const ride = recordedRide(
    [
      { seconds: 30, watts: 140, target: { watts: 140, label: "Z2" } },
      {
        seconds: 30,
        watts: 120,
        target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
      },
    ],
    { ftp: FTP },
  );
  expect(
    finishedSegments(ride, FTP, { kind: "ramp", stepIndex: 1 }).map(({ name }) => name),
  ).toEqual(["Endurance"]);
  // Another warm-up, chosen again, whose first second is not recorded yet.
  expect(
    finishedSegments(ride, FTP, { kind: "ramp", stepIndex: 2 }).map(({ name }) => name),
  ).toEqual(["Warm-up", "Endurance"]);
});

test("nothing ridden yet: nothing has ended", () => {
  expect(finishedSegments(recordedRide([]), FTP, { kind: "steady", zone: 3 })).toEqual([]);
});
