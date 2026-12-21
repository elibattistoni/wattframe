import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CompletedRidesProvider } from "../../app/CompletedRidesContext";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import { WorkoutsProvider } from "../../app/WorkoutsContext";
import { expand, type Block } from "../../domain/workout";
import type { EngineState, RecordedRide } from "../../platform/engine";
import { memoryFileStore } from "../../storage/fileStore";
import { noRides } from "../../test/noRides";
import { defaultRideSettings } from "../../storage/rideFile";
import { planRideInfo } from "./planStart";
import { RideView } from "./RideView";
import { simulatedDevices } from "../../test/devices";

// Block change alerts on the Ride view in plan mode (board 19 of "Android v1"), with the
// engine faked (its follower and its reads), the sound counted and the clock in the test's hands.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  readRideSoFar: vi.fn(),
}));

const sound = vi.hoisted(() => ({ play: vi.fn() }));
vi.mock("../../platform/alertSound", () => ({ playBlockChangeSound: sound.play }));

vi.mock("../../platform/engine", () => ({
  engine: { readRideSoFar: fake.readRideSoFar },
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => undefined };
  },
}));

const FTP = 205;
const BLOCKS: Block[] = [
  { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
  {
    type: "intervals",
    steps: [
      { power: 0.92, seconds: 720 },
      { power: 0.5, seconds: 240 },
    ],
    repeats: 3,
  },
  { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
];
const STEPS = expand(BLOCKS, FTP);
const RIDE_ID = "20261209-070000";

/** What the engine has recorded of the ride so far: all its steps, and a few rows. */
function recording(): RecordedRide {
  const rows: RecordedRide["rows"] = {
    wallMs: [0, 1000, 2000],
    state: ["running", "running", "running"],
    holdReason: [null, null, null],
    workoutMs: [0, 1000, 2000],
    stepIndex: [0, 0, 0],
    targetW: [92, 92, 92],
    appliedW: [92, 92, 92],
    powerW: [90, 91, 93],
    cadenceRpm: [88, 88, 88],
    heartRateBpm: [120, 120, 120],
  };
  return {
    id: RIDE_ID,
    mode: "plan",
    startedWallMs: 0,
    source: "simulated",
    ftp: FTP,
    info: planRideInfo({ name: "Sweet Spot 3×12", blocks: BLOCKS }),
    end: null,
    steps: STEPS.map((step, index) => ({
      index,
      startMs: step.start * 1000,
      durationMs: step.duration * 1000,
      startW: step.watts,
      endW: step.toWatts ?? step.watts,
      label: String(step.block),
    })),
    rows,
    events: [],
    droppedLines: 0,
    unreadableFiles: [],
  };
}

/** The ride in its second round of work, 4:19 into it, as on the board. */
const riding = (changes: Partial<EngineState> = {}): EngineState => ({
  rideId: RIDE_ID,
  state: "running",
  holdReason: null,
  mode: "plan",
  sessionMs: 1_819_000,
  workoutMs: 1_819_000,
  totalMs: 3_960_000,
  stepIndex: 3,
  stepCount: 8,
  stepLabel: "1",
  stepElapsedMs: 259_000,
  stepRemainingMs: 461_000,
  targetW: 189,
  appliedW: 189,
  powerW: 187,
  cadenceRpm: 91,
  heartRateBpm: 148,
  trainer: "ready",
  heartRate: "ready",
  cadenceSensor: null,
  cadenceSource: null,
  rows: 1819,
  missedSeconds: 0,
  writeErrors: 0,
  starting: false,
  resuming: false,
  refusedAgain: false,
  devices: simulatedDevices,
  lastEnded: null,
  ...changes,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  fake.readRideSoFar.mockResolvedValue({ ride: recording() });
});
afterEach(() => {
  vi.useRealTimers();
  fake.onState = null;
  fake.readRideSoFar.mockReset();
  sound.play.mockReset();
});

async function renderRide(state: EngineState, blockAlerts = true) {
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: FTP, name: null }}>
      <WorkoutsProvider store={store} initial={[]}>
        <RideSettingsProvider
          store={store}
          initial={{ ...defaultRideSettings, mode: "plan", blockAlerts }}
        >
          <CompletedRidesProvider store={store} source={noRides}>
            <EngineProvider>
              <RideView
                onOpenDevices={() => undefined}
                bluetooth="on"
                plan={{
                  workoutId: null,
                  onPick: () => undefined,
                  onChoose: () => undefined,
                  onBuild: () => undefined,
                }}
              />
            </EngineProvider>
          </CompletedRidesProvider>
        </RideSettingsProvider>
      </WorkoutsProvider>
    </ProfileProvider>,
  );
  act(() => fake.onState?.(state));
  // The recording's read answers.
  await act(() => Promise.resolve());
}

