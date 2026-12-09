import { expect, test } from "vitest";
import type { EngineState } from "../../platform/engine";
import { energyKj, followTotals, MAX_GAP_MS, zoneAverageW, type RideTotals } from "./rideTotals";

const at = (workoutMs: number, powerW: number | null, rideId: string | null = "r1") =>
  ({ rideId, workoutMs, powerW }) as EngineState;

/** Follows a list of states, as the view does one render after another. */
function follow(
  states: EngineState[],
  zoneSince: (i: number) => number = () => 0,
): RideTotals | null {
  return states.reduce<RideTotals | null>(
    (totals, state, i) => followTotals(totals, state, zoneSince(i)),
    null,
  );
}

test("nothing is counted before a second state; without a ride nothing changes", () => {
  expect(energyKj(follow([at(0, 200)]))).toBeNull();
  expect(zoneAverageW(follow([at(0, 200)]))).toBeNull();
  expect(followTotals(null, at(0, 200, null), null)).toBeNull();
});

test("energy is the power times the ride time that passed, in whole kilojoules", () => {
  // 200 W for 100 s = 20 kJ, then 300 W for 100 s = 30 kJ.
  const totals = follow([at(0, 200), at(100_000 - 5000, 200), at(100_000, 200)]);
  // The first long step (95 s) is a gap and is not counted: only the last 5 s are.
  expect(energyKj(totals)).toBe(1);

  const steady = follow(Array.from({ length: 101 }, (_, i) => at(i * 1000, 200)));
  expect(energyKj(steady)).toBe(20);
  const more = follow([
    ...Array.from({ length: 101 }, (_, i) => at(i * 1000, 200)),
    ...Array.from({ length: 100 }, (_, i) => at(100_000 + (i + 1) * 1000, 300)),
  ]);
  expect(energyKj(more)).toBe(50);
});

test("a gap longer than 5 s, a missing power and a clock that stands still add nothing", () => {
  const gap = follow([at(0, 200), at(MAX_GAP_MS + 1, 200)]);
  expect(energyKj(gap)).toBeNull();

  const missing = follow([at(0, 200), at(1000, null), at(2000, null)]);
  expect(energyKj(missing)).toBeNull();
  expect(zoneAverageW(missing)).toBeNull();

  const paused = follow([at(0, 200), at(1000, 200), at(1000, 200), at(1000, 200)]);
  expect(paused?.rideWms).toBe(200_000);
});

test("the average in the zone starts again when the zone's count starts again", () => {
  const states = [at(0, 100), at(1000, 100), at(2000, 100), at(3000, 300), at(4000, 300)];
  // The zone changed at the state at 3 s: the count starts from that state.
  const totals = follow(states, (i) => (i < 3 ? 0 : 3000));

  expect(zoneAverageW(totals)).toBe(300);
  expect(totals?.rideWms).toBe(100 * 1000 * 2 + 300 * 1000 * 2);
});

test("the average counts only the time with a power value", () => {
  const totals = follow([at(0, 100), at(1000, 100), at(2000, null), at(3000, 200)]);

  expect(zoneAverageW(totals)).toBe(150);
});

test("another ride starts the totals again", () => {
  let totals: RideTotals | null = follow([at(0, 200), at(1000, 200)]);
  totals = followTotals(totals, at(500, 400, "r2"), 0);

  expect(totals?.rideId).toBe("r2");
  expect(energyKj(totals)).toBeNull();
});

test("a state at the boundary counts for the ride, but only the time after it for the zone", () => {
  // 100 W up to the boundary at 3 s; the first state past it says 300 W.
  const states = [at(0, 100), at(2000, 100), at(3000, 300), at(4000, 300)];
  const totals = follow(states, (i) => (i < 2 ? 0 : 3000));

  // The second from 2 s to 3 s belongs to the old zone; the zone has only 3 s to 4 s.
  expect(zoneAverageW(totals)).toBe(300);
  expect(totals?.zoneMs).toBe(1000);
  expect(totals?.rideWms).toBe(100 * 2000 + 300 * 1000 + 300 * 1000);
});

test("an older state of the same ride changes nothing: the same totals come back", () => {
  const before = follow([at(0, 200), at(2000, 200)]);

  expect(followTotals(before, at(1500, 400), 0)).toBe(before);
  expect(followTotals(before, at(2000, 400), 0)).toBe(before);
});

test("an older state never restarts the zone, even with another zone start", () => {
  const before = follow([at(0, 200), at(1000, 200), at(2000, 200)]);

  expect(followTotals(before, at(1500, 400), 1800)).toBe(before);
});

test("the same state with a new zone start restarts the average and keeps the clock", () => {
  const before = follow([at(0, 200), at(1000, 200), at(2000, 200)]);
  const after = followTotals(before, at(2000, 400), 2000);

  expect(after?.atMs).toBe(2000);
  expect(after?.zoneMs).toBe(0);
  expect(after?.rideWms).toBe(before?.rideWms);
  expect(followTotals(after, at(2000, 400), 2000)).toBe(after);
});

test("a measured 0 W is 0 kJ; a missing power is still nothing", () => {
  expect(energyKj(follow([at(0, 0), at(1000, 0)]))).toBe(0);
  expect(zoneAverageW(follow([at(0, 0), at(1000, 0)]))).toBe(0);
  expect(energyKj(follow([at(0, null), at(1000, null)]))).toBeNull();
});
