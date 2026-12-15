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
const SENSOR = { id: "D0:11:22:33:77:D1", name: null };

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
    cadenceSensor: null,
    cadenceSource: null,
    rows: 0,
    missedSeconds: 0,
    writeErrors: 0,
    starting: false,
    resuming: false,
    refusedAgain: false,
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
  cadence: null,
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
/** The search's own line, first of the sheet's status lines (each found row has one too). */
const searchLine = (sheet: HTMLElement) => within(sheet).getAllByRole("status")[0]?.textContent;

/** A promise the test settles when it wants. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("nothing is shown until the engine is read, nor in a build without real devices", () => {
  renderSection(null);
  expect(screen.queryByRole("region", { name: "Devices" })).toBeNull();

  engineSays(stateWith({ ...simulatedDevices, available: false }));
  expect(screen.queryByRole("region", { name: "Devices" })).toBeNull();
});

test("with nothing added: a trainer, a heart rate monitor and a cadence sensor row, each with Add", () => {
  renderSection(simulatedDevices);

  const rows = within(section()).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Smart trainer Not added · rides use the simulated trainerAdd",
    "Heart rate monitor Not added · optionalAdd",
    "Cadence sensor Not added · optional, for a trainer without cadenceAdd",
  ]);
  // No trainer remembered: rides use the simulated one, so the "need a trainer" note is not true.
  expect(screen.queryByText(/Connect your trainer to ride/)).toBeNull();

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
    screen.getByText("Connect your trainer to ride. You can build workouts without it."),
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
  // The engine, read again after the command, has no trainer: the sheet goes with it.
  engineSays(stateWith(simulatedDevices));
  expect(screen.queryByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeNull();
});

test("Add device lists the trainers, straps and cadence sensors found, connects one and stays open for the next", async () => {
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
  expect(searchLine(sheet)).toBe("Searching nearby… 3 found");
  const found = within(sheet).getByRole("list", { name: "Devices found" });
  expect(
    within(found)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual([
    "KICKR CORE 4F2ASmart trainerConnect",
    "HRM-Pro 91C0Heart rate monitorConnect",
    "Cadence 77D1Cadence sensorConnect",
  ]);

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

test("a forgotten strap found again connects while the search runs and the trainer connects", async () => {
  fake.startSearch.mockReturnValue(new Promise(() => {}));
  fake.forgetDevice.mockResolvedValue(answer(simulatedDevices));
  renderSection(real({ heartRate: { ...trainer({ phase: null }), ...STRAP } }));
  fireEvent.click(within(section()).getByRole("button", { name: /Heart rate monitor HRM/ }));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  await flush();
  engineSays(stateWith(simulatedDevices));

  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  searchSays({
    devices: [
      { ...KICKR, kinds: ["trainer"] },
      { ...STRAP, kinds: ["heart_rate"] },
    ],
  });
  const connecting = real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) });
  fake.connectDevice.mockResolvedValue(answer(connecting));
  fireEvent.click(within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" }));
  await flush();
  engineSays(stateWith(connecting));

  expect(searchLine(sheet)).toBe("Searching nearby… 2 found");
  fireEvent.click(within(sheet).getByRole("button", { name: "Connect HRM-Pro 91C0" }));
  await flush();
  expect(fake.connectDevice).toHaveBeenLastCalledWith({ kind: "heart_rate", ...STRAP });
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
  expect(searchLine(sheet)).toBe("Search finished · 1 found");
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

test("a connected cadence sensor's details say whether the ride uses its cadence", () => {
  const sensor: RememberedDevice = { ...strap(), ...SENSOR };
  renderSection(real({ trainer: trainer({ sendsCadence: false }), cadence: sensor }));

  fireEvent.click(
    within(section()).getByRole("button", { name: "Cadence sensor Cadence 77D1 Connected" }),
  );
  const sheet = screen.getByRole("dialog", { name: "Cadence 77D1" });
  const facts = () =>
    within(sheet)
      .getAllByRole("term")
      .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
  expect(facts()).toEqual(["Sends: Cadence", "Used for the ride: Yes: your trainer sends none"]);

  engineSays(stateWith(real({ trainer: trainer(), cadence: sensor })));
  expect(facts()).toEqual(["Sends: Cadence", "Used for the ride: No: your trainer sends its own"]);

  // Not connected: the ride would have no cadence until it is.
  engineSays(
    stateWith(
      real({ trainer: trainer({ sendsCadence: false }), cadence: { ...sensor, state: "idle" } }),
    ),
  );
  expect(within(sheet).getByText("Not connected")).toBeTruthy();
  expect(facts()).toEqual([
    "Sends: Cadence",
    "Used for the ride: Yes, once connected: your trainer sends none",
  ]);
});

test("one command at a time across Profile and its sheets", async () => {
  renderSection(real({ trainer: trainer({ state: "idle", phase: "idle" }) }));
  const connecting = later<ReturnType<typeof answer>>();
  fake.connectDevice.mockReturnValue(connecting.promise);
  fireEvent.click(within(section()).getByRole("button", { name: "Connect KICKR CORE 4F2A" }));

  // Its name still opens Device details, but Forget waits for the Connect.
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  expect(fake.forgetDevice).not.toHaveBeenCalled();

  connecting.resolve(answer(real({ trainer: trainer() })));
  await flush();
  fake.forgetDevice.mockResolvedValue(answer(simulatedDevices));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  await flush();
  expect(fake.forgetDevice).toHaveBeenCalledTimes(1);
});

test("a Forget that ends after its sheet closed does not close the next one", async () => {
  renderSection(real({ trainer: trainer(), heartRate: strap() }));
  const forgetting = later<ReturnType<typeof answer>>();
  fake.forgetDevice.mockReturnValue(forgetting.promise);
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  fireEvent.click(within(section()).getByRole("button", { name: /Heart rate monitor HRM-Pro/ }));
  forgetting.resolve(answer(real({ heartRate: strap() })));
  await flush();
  expect(screen.getByRole("dialog", { name: "HRM-Pro 91C0" })).toBeTruthy();
});

test("a connection that fails after Connect says why, in Add device and in Profile", async () => {
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  searchSays({ devices: [{ ...KICKR, kinds: ["trainer"] }] });

  const connecting = real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) });
  fake.connectDevice.mockResolvedValue(answer(connecting));
  fireEvent.click(within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" }));
  await flush();
  engineSays(stateWith(connecting));
  engineSays(
    stateWith(real({ trainer: trainer({ state: "idle", phase: "idle", problem: "no_answer" }) })),
  );

  const row = within(sheet).getAllByRole("listitem")[0] as HTMLElement;
  expect(within(row).getByRole("status").textContent).toMatch(/It didn’t answer/);
  expect(within(row).getByRole("button", { name: "Connect KICKR CORE 4F2A" })).toBeTruthy();

  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  const profileRow = within(section()).getAllByRole("listitem")[0] as HTMLElement;
  expect(within(profileRow).getByRole("status").textContent).toMatch(/It didn’t answer/);
});

test("Connect keeps the focus on the row, in Profile and in Add device", async () => {
  renderSection(real({ trainer: trainer({ state: "idle", phase: "idle" }) }));
  const connecting = real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) });
  fake.connectDevice.mockResolvedValue(answer(connecting));

  const connect = within(section()).getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  connect.focus();
  fireEvent.click(connect);
  await flush();
  engineSays(stateWith(connecting));
  expect(document.activeElement).toBe(
    within(section()).getByRole("button", { name: /Smart trainer KICKR CORE 4F2A Connecting/ }),
  );

  // Add device: the standing that takes Connect's place takes the focus.
  engineSays(stateWith(simulatedDevices));
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  searchSays({ devices: [{ ...KICKR, kinds: ["trainer"] }] });
  const add = within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  add.focus();
  fireEvent.click(add);
  await flush();
  engineSays(stateWith(connecting));
  expect(document.activeElement?.textContent).toBe("Connecting…");
  expect(sheet.contains(document.activeElement)).toBe(true);
});

test("only the latest search start counts", async () => {
  const first = later<DevicesState>();
  fake.startSearch.mockReturnValueOnce(first.promise);
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  searchSays({ status: "finished", devices: [{ ...KICKR, kinds: ["trainer"] }] });

  fireEvent.click(within(sheet).getByRole("button", { name: "Search again" }));
  first.reject(new Error("late"));
  await flush();
  expect(within(sheet).queryByText("The search couldn’t start.")).toBeNull();
  expect(within(sheet).getByText("KICKR CORE 4F2A")).toBeTruthy();
});

test("a refusal says why from the state the engine answered with", async () => {
  renderSection(real({ trainer: trainer() }));
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  // The screen has not heard of the waiting start yet; the engine's answer has.
  fake.forgetDevice.mockResolvedValue({
    done: false,
    state: stateWith(real({ trainer: trainer() }), { starting: true }),
  });
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));
  await flush();
  expect(screen.getByRole("alert").textContent).toBe(
    "The trainer can be forgotten once the ride is over.",
  );
});

test("Open Android settings that cannot open says so and keeps the instructions", async () => {
  fake.openSettings.mockResolvedValue({
    done: false,
    state: {
      version: 2,
      permission: "refused",
      bluetooth: "on",
      status: "needs_permission",
      failure: null,
      devices: [],
    },
  });
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  searchSays({ permission: "refused", status: "needs_permission" });
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  fireEvent.click(within(sheet).getByRole("button", { name: "Open Android settings" }));
  await flush();
  expect(within(sheet).getByRole("alert").textContent).toMatch(/Couldn’t open Android settings/);
  expect(
    within(sheet).getByText("In settings: Permissions › Nearby devices › Allow."),
  ).toBeTruthy();
});

test("a device forgotten before Forget answers closes its details, and adding it again opens nothing", async () => {
  renderSection(real({ trainer: trainer() }));
  const forgetting = later<ReturnType<typeof answer>>();
  fake.forgetDevice.mockReturnValue(forgetting.promise);
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  fireEvent.click(screen.getByRole("button", { name: "Forget device" }));

  // The engine says the trainer is gone before it answers the command.
  engineSays(stateWith(simulatedDevices));
  expect(screen.queryByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeNull();
  forgetting.resolve(answer(simulatedDevices));
  await flush();

  engineSays(stateWith(real({ trainer: trainer() })));
  expect(screen.queryByRole("dialog", { name: "KICKR CORE 4F2A" })).toBeNull();
});

test("the focus follows Connect through Connecting and back when the connection fails", async () => {
  const idle = real({ trainer: trainer({ state: "idle", phase: "idle" }) });
  const connecting = real({ trainer: trainer({ state: "reconnecting", phase: "connecting" }) });
  const failed = real({ trainer: trainer({ state: "idle", phase: "idle", problem: "no_answer" }) });
  fake.connectDevice.mockResolvedValue(answer(connecting));

  // Profile: Connect → the row's button → Connect again.
  renderSection(idle);
  let connect = within(section()).getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  connect.focus();
  fireEvent.click(connect);
  await flush();
  engineSays(stateWith(connecting));
  engineSays(stateWith(failed));
  expect(document.activeElement).toBe(
    within(section()).getByRole("button", { name: "Connect KICKR CORE 4F2A" }),
  );

  // Add device: Connect → Connecting… → Connect again.
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  searchSays({ devices: [{ ...KICKR, kinds: ["trainer"] }] });
  connect = within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  connect.focus();
  fireEvent.click(connect);
  await flush();
  engineSays(stateWith(connecting));
  expect(document.activeElement?.textContent).toBe("Connecting…");
  engineSays(stateWith(failed));
  expect(document.activeElement).toBe(
    within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" }),
  );
});

test("a sheet that opens shows no problem left from a command on another device", async () => {
  renderSection(real({ trainer: trainer(), heartRate: strap() }));
  fake.disconnectDevice.mockRejectedValue(new Error("bridge"));
  fireEvent.click(within(section()).getByRole("button", { name: /Smart trainer KICKR/ }));
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await flush();
  expect(screen.getByRole("alert").textContent).toBe("Couldn’t disconnect it. Try again.");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  fireEvent.click(within(section()).getByRole("button", { name: /Heart rate monitor HRM-Pro/ }));
  const sheet = screen.getByRole("dialog", { name: "HRM-Pro 91C0" });
  expect(within(sheet).queryByRole("alert")).toBeNull();
});

test("a late settings failure does not show on the Bluetooth screen", async () => {
  const settings = later<{ done: boolean; state: DevicesState }>();
  fake.openSettings.mockReturnValue(settings.promise);
  renderSection(simulatedDevices);
  fireEvent.click(within(section()).getByRole("button", { name: "Add device" }));
  searchSays({ permission: "refused", status: "needs_permission" });
  const sheet = screen.getByRole("dialog", { name: "Add device" });
  fireEvent.click(within(sheet).getByRole("button", { name: "Open Android settings" }));

  // Back from settings with the permission allowed and Bluetooth off; then the late answer.
  searchSays({ bluetooth: "off", status: "bluetooth_off", version: 3 });
  settings.resolve({
    done: false,
    state: {
      version: 2,
      permission: "refused",
      bluetooth: "on",
      status: "needs_permission",
      failure: null,
      devices: [],
    },
  });
  await flush();
  expect(within(sheet).getByText("Bluetooth is switched off on this phone")).toBeTruthy();
  expect(within(sheet).queryByText(/Couldn’t open Android settings/)).toBeNull();
});
