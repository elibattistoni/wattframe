import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EngineProvider } from "../../app/EngineContext";
import type { DevicesState } from "../../platform/devices";
import type { Devices, EngineState, RememberedDevice } from "../../platform/engine";
import { simulatedDevices } from "../../test/devices";
import { DevicesSection } from "./DevicesSection";

// The engine and the device search, faked: the followers, and the rider's commands.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  onSearch: null as ((state: DevicesState) => void) | null,
  connectDevice: vi.fn(),
  disconnectDevice: vi.fn(),
  forgetDevice: vi.fn(),
  startSearch: vi.fn(),
  stopSearch: vi.fn(),
  turnOnBluetooth: vi.fn(),
  openSettings: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: {
    connectDevice: fake.connectDevice,
    disconnectDevice: fake.disconnectDevice,
    forgetDevice: fake.forgetDevice,
  },
  startAndSettle: vi.fn(),
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => {} };
  },
}));

vi.mock("../../platform/devices", () => ({
  devices: {
    startSearch: fake.startSearch,
    stopSearch: fake.stopSearch,
    turnOnBluetooth: fake.turnOnBluetooth,
    openSettings: fake.openSettings,
  },
  followDevices: (onState: (state: DevicesState) => void) => {
    fake.onSearch = onState;
    return () => (fake.onSearch = null);
  },
}));

afterEach(() => {
  // Closed first: an open Add device sheet stops its search on the way out.
  cleanup();
  fake.onState = null;
  fake.onSearch = null;
  for (const mock of [
    fake.connectDevice,
    fake.disconnectDevice,
    fake.forgetDevice,
    fake.startSearch,
    fake.stopSearch,
    fake.turnOnBluetooth,
    fake.openSettings,
  ]) {
    mock.mockReset();
  }
});

beforeEach(() => {
  // A search that goes on until the test says otherwise (`searchSays`).
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fake.stopSearch.mockResolvedValue({});
});

const KICKR = { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A" };
const STRAP = { id: "E1:22:33:44:91:C0", name: "HRM-Pro 91C0" };

const trainer = (changes: Partial<RememberedDevice> = {}): RememberedDevice => ({
  ...KICKR,
  state: "ready",
  phase: "ready",
  problem: null,
  sendsCadence: true,
  targetPower: true,
  ...changes,
});

const strap = (changes: Partial<RememberedDevice> = {}): RememberedDevice => ({
  ...STRAP,
  state: "ready",
  phase: null,
  problem: null,
  sendsCadence: null,
  targetPower: null,
  ...changes,
});

function stateWith(devices: Devices, changes: Partial<EngineState> = {}): EngineState {
  return {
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
    rows: 0,
    missedSeconds: 0,
    writeErrors: 0,
    starting: false,
    devices,
    lastEnded: null,
    ...changes,
  };
}

const real = (changes: Partial<Devices> = {}): Devices => ({
  available: true,
  simulated: false,
  trainer: null,
  heartRate: null,
  ...changes,
});

function engineSays(state: EngineState) {
  act(() => fake.onState?.(state));
}

function searchSays(changes: Partial<DevicesState>) {
  act(() =>
    fake.onSearch?.({
      version: 1,
      permission: "granted",
      bluetooth: "on",
      status: "searching",
      failure: null,
      devices: [],
      ...changes,
    }),
  );
}

function renderSection(devices: Devices | null) {
  render(
    <EngineProvider>
      <DevicesSection />
    </EngineProvider>,
  );
  if (devices) engineSays(stateWith(devices));
}

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const answer = (devices: Devices) => ({ done: true, state: stateWith(devices) });
const section = () => screen.getByRole("region", { name: "Devices" });

test("nothing is shown until the engine is read, nor in a build without real devices", () => {
  renderSection(null);
  expect(screen.queryByRole("region", { name: "Devices" })).toBeNull();

  engineSays(stateWith({ ...simulatedDevices, available: false }));
  expect(screen.queryByRole("region", { name: "Devices" })).toBeNull();
});

test("with nothing added: a trainer and a heart rate monitor row, each with Add, and no cadence row", () => {
  renderSection(simulatedDevices);

  const rows = within(section()).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Smart trainer Not added · rides use the simulated trainerAdd",
    "Heart rate monitor Not added · optionalAdd",
  ]);
  expect(screen.queryByText(/Cadence sensor/)).toBeNull();
  // No trainer remembered: rides use the simulated one, so the "need a trainer" note is not true.
  expect(screen.queryByText(/You need a trainer to ride/)).toBeNull();

  fireEvent.click(within(section()).getByRole("button", { name: "Add smart trainer" }));
  expect(screen.getByRole("dialog", { name: "Add device" })).toBeTruthy();
  expect(fake.startSearch).toHaveBeenCalledTimes(1);
});

