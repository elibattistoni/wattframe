import { expect, test } from "vitest";
import type { RecordedRows } from "../../platform/engine";
import { PowerTrace } from "./powerTrace";

function rows(seconds: number[], watts: (number | null)[], states?: RecordedRows["state"]) {
  return {
    wallMs: seconds.map((second) => second * 1000),
    state: states ?? seconds.map(() => "running" as const),
    holdReason: seconds.map(() => null),
    workoutMs: seconds.map((second) => second * 1000),
    stepIndex: seconds.map(() => 0),
    targetW: seconds.map(() => 200),
    appliedW: seconds.map(() => 200),
    powerW: watts,
    cadenceRpm: seconds.map(() => null),
    heartRateBpm: seconds.map(() => null),
  } satisfies RecordedRows;
}

test("a second is added once, and a jump of more than 2 s asks for a read", () => {
  const trace = new PowerTrace();
  expect(trace.add(10, 200)).toBe(false);
  expect(trace.add(10, 250)).toBe(false);
  expect(trace.add(12, 210)).toBe(false);
  expect(trace.length).toBe(2);
  expect(trace.add(20, 220)).toBe(true);
  expect(trace.last).toBe(20);
});

test("a recording read replaces the seconds it holds and keeps the live ones after them", () => {
  const trace = new PowerTrace();
  trace.add(5, 999);
  trace.add(9, 300);
  trace.load(
    rows(
      [3, 4, 5, 6, 7],
      [100, 101, 102, 103, 104],
      ["running", "running", "running", "paused", "running"],
    ),
  );
  expect(trace.outline(10, 10)).toEqual([
    [
      [3, 100],
      [4, 101],
      [5, 102],
      [7, 104],
      [9, 300],
    ],
  ]);
});

test("the outline keeps each column's lowest and highest power, in the order ridden", () => {
  const trace = new PowerTrace();
  [150, 400, 90, 200, 210, 220].forEach((watts, second) => trace.add(second, watts));
  // Two columns of 3 s each.
  expect(trace.outline(6, 2)).toEqual([
    [
      [1, 400],
      [2, 90],
      [3, 200],
      [5, 220],
    ],
  ]);
});

test("missing power and seconds not measured break the line; they are never 0", () => {
  const trace = new PowerTrace();
  trace.add(0, 100);
  trace.add(1, 110);
  trace.add(2, null);
  trace.add(3, null);
  trace.add(4, null);
  trace.add(5, 120);
  trace.add(6, 130);
  trace.add(20, 140);
  expect(trace.outline(30, 30)).toEqual([
    [
      [0, 100],
      [1, 110],
    ],
    [
      [5, 120],
      [6, 130],
    ],
    [[20, 140]],
  ]);
});

test("a day of seconds draws at most two points a column", () => {
  const trace = new PowerTrace();
  for (let second = 0; second < 86_400; second++) trace.add(second, 100 + (second % 50));
  const lines = trace.outline(86_400, 350);
  expect(lines).toHaveLength(1);
  expect(lines[0]?.length).toBeLessThanOrEqual(700);
});
