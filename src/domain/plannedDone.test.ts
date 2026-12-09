import { expect, test } from "vitest";
import { doneByWorkout } from "./plannedDone";
import type { RideSummary } from "./rideSummary";

const A = "0b5c1a5e-1f6e-4c1e-9a43-6d2f0e3b7a11";
const B = "7d0e2c44-8a6b-4f0e-b1d2-3c4d5e6f7a80";

const ride = (id: string, startedWallMs: number, workoutId: string | null): RideSummary => ({
  id,
  name: "Planned workout",
  startedWallMs,
  category: 2,
  seconds: 1800,
  shape: [{ zone: 2, seconds: 1800 }],
  damaged: false,
  workoutId,
});

test("rides are counted by their planned workout, with the latest start", () => {
  const done = doneByWorkout([
    ride("20261208-080000", 3_000, A),
    ride("20261207-080000", 1_000, B),
    ride("20261205-080000", 2_000, A),
  ]);
  expect(done.get(A)).toEqual({ count: 2, lastWallMs: 3_000 });
  expect(done.get(B)).toEqual({ count: 1, lastWallMs: 1_000 });
});

test("the latest start wins whatever the order of the list", () => {
  const done = doneByWorkout([ride("1", 1_000, A), ride("2", 5_000, A), ride("3", 2_000, A)]);
  expect(done.get(A)).toEqual({ count: 3, lastWallMs: 5_000 });
});

test("rides without a workout id count for no workout", () => {
  expect(doneByWorkout([ride("1", 1_000, null), ride("2", 2_000, null)]).size).toBe(0);
  expect(doneByWorkout([]).size).toBe(0);
});
