import { expect, test } from "vitest";
import { beatAt, nextBeatInMs, upcomingChange } from "./blockAlerts";
import type { PlanRow } from "./planProgress";

const row = (index: number, zone: PlanRow["zones"]["start"], end = zone): PlanRow => ({
  index,
  block: index,
  startSeconds: index * 60,
  seconds: 60,
  name: "",
  round: null,
  zones: { start: zone, end },
  watts: { start: 100, end: 100 },
  ramp: zone !== end,
});
const ROWS = [row(0, 1), row(1, 4), row(2, 2, 5)];

const state = (changes: Partial<Parameters<typeof upcomingChange>[0]> = {}) => ({
  rideId: "20261209-070000",
  mode: "plan" as const,
  state: "running" as const,
  stepIndex: 0,
  stepRemainingMs: 12_000,
  ...changes,
});

test("a running planned ride counts to the next step, in the colour that step starts in", () => {
  expect(upcomingChange(state(), ROWS)).toEqual({
    key: "20261209-070000:0",
    nextZone: 4,
    changeInMs: 12_000,
  });
  // A ramp that is coming starts in its first zone.
  expect(upcomingChange(state({ stepIndex: 1 }), ROWS)?.nextZone).toBe(2);
});

test.each([
  ["in free mode", { mode: "free" as const }],
  ["while paused", { state: "paused" as const }],
  ["on hold", { state: "hold" as const }],
  ["in the last step: the workout ends, no block follows", { stepIndex: 2 }],
  ["for a step without an end", { stepRemainingMs: null }],
])("there is no countdown %s", (_when, changes) => {
  expect(upcomingChange(state(changes), ROWS)).toBeNull();
});

test("no countdown before the steps are known", () => {
  expect(upcomingChange(state(), [])).toBeNull();
});

test("the beats: 5 to 1, one a second, from 5 s before the change", () => {
  expect(beatAt(5001)).toBeNull();
  expect(beatAt(5000)).toEqual({ count: 5, sinceMs: 0 });
  expect(beatAt(4200)).toEqual({ count: 5, sinceMs: 800 });
  expect(beatAt(4000)).toEqual({ count: 4, sinceMs: 0 });
  expect(beatAt(1)).toEqual({ count: 1, sinceMs: 999 });
  // The change itself is shown by the next step.
  expect(beatAt(0)).toBeNull();
});

test("the next beat is due at the next whole second before the change", () => {
  expect(nextBeatInMs(12_000)).toBe(7000);
  expect(nextBeatInMs(5000)).toBe(1000);
  expect(nextBeatInMs(4200)).toBe(200);
  expect(nextBeatInMs(300)).toBe(300);
  expect(nextBeatInMs(0)).toBe(0);
});