const edge = () => screen.queryByTestId("block-change-edge");
const count = () => edge()?.getAttribute("data-count") ?? null;
const colour = () => edge()?.style.getPropertyValue("--edge-colour") ?? null;

/** Lets the clock run, and the timers it makes due fire. */
const run = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** The work of round 2 with [leftMs] to go: the recovery (Z1) is next. */
const beforeChange = (leftMs: number, changes: Partial<EngineState> = {}) =>
  riding({ stepElapsedMs: 720_000 - leftMs, stepRemainingMs: leftMs, ...changes });

test("5 s before a block change the sound plays once and the edge pulses in the next block's colour", async () => {
  await renderRide(beforeChange(5_400));
  await run(100);
  expect(edge()).toBeNull();
  expect(sound.play).not.toHaveBeenCalled();

  // 5 s before: the sound and the first pulse together. Recovery is next: the lighter grey.
  await run(300);
  expect(count()).toBe("5");
  expect(colour()).toBe("var(--zone-1-text)");
  expect(sound.play).toHaveBeenCalledTimes(1);

  // An update a second later moves the clock on; it plays nothing again.
  act(() => fake.onState?.(beforeChange(4_400)));
  await run(400);
  expect(count()).toBe("4");
  for (const next of ["3", "2", "1"]) {
    await run(1000);
    expect(count()).toBe(next);
  }
  expect(sound.play).toHaveBeenCalledTimes(1);
});

test("at the change the edge pulses once more, for a full second, then goes dark", async () => {
  await renderRide(beforeChange(1_200));
  await run(1_200);
  expect(count()).toBe("0");
  expect(colour()).toBe("var(--zone-1-text)");

  // The recovery's first state comes: the change's pulse goes on to its end.
  act(() => fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 0, stepRemainingMs: 240_000 })));
  await run(900);
  expect(count()).toBe("0");
  await run(300);
  expect(edge()).toBeNull();
});

test("the change's pulse shows when the next step's state comes before the timer fires", async () => {
  await renderRide(beforeChange(1_500));
  await run(1_000);
  expect(count()).toBe("1");
  // The engine's clock ran a little ahead of the view's: the change came first.
  act(() => fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 40, stepRemainingMs: 239_960 })));
  await run(0);
  expect(count()).toBe("0");
  expect(edge()?.style.animationDelay).toBe("-40ms");
});

test("with Block change alerts off there is no sound and no pulse", async () => {
  await renderRide(beforeChange(5_400), false);
  await run(6_000);
  expect(edge()).toBeNull();
  expect(sound.play).not.toHaveBeenCalled();
});

test("a pause stops the countdown; resumed under 5 s, the pulses go on without the sound", async () => {
  await renderRide(beforeChange(5_400));
  act(() => fake.onState?.(beforeChange(5_400, { state: "paused" })));
  await run(6_000);
  expect(edge()).toBeNull();

  act(() => fake.onState?.(beforeChange(3_500)));
  await run(0);
  expect(count()).toBe("4");
  await run(500);
  expect(count()).toBe("3");
  expect(sound.play).not.toHaveBeenCalled();
});

