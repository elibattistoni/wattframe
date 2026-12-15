import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App, BACK_NOTE_MS } from "./App";
import type { EngineState } from "./platform/engine";
import { leaveApp, listenToSystemBack } from "./platform/systemBack";
import { memoryFileStore } from "./storage/fileStore";
import { aSensor, aTrainer, realDevices, simulatedDevices } from "./test/devices";

// The shell during a ride. The engine is faked: the app's follower and what it is told.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
}));

vi.mock("./platform/engine", () => ({
  // The Completed list reads the recorded rides: there are none.
  engine: {
    listRides: () => Promise.resolve({ rides: [] }),
    listInterrupted: () => Promise.resolve({ rides: [] }),
    // "This ride so far": nothing ridden yet.
    readRideSoFar: () => Promise.resolve({ ride: null }),
    addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
  },
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => undefined };
  },
}));

vi.mock("./platform/systemBack", async (original) => ({
  ...(await original<typeof import("./platform/systemBack")>()),
  leaveApp: vi.fn(),
}));

afterEach(() => {
  vi.mocked(leaveApp).mockClear();
  vi.useRealTimers();
});

const noRide: EngineState = {
  rideId: null,
  state: "none",
  holdReason: null,
  mode: null,
  sessionMs: 0,
  workoutMs: 0,
  totalMs: null,
  stepIndex: 0,
  stepCount: 0,
  stepLabel: "",
  stepElapsedMs: 0,
  stepRemainingMs: null,
  targetW: null,
  appliedW: null,
  powerW: null,
  cadenceRpm: null,
  heartRateBpm: null,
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
};

const riding = (changes: Partial<EngineState> = {}): EngineState => ({
  ...noRide,
  rideId: "20261209-070000",
  state: "running",
  mode: "free",
  workoutMs: 65_000,
  stepCount: 1,
  stepLabel: "Z3",
  stepElapsedMs: 65_000,
  targetW: 170,
  powerW: 168,
  ...changes,
});

function engineSays(state: EngineState) {
  act(() => fake.onState?.(state));
}

function renderApp() {
  const stopListening = listenToSystemBack();
  render(<App store={memoryFileStore()} initialProfile={{ ftp: 205, name: null }} />);
  return stopListening;
}

const bottomBar = () => screen.queryByRole("navigation", { name: "Main" });
const pressBack = () => fireEvent.keyDown(window, { key: "Escape" });

test("during a ride there is no bottom bar; it comes back when the ride ends", () => {
  const stop = renderApp();
  engineSays(noRide);
  fireEvent.click(within(bottomBar() as HTMLElement).getByRole("button", { name: "Ride" }));

  engineSays(riding());
  expect(bottomBar()).toBeNull();
  engineSays(riding({ state: "paused" }));
  expect(bottomBar()).toBeNull();
  engineSays(riding({ state: "hold", holdReason: "interrupted" }));
  expect(bottomBar()).toBeNull();

  engineSays(noRide);
  expect(bottomBar()).not.toBeNull();
  // The Ride ready view, on the tab it opens on the first time.
  expect(screen.getByRole("button", { name: "Start workout" })).toBeTruthy();
  stop();
});

test("a ride found when the app starts brings the Ride view, wherever the app opened", () => {
  const stop = renderApp();
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();

  engineSays(riding());
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "No planned workouts yet" })).toBeNull();

  // When it ends, the Ride ready view is there, not the view the app opened on.
  engineSays(noRide);
  // The Ride ready view, on the tab it opens on the first time.
  expect(screen.getByRole("button", { name: "Start workout" })).toBeTruthy();
  stop();
});