test("a connected trainer's row opens Device details, with what it sends and its control", async () => {
  renderSection(real({ trainer: trainer() }));

  fireEvent.click(
    within(section()).getByRole("button", { name: "Smart trainer KICKR CORE 4F2A Connected" }),
  );
  const sheet = screen.getByRole("dialog", { name: "KICKR CORE 4F2A" });
  expect(within(sheet).getByText("Connected")).toBeTruthy();
  const facts = within(sheet)
    .getAllByRole("term")
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
  expect(facts).toEqual(["Sends: Power, cadence", "Resistance control (ERG): Yes"]);
  expect(within(sheet).queryByText("Signal")).toBeNull();

  fake.disconnectDevice.mockResolvedValue(answer(real({ trainer: trainer({ state: "idle" }) })));
  fireEvent.click(within(sheet).getByRole("button", { name: "Disconnect" }));
  await flush();
  expect(fake.disconnectDevice).toHaveBeenCalledWith({ kind: "trainer" });
});

test("a trainer that sends no cadence and takes no target says so; one not connected does not know yet", () => {
  renderSection(real({ trainer: trainer({ sendsCadence: false, targetPower: false }) }));
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  let sheet = screen.getByRole("dialog", { name: "KICKR CORE 4F2A" });
  expect(within(sheet).getByText("Power")).toBeTruthy();
  expect(within(sheet).getByText("No")).toBeTruthy();

  engineSays(
    stateWith(
      real({
        trainer: trainer({
          state: "idle",
          phase: "idle",
          problem: "no_answer",
          sendsCadence: null,
          targetPower: null,
        }),
      }),
    ),
  );
  sheet = screen.getByRole("dialog", { name: "KICKR CORE 4F2A" });
  expect(within(sheet).getAllByText("Known once connected")).toHaveLength(2);
  expect(within(sheet).getByText(/It didn’t answer/)).toBeTruthy();
  expect(within(sheet).getByRole("button", { name: "Connect" })).toBeTruthy();
});

test("a remembered trainer not connected shows Connect, which connects it again without a search", async () => {
  renderSection(real({ trainer: trainer({ state: "idle", phase: "idle" }) }));

  const row = within(section()).getAllByRole("listitem")[0] as HTMLElement;
  expect(row.textContent).toContain("KICKR CORE 4F2A · not connected");
  expect(
    screen.getByText("You need a trainer to ride. You can build workouts without one."),
  ).toBeTruthy();

  fake.connectDevice.mockResolvedValue(
    answer(real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) })),
  );
  fireEvent.click(within(row).getByRole("button", { name: "Connect KICKR CORE 4F2A" }));
  await flush();
  expect(fake.connectDevice).toHaveBeenCalledWith({ kind: "trainer" });
  expect(fake.startSearch).not.toHaveBeenCalled();

  // Its name still opens Device details, where it can be forgotten.
  fireEvent.click(within(row).getByRole("button", { name: /Smart trainer KICKR CORE 4F2A/ }));
  expect(screen.getByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeTruthy();
});

test("Forget closes Device details; refused during a ride, it says why and stays", async () => {
  renderSection(real({ trainer: trainer() }));
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));

  engineSays(
    stateWith(real({ trainer: trainer() }), { rideId: "20261214-150000", state: "running" }),
  );
  fake.forgetDevice.mockResolvedValue({
    done: false,
    state: stateWith(real({ trainer: trainer() }), { rideId: "20261214-150000" }),
  });
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  await flush();
  expect(screen.getByRole("alert").textContent).toBe(
    "The trainer can be forgotten once the ride is over.",
  );
  expect(screen.getByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeTruthy();

  engineSays(stateWith(real({ trainer: trainer() })));
  fake.forgetDevice.mockResolvedValue(answer(simulatedDevices));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  await flush();
  expect(fake.forgetDevice).toHaveBeenLastCalledWith({ kind: "trainer" });
  expect(screen.queryByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeNull();
});

