import { expect, test } from "vitest";
import type { EngineState } from "../../platform/engine";
import { followZone, inZoneMs, type ZoneClock } from "./zoneClock";
import { simulatedDevices } from "../../test/devices";

// At an FTP of 205 W: Z2 114–154 W, Z3 155–185 W, Z4 186–215 W.
const FTP = 205;

const state = (changes: Partial<EngineState>): EngineState => ({
  rideId: "20261209-070000",
  state: "running",
  holdReason: null,
  mode: "free",
  sessionMs: 0,
  workoutMs: 0,
  totalMs: null,
  stepIndex: 0,
  stepCount: 1,
  stepLabel: "Z3",
  stepElapsedMs: 0,
  stepRemainingMs: null,
  targetW: 170,
  appliedW: 170,
  powerW: 170,
  cadenceRpm: 90,
  heartRateBpm: 130,
  trainer: "ready",
  heartRate: "ready",
  cadenceSensor: null,
  cadenceSource: null,
  rows: 0,
  missedSeconds: 0,
  writeErrors: 0,
  starting: false,
  resuming: false,
  refusedAgain: false,
  devices: simulatedDevices,
  lastEnded: null,
  ...changes,
});

/** Feeds the states in order, as the view sees them. */
function run(...states: EngineState[]): ZoneClock | null {
  return states.reduce<ZoneClock | null>((clock, next) => followZone(clock, next, FTP), null);
}

test("from the start of the ride, the clock counts the ride time", () => {
  const clock = run(state({ workoutMs: 0 }), state({ workoutMs: 65_000, stepElapsedMs: 65_000 }));
  expect(clock?.sinceMs).toBe(0);
  expect(inZoneMs(clock as ZoneClock, state({ workoutMs: 65_000 }))).toBe(65_000);
});

test("a 5 W step inside the zone does not restart it", () => {
  const clock = run(
    state({ workoutMs: 60_000, stepElapsedMs: 60_000 }),
    // 170 → 175 W: a new step, the same zone.
    state({ workoutMs: 61_000, stepIndex: 1, stepElapsedMs: 0, targetW: 175 }),
  );
  expect(clock?.sinceMs).toBe(0);
});

test("a step into another zone restarts it from the start of that step", () => {
  const clock = run(
    state({ workoutMs: 60_000, stepElapsedMs: 60_000 }),
    // 185 → 190 W crosses into Z4; the update comes 400 ms after the change.
    state({ workoutMs: 60_400, stepIndex: 1, stepElapsedMs: 400, targetW: 190 }),
  );
  expect(clock).toMatchObject({ zone: 4, sinceMs: 60_000 });
});

test("a ramp that crosses a limit restarts it when the change is seen", () => {
  const clock = run(
    state({ workoutMs: 300_000, stepElapsedMs: 300_000, targetW: 150, stepLabel: "warm-up" }),
    state({ workoutMs: 301_000, stepElapsedMs: 301_000, targetW: 155, stepLabel: "warm-up" }),
  );
  expect(clock).toMatchObject({ zone: 3, sinceMs: 301_000 });
});

test("seen first mid-ride, it counts from the start of the current step", () => {
  const clock = run(state({ workoutMs: 1_542_000, stepIndex: 4, stepElapsedMs: 192_000 }));
  expect(clock?.sinceMs).toBe(1_350_000);
  expect(inZoneMs(clock as ZoneClock, state({ workoutMs: 1_542_000 }))).toBe(192_000);
});

test("another ride starts a new clock", () => {
  const clock = run(
    state({ workoutMs: 600_000, stepElapsedMs: 600_000 }),
    state({ rideId: "20261209-080000", workoutMs: 2_000, stepElapsedMs: 2_000 }),
  );
  expect(clock).toMatchObject({ rideId: "20261209-080000", sinceMs: 0 });
});

test("a state without a target keeps the clock as it was", () => {
  const before = run(state({ workoutMs: 10_000, stepElapsedMs: 10_000 }));
  expect(followZone(before, state({ targetW: null }), FTP)).toBe(before);
  expect(followZone(null, state({ targetW: null }), FTP)).toBeNull();
});
