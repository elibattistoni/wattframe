import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CompletedRidesProvider } from "../../app/CompletedRidesContext";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import { WorkoutsProvider } from "../../app/WorkoutsContext";
import type { BluetoothState } from "../../platform/devices";
import type { CommandAnswer, EngineState, RideMode } from "../../platform/engine";
import { memoryFileStore } from "../../storage/fileStore";
import { defaultRideSettings } from "../../storage/rideFile";
import { aSensor, aStrap, aTrainer, noRideWith, realDevices } from "../../test/devices";
import { noRides } from "../../test/noRides";
import { RideView } from "./RideView";

// What the Ride view says when a device is lost during a ride (R0.3 slice 10), in both modes.

const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  resume: vi.fn<() => Promise<CommandAnswer>>(),
}));

vi.mock("../../platform/engine", () => ({
  engine: {
    resume: () => fake.resume(),
    readRideSoFar: () => Promise.resolve({ ride: null }),
  },
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => undefined };
  },
}));

beforeEach(() => fake.resume.mockReset());
afterEach(() => (fake.onState = null));

const MODES: RideMode[] = ["free", "plan"];
const onDevices = vi.fn();

/** A ride with the trainer and the strap connected, 30:18 in. */
const riding = (mode: RideMode, changes: Partial<EngineState> = {}): EngineState => ({
  ...noRideWith(realDevices({ heartRate: aStrap() })),
  rideId: "20261209-070000",
  state: "running",
  mode,
  workoutMs: 1_818_000,
  totalMs: mode === "plan" ? 3_960_000 : null,
  stepCount: 1,
  stepLabel: mode === "plan" ? "0" : "Z4",
  stepRemainingMs: mode === "plan" ? 461_000 : null,
  targetW: 189,
  appliedW: 189,
  powerW: 187,
  cadenceRpm: 91,
  heartRateBpm: 148,
  trainer: "ready",
  heartRate: "ready",
  cadenceSource: "trainer",
  ...changes,
});

const trying = { state: "reconnecting", phase: "waiting", problem: "lost" } as const;

const trainerLost = (mode: RideMode, changes: Partial<EngineState> = {}) =>
  riding(mode, {
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
    appliedW: null,
    powerW: null,
    cadenceRpm: null,
    devices: realDevices({ trainer: aTrainer(trying), heartRate: aStrap() }),
    ...changes,
  });

const refusedControl = (mode: RideMode, changes: Partial<EngineState> = {}) =>
  riding(mode, { state: "hold", holdReason: "control_unavailable", appliedW: null, ...changes });

function view(state: EngineState, bluetooth: BluetoothState = "on") {
  const store = memoryFileStore();
  const tree = (radio: BluetoothState) => (
    <ProfileProvider store={store} initial={{ ftp: 205, name: null }}>
      <WorkoutsProvider store={store} initial={[]}>
        <RideSettingsProvider store={store} initial={defaultRideSettings}>
          <CompletedRidesProvider store={store} source={noRides}>
            <EngineProvider>
              <RideView
                onOpenDevices={onDevices}
                bluetooth={radio}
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
    </ProfileProvider>
  );
  const { rerender } = render(tree(bluetooth));
  engineSays(state);
  return { setBluetooth: (radio: BluetoothState) => rerender(tree(radio)) };
}

const engineSays = (state: EngineState) => act(() => fake.onState?.(state));
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const value = (label: string) =>
  screen.queryByText(label, { selector: "dt" })?.nextElementSibling?.textContent;
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const resume = () => screen.getByRole("button", { name: "Resume" });

test.each(MODES)("%s: a lost trainer empties power and cadence and keeps the pulse", (mode) => {
  view(trainerLost(mode));
  expect(alerts()).toEqual(["Trainer connection lostPaused at 30:18 · reconnecting…"]);
  expect(value("Power")).toBe("—");
  expect(value("Cadence")).toBe("—");
  expect(value("Heart rate")).toBe("148bpm");
  expect(screen.getByText("No data from trainer")).toBeTruthy();
  expect(screen.queryByText("after Resume", { exact: false })).toBeNull();
  expect(screen.getByRole("button", { name: "End and save" })).toBeTruthy();

  // Back: live values again, and the resistance only after Resume.
  engineSays(riding(mode, { state: "hold", holdReason: "trainer_disconnected", appliedW: null }));
  expect(alerts()).toEqual([]);
  expect(screen.getByText("Trainer reconnected")).toBeTruthy();
  expect(value("Cadence")).toBe("91rpm");
  expect(screen.getByText("after Resume", { exact: false }).textContent).toBe("189 W after Resume");
});

