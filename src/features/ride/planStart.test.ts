import { expect, test } from "vitest";
import type { Workout } from "../../storage/workoutFiles";
import {
  INFO_MAX_BYTES,
  plannedBlocks,
  plannedFtp,
  plannedWorkoutId,
  planRequest,
  planRideInfo,
  startFailed,
} from "./planStart";

const workout: Workout = {
  id: "0b6f5a3e-2c1d-4e8f-9a7b-6c5d4e3f2a1b",
  name: "Sweet Spot 3×12",
  created: "2026-12-02T08:00:00.000Z",
  blocks: [
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
    {
      type: "intervals",
      steps: [
        { power: 0.9, seconds: 720 },
        { power: 0.5, seconds: 240 },
      ],
      repeats: 2,
    },
  ],
  tags: ["mine"],
};

test("a planned workout starts with its steps in watts at the Profile FTP", () => {
  expect(planRequest(workout, 205, true)).toEqual({
    mode: "plan",
    ftp: 205,
    steps: [
      { start: 0, duration: 600, watts: 92, toWatts: 154, block: 0 },
      { start: 600, duration: 720, watts: 185, block: 1 },
      { start: 1320, duration: 240, watts: 103, block: 1 },
      { start: 1560, duration: 720, watts: 185, block: 1 },
      { start: 2280, duration: 240, watts: 103, block: 1 },
    ],
    info: planRideInfo(workout),
    blockAlerts: true,
    // What they say: noticeTexts.test.ts.
    texts: { title: workout.name, steps: expect.objectContaining({ length: 5 }) },
  });
});

test("the start carries the rider's choice of block change alerts", () => {
  expect(planRequest(workout, 205, false)).toMatchObject({ blockAlerts: false });
});

test("a workout with an FTP of its own is ridden at it", () => {
  const request = planRequest({ ...workout, ftp: 250 }, 205, true);
  expect(request).toMatchObject({ ftp: 250 });
  expect(request.mode === "plan" && request.steps[1]?.watts).toBe(225);
});

test("the ride keeps the workout's name, id, blocks and own FTP, nothing else", () => {
  expect(JSON.parse(planRideInfo({ ...workout, ftp: 250 }))).toEqual({
    version: 1,
    name: "Sweet Spot 3×12",
    workoutId: workout.id,
    workout: { blocks: workout.blocks, ftp: 250 },
  });
  expect(JSON.parse(planRideInfo(workout)).workout).not.toHaveProperty("ftp");
  // Blocks taken from a free ride ("Ride again") are no planned workout.
  const fromRide = { name: workout.name, blocks: workout.blocks };
  expect(JSON.parse(planRideInfo(fromRide))).not.toHaveProperty("workoutId");
});

test("the planned workout's id and own FTP are read back, and only real ones", () => {
  const info = planRideInfo({ ...workout, ftp: 250 });
  expect(plannedWorkoutId(info)).toBe(workout.id);
  expect(plannedFtp(info)).toBe(250);
  expect(plannedFtp(planRideInfo(workout))).toBeUndefined();
  expect(plannedWorkoutId(JSON.stringify({ version: 1, name: "Free ride" }))).toBeNull();
  expect(plannedWorkoutId(JSON.stringify({ workoutId: "../profile" }))).toBeNull();
  expect(plannedFtp(JSON.stringify({ workout: { ftp: -3 } }))).toBeUndefined();
  expect(plannedWorkoutId("not json")).toBeNull();
  expect(plannedWorkoutId(null)).toBeNull();
});

test("the blocks are read back from the info, and only blocks the app can use", () => {
  expect(plannedBlocks(planRideInfo(workout))).toEqual(workout.blocks);
  // A ride recorded before WF-67 kept its intervals with a work and a recovery.
  const [work, recovery] = [
    { power: 0.9, seconds: 720 },
    { power: 0.5, seconds: 240 },
  ];
  expect(
    plannedBlocks(
      JSON.stringify({ workout: { blocks: [{ type: "intervals", work, recovery, repeats: 3 }] } }),
    ),
  ).toEqual([{ type: "intervals", steps: [work, recovery], repeats: 3 }]);
  expect(plannedBlocks(JSON.stringify({ version: 1, name: "Free ride" }))).toBeNull();
  expect(plannedBlocks(JSON.stringify({ workout: { blocks: [{ type: "steady" }] } }))).toBeNull();
  expect(plannedBlocks("not json")).toBeNull();
  expect(plannedBlocks(null)).toBeNull();
});

test("a start the phone could not store says so", () => {
  expect(startFailed({ code: "RECORDING_FAILED" })).toMatch(/could not store/);
  expect(startFailed(new Error("x"))).toBe("The ride could not start. Try again.");
});

test("a workout whose info would pass the engine's 64 KB keeps only its name and id", () => {
  const block = (power: number) => ({
    type: "intervals" as const,
    steps: [
      { power, seconds: 15 },
      { power: 0.4878048780487805, seconds: 15 },
    ],
    repeats: 1,
  });
  const sized = (count: number) => ({
    ...workout,
    blocks: Array.from({ length: count }, () => block(0.9512195121951219)),
  });
  const bytes = (info: string) => new TextEncoder().encode(info).length;
  // Just under the limit, the blocks are kept; one block more and only the name is.
  let count = 1;
  while (
    bytes(
      JSON.stringify({
        version: 1,
        name: workout.name,
        workoutId: workout.id,
        workout: { blocks: sized(count + 1).blocks },
      }),
    ) <= INFO_MAX_BYTES
  )
    count++;
  expect(plannedBlocks(planRideInfo(sized(count)))).toHaveLength(count);
  const over = planRideInfo(sized(count + 1));
  expect(JSON.parse(over)).toEqual({ version: 1, name: "Sweet Spot 3×12", workoutId: workout.id });
  expect(bytes(over)).toBeLessThan(INFO_MAX_BYTES);
});

test("a name too big for the engine gives the ride a plain one", () => {
  const huge = "a" + "\u0301".repeat(33_000);
  const info = planRideInfo({ ...workout, name: huge });
  expect(JSON.parse(info)).toEqual({ version: 1, name: "Planned workout", workoutId: workout.id });
});
