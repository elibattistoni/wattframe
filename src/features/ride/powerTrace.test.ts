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

test("a second is added once, a missing value is filled, and a jump of more than 2 s wants a read", () => {
  const trace = new PowerTrace();
  trace.add(10, null);
  trace.add(10, 200);
  trace.add(10, 250);
  trace.add(12, 210);
  expect(trace.wantsRead).toBe(false);
  expect(trace.outline(30, 30)).toEqual([
    [
      [10, 200],
      [12, 210],
    ],
  ]);
  trace.add(20, 220);
  expect(trace.wantsRead).toBe(true);
  trace.reading();
  expect(trace.wantsRead).toBe(false);
});

test("a recording read is merged second by second: recorded power first, live power kept", () => {
  const trace = new PowerTrace();
  trace.add(4, 400);
  trace.add(5, 500);
  trace.add(6, 600);
  trace.add(9, 300);
  // The recording misses 4 and 6, has no power at 5, and its 8 is paused.
  trace.load(
    rows([3, 5, 7, 8], [100, null, 104, 105], ["running", "running", "running", "paused"]),
  );
  expect(trace.outline(10, 10)).toEqual([
    [
      [3, 100],
      [4, 400],
      [5, 500],
      [6, 600],
      [7, 104],
      [9, 300],
    ],
  ]);
});

test("the revision goes up when a read replaces values, even with the same seconds", () => {
  const trace = new PowerTrace();
  trace.add(0, 200);
  trace.add(1, 210);
  const before = trace.revision;
  trace.load(rows([0, 1], [300, 310]));
  expect(trace.revision).toBeGreaterThan(before);
  expect(trace.outline(2, 2)).toEqual([
    [
      [0, 300],
      [1, 310],
    ],
  ]);
});

test("the outline keeps each column's lowest and highest power and the stretch's ends", () => {
  const trace = new PowerTrace();
  [150, 400, 90, 200, 210, 220].forEach((watts, second) => trace.add(second, watts));
  // Two columns of 3 s each.
  expect(trace.outline(6, 2)).toEqual([
    [
      [0, 150],
      [1, 400],
      [2, 90],
      [3, 200],
      [5, 220],
    ],
  ]);
});

test("equal power within one column is still a line, from its first second to its last", () => {
  const trace = new PowerTrace();
  [150, 150, 150, 150].forEach((watts, second) => trace.add(second, watts));
  expect(trace.outline(3600, 350)).toEqual([
    [
      [0, 150],
      [3, 150],
    ],
  ]);
});

test("seconds without power break the line where the gap can be seen; they are never 0", () => {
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

test("a day of patchy power still draws at most four points a column", () => {
  const trace = new PowerTrace();
  // Two seconds measured, two missing, all day.
  for (let second = 0; second < 86_400; second++)
    trace.add(second, second % 4 < 2 ? 100 + (second % 50) : null);
  const lines = trace.outline(86_400, 350);
  expect(lines.flat().length).toBeLessThanOrEqual(4 * 350);
});

test("a day of seconds draws at most four points a column", () => {
  const trace = new PowerTrace();
  for (let second = 0; second < 86_400; second++) trace.add(second, 100 + (second % 50));
  const lines = trace.outline(86_400, 350);
  expect(lines).toHaveLength(1);
  expect(lines[0]?.length).toBeLessThanOrEqual(4 * 350);
});

test("seconds past the plot are left out, not piled up in its last column", () => {
  const trace = new PowerTrace();
  for (let second = 0; second < 86_400; second++)
    trace.add(second, second % 4 < 2 ? 100 + (second % 50) : null);
  const points = trace.outline(60, 350).flat();
  expect(points.every(([second]) => second <= 60)).toBe(true);
  expect(points.length).toBeLessThanOrEqual(4 * 350);
});

test("the average of a stretch of seconds leaves out missing power and seconds outside it", () => {
  const trace = new PowerTrace();
  [100, null, 200, 300, 400].forEach((watts, second) => trace.add(second + 10, watts));
  // Seconds 10 to 12: 100 and 200 W; 11 has none.
  expect(trace.average(10, 13)).toBe(150);
  expect(trace.average(12, 15)).toBe(300);
  expect(trace.average(0, 10)).toBeNull();
  expect(trace.average(11, 12)).toBeNull();
  expect(trace.average(14, 100)).toBe(400);
});