test.each(MODES)("%s: with Bluetooth off the notice says so, not that it reconnects", (mode) => {
  const { setBluetooth } = view(trainerLost(mode), "off");
  expect(alerts()).toEqual(["Trainer connection lostPaused at 30:18 · Bluetooth is off"]);
  setBluetooth("on");
  expect(alerts()).toEqual(["Trainer connection lostPaused at 30:18 · reconnecting…"]);
});

test("a trainer the rider disconnected is not said to reconnect", () => {
  view(
    trainerLost("free", {
      trainer: "idle",
      devices: realDevices({ trainer: aTrainer({ state: "idle", phase: "idle" }) }),
    }),
  );
  expect(alerts()).toEqual([
    "Trainer connection lostPaused at 30:18 · connect it again in Devices",
  ]);
});

test("an interruption reads as one, unless the trainer is away too", () => {
  view(riding("free", { state: "hold", holdReason: "interrupted" }));
  expect(screen.getByText("Ride paused at 30:18")).toBeTruthy();
  engineSays(trainerLost("free", { holdReason: "interrupted" }));
  expect(alerts()).toEqual(["Trainer connection lostPaused at 30:18 · reconnecting…"]);
});

test.each(MODES)(
  "%s: a trainer that refuses control keeps its readings and is never called lost",
  async (mode) => {
    view(refusedControl(mode));
    expect(alerts()).toEqual([
      "Trainer control unavailableClose other apps that use the trainer, then Resume",
    ]);
    expect(screen.queryByText(/connection lost/)).toBeNull();
    expect(value("Cadence")).toBe("91rpm");
    expect(screen.getByRole("button", { name: "End and save" })).toBeTruthy();

    // Resume asks the trainer; a second tap meanwhile asks nothing.
    fake.resume.mockResolvedValue({ done: true, state: refusedControl(mode, { resuming: true }) });
    fireEvent.click(resume());
    await flush();
    engineSays(refusedControl(mode, { resuming: true }));
    expect(resume().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(resume());
    expect(fake.resume).toHaveBeenCalledTimes(1);
    expect(alerts()).toHaveLength(1);

    // Refused again: it says so, and Resume can be tapped again.
    engineSays(refusedControl(mode, { refusedAgain: true }));
    expect(alerts()).toContain("The trainer refused control again.");
    expect(resume().getAttribute("aria-disabled")).toBeNull();

    // The next answer grants it: the ride runs and nothing of the refusal is left.
    engineSays(refusedControl(mode, { resuming: true }));
    expect(alerts()).toHaveLength(1);
    engineSays(riding(mode));
    expect(alerts()).toEqual([]);
  },
);

test("a Resume refused at once says so, and one given up by leaving the app does not", async () => {
  view(refusedControl("free"));
  // The answer to the tap is already the refusal: the view never sees Resume waiting.
  const refused = refusedControl("free", { refusedAgain: true });
  fake.resume.mockResolvedValue({ done: true, state: refused });
  fireEvent.click(resume());
  await flush();
  engineSays(refused);
  expect(alerts()).toContain("The trainer refused control again.");

  engineSays(refusedControl("free", { resuming: true }));
  engineSays(refusedControl("free"));
  expect(alerts()).toHaveLength(1);
});

test("a simulated ride says nothing about a real strap: its pulse is simulated", () => {
  const { setBluetooth } = view(
    riding("plan", {
      devices: realDevices({ simulated: true, trainer: null, heartRate: aStrap() }),
    }),
  );
  setBluetooth("off");
  expect(screen.queryByText("Heart rate monitor disconnected")).toBeNull();
  expect(value("Heart rate")).toBe("148bpm");
});

test("control refused from another hold says it with the notice alone", () => {
  view(riding("free", { state: "hold", holdReason: "interrupted" }));
  engineSays(riding("free", { state: "hold", holdReason: "interrupted", resuming: true }));
  engineSays(refusedControl("free"));
  expect(alerts()).toEqual([
    "Trainer control unavailableClose other apps that use the trainer, then Resume",
  ]);
});

test.each(MODES)("%s: a lost strap stops nothing: a notice, no pulse, and Pause", (mode) => {
  view(
    riding(mode, {
      heartRate: "reconnecting",
      heartRateBpm: null,
      devices: realDevices({ heartRate: aStrap(trying) }),
    }),
  );
  const notice = screen.getByText("Heart rate monitor disconnected");
  expect(notice.closest('[role="status"]')?.textContent).toBe(
    "Heart rate monitor disconnectedThe ride continues. Reconnecting…",
  );
  expect(alerts()).toEqual([]);
  expect(value("Heart rate")).toBe("—");
  expect(value("Power")).toContain("187W");
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();

  engineSays(riding(mode));
  expect(screen.queryByText("Heart rate monitor disconnected")).toBeNull();
});

test("with the trainer lost too, only the trainer's notice shows; a strap never added has none", () => {
  view(
    trainerLost("plan", {
      heartRateBpm: null,
      devices: realDevices({ trainer: aTrainer(trying), heartRate: aStrap(trying) }),
    }),
  );
  expect(screen.queryByText("Heart rate monitor disconnected")).toBeNull();
  engineSays(riding("plan", { heartRateBpm: null, devices: realDevices() }));
  expect(screen.queryByText("Heart rate monitor disconnected")).toBeNull();
  expect(value("Heart rate")).toBe("—");
});

const noCadence = { cadenceSource: "sensor", cadenceRpm: null } as const;

test.each(MODES)("%s: a cadence nobody measures leaves the view and the switches", (mode) => {
  view(riding(mode, noCadence));
  expect(value("Cadence")).toBeUndefined();

  fireEvent.click(screen.getByRole("button", { name: "Shown while riding" }));
  const sheet = within(screen.getByRole("dialog", { name: "Shown while riding" }));
  expect(sheet.queryByRole("switch", { name: "Cadence" })).toBeNull();
  expect(sheet.getByText("Unavailable").closest("li")?.textContent).toBe(
    "Cadence Your trainer does not send it. Add a cadence sensor in Profile.Unavailable",
  );
  // Its place is free: another value fits, where four were chosen with Cadence.
  expect(sheet.getByRole("status").textContent).toBe(
    mode === "plan" ? "3 of 4 chosen" : "2 of 4 chosen",
  );
  fireEvent.click(sheet.getByRole("switch", { name: "Energy" }));
  expect(sheet.getByRole("switch", { name: "Energy" }).ariaChecked).toBe("true");
});

test("a cadence sensor that was added but is lost is a missing value, not an absent one", () => {
  view(
    riding("free", {
      ...noCadence,
      devices: realDevices({ cadence: aSensor(trying), heartRate: aStrap() }),
    }),
  );
  expect(value("Cadence")).toBe("—");
});

test("the Paused sheet says the trainer is away, and why Resume did nothing", async () => {
  const paused = trainerLost("free", { state: "paused", holdReason: null });
  view(paused);
  const sheet = within(screen.getByRole("dialog", { name: "Paused" }));
  expect(sheet.getByRole("alert").textContent).toBe("Trainer connection lostReconnecting…");

  fake.resume.mockResolvedValueOnce({ done: false, state: paused });
  fireEvent.click(sheet.getByRole("button", { name: "Resume" }));
  await flush();
  expect(sheet.getByText("The trainer is not connected yet.")).toBeTruthy();

  onDevices.mockClear();
  fireEvent.click(sheet.getByRole("button", { name: "Devices" }));
  expect(onDevices).toHaveBeenCalledTimes(1);

  engineSays(riding("free", { state: "paused" }));
  expect(sheet.queryByRole("alert")).toBeNull();
  // The way to Devices is always there, but not in a build without real devices.
  expect(sheet.getByRole("button", { name: "Devices" })).toBeTruthy();
  engineSays(riding("free", { state: "paused", devices: { ...realDevices(), available: false } }));
  expect(sheet.queryByRole("button", { name: "Devices" })).toBeNull();
});

test("on hold, a Resume refused for a lost trainer offers Devices", async () => {
  const lost = trainerLost("free");
  view(lost);
  expect(screen.queryByRole("button", { name: "Devices" })).toBeNull();
  fake.resume.mockResolvedValueOnce({ done: false, state: lost });
  fireEvent.click(resume());
  await flush();
  onDevices.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  expect(onDevices).toHaveBeenCalledTimes(1);
});