test("Add device lists the trainers and straps found, connects one and stays open for the next", async () => {
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fake.stopSearch.mockResolvedValue({});
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });

  searchSays({
    devices: [
      { ...KICKR, kinds: ["trainer"] },
      { ...STRAP, kinds: ["heart_rate"] },
      { id: "D0:11:22:33:77:D1", name: null, kinds: ["cadence"] },
    ],
  });
  expect(within(sheet).getByRole("status").textContent).toBe("Searching nearby… 2 found");
  const found = within(sheet).getByRole("list", { name: "Devices found" });
  expect(
    within(found)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual(["KICKR CORE 4F2ASmart trainerConnect", "HRM-Pro 91C0Heart rate monitorConnect"]);

  fake.connectDevice.mockResolvedValue(
    answer(real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) })),
  );
  fireEvent.click(within(found).getByRole("button", { name: "Connect KICKR CORE 4F2A" }));
  await flush();
  expect(fake.connectDevice).toHaveBeenCalledWith({ kind: "trainer", ...KICKR });

  engineSays(stateWith(real({ trainer: trainer() })));
  const rows = within(found).getAllByRole("listitem");
  expect(rows[0]?.textContent).toBe("KICKR CORE 4F2ASmart trainerConnected");
  expect(
    within(rows[1] as HTMLElement).getByRole("button", { name: "Connect HRM-Pro 91C0" }),
  ).toBeTruthy();

  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(fake.stopSearch).toHaveBeenCalledTimes(1);
});

test("a device that gives no name is named by its kind and the end of its address", () => {
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  searchSays({
    status: "finished",
    devices: [{ id: "C4:7C:8D:6A:4F:2A", name: null, kinds: ["trainer", "cadence"] }],
  });
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  expect(within(sheet).getByText("Trainer 4F2A")).toBeTruthy();
  expect(within(sheet).getByRole("status").textContent).toBe("Search finished · 1 found");
  fireEvent.click(within(sheet).getByRole("button", { name: "Search again" }));
  expect(fake.startSearch).toHaveBeenCalledTimes(2);
});

test("a refused permission sends the rider to Android's settings, or Not now closes the sheet", () => {
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fake.openSettings.mockReturnValue(new Promise(() => {}));
  fake.stopSearch.mockResolvedValue({});
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  searchSays({ permission: "refused", status: "needs_permission" });

  const sheet = screen.getByRole("dialog", { name: "Add device" });
  expect(within(sheet).getByText("Permission needed")).toBeTruthy();
  expect(within(sheet).getByText("WattFrame can’t look for your trainer")).toBeTruthy();
  fireEvent.click(within(sheet).getByRole("button", { name: "Open Android settings" }));
  expect(fake.openSettings).toHaveBeenCalledTimes(1);

  fireEvent.click(within(sheet).getByRole("button", { name: "Not now" }));
  expect(screen.queryByRole("dialog", { name: "Add device" })).toBeNull();
  expect(fake.stopSearch).toHaveBeenCalledTimes(1);
});

test("Bluetooth off offers Android's own dialog, without promising that devices reconnect", () => {
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fake.turnOnBluetooth.mockReturnValue(new Promise(() => {}));
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  searchSays({ bluetooth: "off", status: "bluetooth_off" });

  const sheet = screen.getByRole("dialog", { name: "Add device" });
  expect(within(sheet).getByText("Bluetooth is switched off on this phone")).toBeTruthy();
  expect(within(sheet).queryByText(/reconnect/)).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: "Turn on Bluetooth" }));
  expect(fake.turnOnBluetooth).toHaveBeenCalledTimes(1);
});

test("a search that cannot start, or that Android refuses, can be tried again", async () => {
  fake.startSearch.mockRejectedValueOnce(new Error("no plugin"));
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  await flush();
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  expect(within(sheet).getByText("The search couldn’t start.")).toBeTruthy();

  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fireEvent.click(within(sheet).getByRole("button", { name: "Search again" }));
  searchSays({ status: "failed", failure: "too_frequent", version: 2 });
  expect(
    within(sheet).getByText("Android couldn’t search for devices (too_frequent)."),
  ).toBeTruthy();
});

test("a connected strap's details say it sends heart rate, with no trainer facts", () => {
  renderSection(real({ trainer: trainer(), heartRate: strap() }));

  fireEvent.click(
    within(section()).getByRole("button", { name: "Heart rate monitor HRM-Pro 91C0 Connected" }),
  );
  const sheet = screen.getByRole("dialog", { name: "HRM-Pro 91C0" });
  const facts = within(sheet)
    .getAllByRole("term")
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
  expect(facts).toEqual(["Sends: Heart rate"]);
});
