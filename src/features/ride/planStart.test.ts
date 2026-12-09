import { expect, test } from "vitest";
import type { Workout } from "../../storage/workoutFiles";
import { INFO_MAX_BYTES, plannedBlocks, planRequest, planRideInfo, startFailed } from "./planStart";

const workout: Workout = {
  id: "w1",
  name: "Sweet Spot 3×12",
  created: "2026-12-02T08:00:00.000Z",
  blocks: [
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
    {
      type: "intervals",
      work: { power: 0.9, seconds: 720 },
      recovery: { power: 0.5, seconds: 240 },
      repeats: 2,
    },
  ],
  tags: ["mine"],
};

test("a planned workout starts with its steps in watts at the Profile FTP", () => {
  expect(planRequest(workout, 205)).toEqual({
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
  });
});

test("a workout with an FTP of its own is ridden at it", () => {
  const request = planRequest({ ...workout, ftp: 250 }, 205);
  expect(request).toMatchObject({ ftp: 250 });
  expect(request.mode === "plan" && request.steps[1]?.watts).toBe(225);
});

test("the ride keeps the workout's name, blocks and own FTP, nothing else", () => {
  expect(JSON.parse(planRideInfo({ ...workout, ftp: 250 }))).toEqual({
    version: 1,
    name: "Sweet Spot 3×12",
    workout: { blocks: workout.blocks, ftp: 250 },
  });
  expect(JSON.parse(planRideInfo(workout)).workout).not.toHaveProperty("ftp");
});

test("the blocks are read back from the info, and only blocks the app can use", () => {
  expect(plannedBlocks(planRideInfo(workout))).toEqual(workout.blocks);
  expect(plannedBlocks(JSON.stringify({ version: 1, name: "Free ride" }))).toBeNull();
  expect(plannedBlocks(JSON.stringify({ workout: { blocks: [{ type: "steady" }] } }))).toBeNull();
  expect(plannedBlocks("not json")).toBeNull();
  expect(plannedBlocks(null)).toBeNull();
});

test("a start the phone could not store says so", () => {
  expect(startFailed({ code: "RECORDING_FAILED" })).toMatch(/could not store/);
  expect(startFailed(new Error("x"))).toBe("The ride could not start. Try again.");
});

test("a workout whose info would pass the engine's 64 KB keeps only its name", () => {
  const block = (power: number) => ({
    type: "intervals" as const,
    work: { power, seconds: 15 },
    recovery: { power: 0.4878048780487805, seconds: 15 },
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
        workout: { blocks: sized(count + 1).blocks },
      }),
    ) <= INFO_MAX_BYTES
  )
    count++;
  expect(plannedBlocks(planRideInfo(sized(count)))).toHaveLength(count);
  const over = planRideInfo(sized(count + 1));
  expect(JSON.parse(over)).toEqual({ version: 1, name: "Sweet Spot 3×12" });
  expect(bytes(over)).toBeLessThan(INFO_MAX_BYTES);
});

test("a name too big for the engine gives the ride a plain one", () => {
  const huge = "a" + "\u0301".repeat(33_000);
  const info = planRideInfo({ ...workout, name: huge });
  expect(JSON.parse(info)).toEqual({ version: 1, name: "Planned workout" });
});
