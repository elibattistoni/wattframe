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