test("system back during a ride does nothing to it and says how to stop", () => {
  vi.useFakeTimers();
  const stop = renderApp();
  engineSays(riding());

  pressBack();
  expect(screen.getByText("Use Pause to stop the ride")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  expect(leaveApp).not.toHaveBeenCalled();

  act(() => vi.advanceTimersByTime(BACK_NOTE_MS));
  expect(screen.queryByText("Use Pause to stop the ride")).toBeNull();
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  stop();
});

test("system back on hold points to End and save: there is no Pause", () => {
  const stop = renderApp();
  engineSays(riding({ state: "hold", holdReason: "interrupted" }));

  pressBack();
  expect(screen.getByText("Use End and save to stop the ride")).toBeTruthy();
  expect(screen.queryByText("Use Pause to stop the ride")).toBeNull();
  stop();
});

test("system back closes “Pause or end?” first, like Keep riding; on the Paused sheet it does nothing", () => {
  const stop = renderApp();
  engineSays(riding());

  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  pressBack();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Use Pause to stop the ride")).toBeNull();

  engineSays(riding({ state: "paused" }));
  pressBack();
  expect(screen.getByRole("dialog", { name: "Paused" })).toBeTruthy();
  expect(screen.queryByText("Use Pause to stop the ride")).toBeNull();
  expect(leaveApp).not.toHaveBeenCalled();
  stop();
});

test("after the ride, system back follows the usual rules again", () => {
  const stop = renderApp();
  engineSays(riding());
  engineSays(noRide);

  // From the Ride view, back goes to the Workouts list.
  pressBack();
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
  stop();
});

test("a cadence sensor added where nothing measured cadence brings Cadence back switched off", () => {
  const stop = renderApp();
  const switches = () => screen.getAllByRole("switch", { name: "Cadence" });
  engineSays({ ...noRide, cadenceSource: "sensor", devices: realDevices() });
  engineSays({
    ...noRide,
    cadenceSource: "sensor",
    cadenceSensor: "ready",
    devices: realDevices({ cadence: aSensor() }),
  });
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", {
      name: "Profile",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^Shown while riding/ }));
  expect(switches().map((item) => item.ariaChecked)).toEqual(["false", "false"]);
  stop();
});

test("a sensor added while another trainer connects leaves Cadence as the rider chose it", () => {
  const stop = renderApp();
  const other = (phase: "connecting" | "ready") =>
    aTrainer({
      id: "D0:00:00:00:00:01",
      name: "Other",
      state: phase === "ready" ? "ready" : "idle",
      phase,
    });
  engineSays({ ...noRide, cadenceSource: "sensor", devices: realDevices() });
  // The source is still the first trainer's until the other one is connected.
  engineSays({
    ...noRide,
    cadenceSource: "sensor",
    devices: realDevices({ trainer: other("connecting") }),
  });
  const cadence = aSensor();
  engineSays({
    ...noRide,
    cadenceSource: "sensor",
    devices: realDevices({ trainer: other("connecting"), cadence }),
  });
  const devices = realDevices({ trainer: other("ready"), cadence });
  engineSays({ ...noRide, cadenceSource: "trainer", devices });
  engineSays(riding({ cadenceRpm: 88, devices }));
  expect(screen.getByText("Cadence", { selector: "dt" })).toBeTruthy();
  stop();
});

test("a sensor added just as the trainer's first cadence arrives leaves Cadence as it was", () => {
  const stop = renderApp();
  engineSays({ ...noRide, cadenceSource: "sensor", devices: realDevices() });
  const devices = realDevices({ cadence: aSensor() });
  engineSays({ ...noRide, cadenceSource: "trainer", devices });
  engineSays(riding({ cadenceRpm: 88, devices }));
  expect(screen.getByText("Cadence", { selector: "dt" })).toBeTruthy();
  stop();
});

test("while another trainer connects, Profile still offers Cadence", () => {
  const stop = renderApp();
  engineSays({ ...noRide, cadenceSource: "sensor", devices: realDevices() });
  engineSays({
    ...noRide,
    cadenceSource: "sensor",
    devices: realDevices({
      trainer: aTrainer({ id: "D0:00:00:00:00:01", state: "idle", phase: "connecting" }),
    }),
  });
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", {
      name: "Profile",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^Shown while riding/ }));
  expect(screen.queryAllByText("Unavailable")).toHaveLength(0);
  expect(screen.getAllByRole("switch", { name: "Cadence" })).toHaveLength(2);
  stop();
});

test("a trainer that comes with its own cadence keeps Cadence as the rider chose it", () => {
  const stop = renderApp();
  engineSays({ ...noRide, cadenceSource: "sensor", devices: realDevices() });
  engineSays({ ...noRide, cadenceSource: "trainer", devices: realDevices() });
  engineSays(riding({ cadenceRpm: 88, devices: realDevices() }));
  expect(screen.getByText("Cadence", { selector: "dt" })).toBeTruthy();
  stop();
});
