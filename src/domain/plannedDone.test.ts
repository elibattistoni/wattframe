import { expect, test } from "vitest";
import { byLatestActivity, doneByWorkout, doneCount, doneDay } from "./plannedDone";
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

test("the labels: the day of the latest ride, and the count", () => {
  const now = new Date(2026, 11, 9);
  const done = { count: 2, lastWallMs: new Date(2026, 11, 4, 18, 30).getTime() };
  expect(doneDay(done, now)).toBe("Done 4 Dec");
  expect(doneCount(done, now)).toBe("Done 2× · last 4 Dec");
  const lastYear = { count: 1, lastWallMs: new Date(2025, 10, 28, 7).getTime() };
  expect(doneDay(lastYear, now)).toBe("Done 28 Nov 2025");
});

test("workouts are ordered by their latest activity: last done, else created", () => {
  const workout = (id: string, created: string) => ({ id, created });
  const old = workout(A, "2026-11-01T08:00:00.000Z");
  const recent = workout(B, "2026-12-05T08:00:00.000Z");
  const never = workout("c", "2026-12-01T08:00:00.000Z");
  const saved = [old, never, recent];
  // Nothing ridden: by creation, newest first.
  expect(byLatestActivity(saved, new Map())).toEqual([recent, never, old]);
  // The oldest workout was ridden yesterday: it comes first.
  const done = new Map([[A, { count: 1, lastWallMs: Date.parse("2026-12-08T08:00:00.000Z") }]]);
  expect(byLatestActivity(saved, done)).toEqual([old, recent, never]);
  // Of two saved in the same instant, the later saved first.
  const twin = workout("d", recent.created);
  expect(byLatestActivity([recent, twin], new Map())).toEqual([twin, recent]);
});

test("a ridden workout is dated by its last ride, even one before it was created", () => {
  // The phone's clock was put back: saved on 9 Dec, ridden on "7 Dec". The row says "Done
  // 7 Dec", so it sorts there, after a workout created on 8 Dec.
  const ridden = { id: A, created: "2026-12-09T08:00:00.000Z" };
  const unridden = { id: B, created: "2026-12-08T08:00:00.000Z" };
  const done = new Map([[A, { count: 1, lastWallMs: Date.parse("2026-12-07T08:00:00.000Z") }]]);
  expect(byLatestActivity([ridden, unridden], done)).toEqual([unridden, ridden]);
});

test("a creation that is no date sorts last, and the others keep their order", () => {
  const broken = { id: "x", created: "not a date" };
  const older = { id: A, created: "2026-12-01T08:00:00.000Z" };
  const newer = { id: B, created: "2026-12-05T08:00:00.000Z" };
  expect(byLatestActivity([older, broken, newer], new Map())).toEqual([newer, older, broken]);
});