test("a pulse showing is taken away at once when the ride goes on hold", async () => {
  await renderRide(beforeChange(4_800));
  await run(100);
  expect(count()).toBe("5");
  act(() =>
    fake.onState?.(
      beforeChange(4_700, {
        state: "hold",
        holdReason: "trainer_disconnected",
        trainer: "reconnecting",
      }),
    ),
  );
  expect(edge()).toBeNull();
});

test("no countdown before the end of the last block: the workout ends there", async () => {
  await renderRide(
    riding({ stepIndex: 7, stepElapsedMs: 476_000, stepRemainingMs: 4_000, totalMs: 3_960_000 }),
  );
  await run(5_000);
  expect(edge()).toBeNull();
  expect(sound.play).not.toHaveBeenCalled();
});

test("the next block's colour: the work of round 3 after a recovery", async () => {
  await renderRide(riding({ stepIndex: 4, stepElapsedMs: 236_000, stepRemainingMs: 4_000 }));
  await run(0);
  expect(count()).toBe("4");
  expect(colour()).toBe("var(--zone-4)");
});

test("two states of the next step before the change's timer still show the change's pulse", async () => {
  await renderRide(beforeChange(1_500));
  await run(1_000);
  expect(count()).toBe("1");
  // Both come before any timer can fire (a step's end, then a read).
  act(() => fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 40, stepRemainingMs: 239_960 })));
  act(() => fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 60, stepRemainingMs: 239_940 })));
  await run(0);
  expect(count()).toBe("0");
});

test("a state that puts the clock back into the beat before neither shows it again nor cuts the pulse", async () => {
  await renderRide(beforeChange(5_400));
  await run(1_400);
  expect(count()).toBe("4");
  const pulse = edge();

  // Measured 10 ms before the beat began, it arrives just after it.
  act(() => fake.onState?.(beforeChange(4_010)));
  await run(0);
  expect(count()).toBe("4");
  expect(edge()).toBe(pulse);
  await run(20);
  expect(edge()).toBe(pulse);
  await run(1_000);
  expect(count()).toBe("3");
});

test("a view opened just after the 5 s mark still plays the sound", async () => {
  await renderRide(beforeChange(4_800));
  await run(0);
  expect(count()).toBe("5");
  expect(sound.play).toHaveBeenCalledTimes(1);
});

test("a view opened later in the countdown shows the pulses without the sound", async () => {
  await renderRide(beforeChange(4_600));
  await run(0);
  expect(count()).toBe("5");
  expect(sound.play).not.toHaveBeenCalled();
});

test("a pulse kept after a clock correction stays until the next one: a lit edge never goes dark", async () => {
  await renderRide(beforeChange(5_400));
  await run(1_400);
  expect(count()).toBe("4");
  // 150 ms later an update puts the clock back 140 ms: beat 4 stays, beat 3 comes later.
  await run(150);
  act(() => fake.onState?.(beforeChange(4_010)));
  // Beat 3 is now due 1,010 ms from here; the edge is never empty before it.
  for (let ms = 0; ms < 1_000; ms += 50) {
    await run(50);
    expect(count()).toBe("4");
  }
  await run(20);
  expect(count()).toBe("3");
});

test("a pending change's pulse is dropped once an update says the new step is a second old", async () => {
  await renderRide(beforeChange(1_500));
  await run(1_000);
  expect(count()).toBe("1");
  // Both come before any timer can fire; the second says the step is already 1,040 ms old.
  act(() => fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 40, stepRemainingMs: 239_960 })));
  act(() =>
    fake.onState?.(riding({ stepIndex: 4, stepElapsedMs: 1_040, stepRemainingMs: 238_960 })),
  );
  await run(0);
  expect(count()).not.toBe("0");
});
