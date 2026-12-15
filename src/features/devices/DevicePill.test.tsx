import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { EngineProvider } from "../../app/EngineContext";
import type { DevicesState } from "../../platform/devices";
import type { EngineState } from "../../platform/engine";
import {
  aSensor,
  aStrap,
  aTrainer,
  noRideWith,
  realDevices,
  simulatedDevices,
} from "../../test/devices";
import { DevicePill } from "./DevicePill";
import { useBluetooth } from "./useBluetooth";

// The engine and the phone's Bluetooth, faked: the followers, and the rider's commands.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  onSearch: null as ((state: DevicesState) => void) | null,
  connectDevice: vi.fn(),
  turnOnBluetooth: vi.fn(),
  startSearch: vi.fn(),
  onManage: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: { connectDevice: fake.connectDevice },
  startAndSettle: vi.fn(),
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => {} };
  },
}));

vi.mock("../../platform/devices", () => ({
  devices: { turnOnBluetooth: fake.turnOnBluetooth, startSearch: fake.startSearch },
  followDevices: (onState: (state: DevicesState) => void) => {
    fake.onSearch = onState;
    return () => (fake.onSearch = null);
  },
}));

afterEach(() => {
  cleanup();
  for (const mock of [fake.connectDevice, fake.turnOnBluetooth, fake.startSearch, fake.onManage])
    mock.mockReset();
});

const engineSays = (state: EngineState) => act(() => fake.onState?.(state));
const phoneSays = (changes: Partial<DevicesState> = {}) =>
  act(() =>
    fake.onSearch?.({
      version: 1,
      permission: "granted",
      bluetooth: "on",
      status: "idle",
      failure: null,
      devices: [],
      ...changes,
    }),
  );

/** The pill, with a button elsewhere that opens the sheet too, as the Ride ready view's. */
function Page() {
  const [open, setOpen] = useState(false);
  const [elsewhere, setElsewhere] = useState(true);
  const phone = useBluetooth();
  return (
    <EngineProvider>
      <DevicePill
        search={phone}
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        onManage={fake.onManage}
      />
      {elsewhere ? <button onClick={() => setOpen(true)}>Elsewhere</button> : null}
      <button onClick={() => setElsewhere(false)}>Take it away</button>
    </EngineProvider>
  );
}

function show(state: EngineState, phone: Partial<DevicesState> = {}) {
  render(<Page />);
  engineSays(state);
  phoneSays(phone);
}

const pill = () => screen.getByRole("button", { name: /Open devices$/ });
const openSheet = () => {
  fireEvent.click(pill());
  return screen.getByRole("dialog", { name: "Devices" });
};
const marks = () =>
  [...pill().querySelectorAll<HTMLElement>("[data-kind]")].map(
    (icon) => `${icon.dataset.kind} ${icon.dataset.mark}`,
  );
const notConnected = { state: "idle", phase: "idle" } as const;
const ride: Partial<EngineState> = { rideId: "20261215-070000", state: "running", mode: "free" };

test("no pill until the engine is read, nor in a build without real devices", () => {
  render(<Page />);
  expect(screen.queryByRole("button", { name: /Open devices/ })).toBeNull();
  engineSays(noRideWith({ ...simulatedDevices, available: false }));
  expect(screen.queryByRole("button", { name: /Open devices/ })).toBeNull();
});

test("the pill follows the devices, and nothing on it searches", () => {
  show(noRideWith(realDevices({ trainer: aTrainer(notConnected) })));
  expect(marks()).toEqual(["trainer off", "heart_rate off"]);
  engineSays(noRideWith(realDevices({ heartRate: aStrap(), cadence: aSensor(notConnected) })));
  expect(marks()).toEqual(["trainer connected", "heart_rate connected", "cadence off"]);
  phoneSays({ version: 2, bluetooth: "off" });
  expect(pill().getAttribute("aria-label")).toMatch(/^Bluetooth off\. Trainer not connected\./);
  openSheet();
  expect(fake.startSearch).not.toHaveBeenCalled();
});

test("the sheet offers Connect only for a device added before", async () => {
  fake.connectDevice.mockResolvedValue({ done: true, state: noRideWith(realDevices()) });
  show(noRideWith(realDevices({ trainer: aTrainer(notConnected) })));
  const sheet = openSheet();
  expect(within(sheet).getByText("Bluetooth is on")).toBeTruthy();
  const rows = within(sheet).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Smart trainer KICKR CORE 4F2A · not connectedConnect",
    "Heart rate monitor Not added · optional",
  ]);

  await act(async () =>
    fireEvent.click(within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" })),
  );
  expect(fake.connectDevice).toHaveBeenCalledWith({ kind: "trainer" });
  engineSays(noRideWith(realDevices()));
  // The outcome is said where the focus is, with the device's name.
  const said = within(sheet)
    .getAllByRole("status")
    .map((line) => line.textContent);
  expect(said).toContain("KICKR CORE 4F2A Connected");
});

test("after Bluetooth is turned on again, nothing connects by itself: Connect is there, with the focus", async () => {
  fake.turnOnBluetooth.mockResolvedValue({ done: true });
  show(noRideWith(realDevices({ trainer: aTrainer(notConnected) })), { bluetooth: "off" });
  const sheet = openSheet();
  expect(within(sheet).queryByRole("button", { name: /^Connect/ })).toBeNull();
  expect(within(sheet).queryByText(/reconnect by themselves/)).toBeNull();

  const turnOn = within(sheet).getByRole("button", { name: "Turn on Bluetooth" });
  turnOn.focus();
  await act(async () => fireEvent.click(turnOn));
  phoneSays({ version: 2, bluetooth: "on" });

  const connect = within(sheet).getByRole("button", { name: "Connect KICKR CORE 4F2A" });
  expect(document.activeElement).toBe(connect);
  expect(fake.connectDevice).not.toHaveBeenCalled();
});

test("with no button left in the sheet, the focus stays in it", async () => {
  fake.turnOnBluetooth.mockResolvedValue({ done: true });
  // A ride on the simulated trainer: nothing to connect, and no Manage devices.
  show(noRideWith(simulatedDevices, ride), { bluetooth: "off" });
  const sheet = openSheet();
  const turnOn = within(sheet).getByRole("button", { name: "Turn on Bluetooth" });
  turnOn.focus();
  await act(async () => fireEvent.click(turnOn));
  phoneSays({ version: 2, bluetooth: "on" });
  expect(document.activeElement).toBe(sheet.querySelector("section"));
});

test("a ride that starts under the open sheet takes Manage devices away, not the focus", () => {
  show(noRideWith(simulatedDevices));
  const sheet = openSheet();
  within(sheet).getByRole("button", { name: "Manage devices" }).focus();
  engineSays(noRideWith(simulatedDevices, ride));
  expect(within(sheet).queryByRole("button", { name: "Manage devices" })).toBeNull();
  expect(document.activeElement).toBe(sheet.querySelector("section"));
});

test("Bluetooth that cannot be turned on from here says what to do", async () => {
  fake.turnOnBluetooth.mockRejectedValue(new Error("no"));
  show(noRideWith(simulatedDevices), { bluetooth: "off" });
  const sheet = openSheet();
  await act(async () =>
    fireEvent.click(within(sheet).getByRole("button", { name: "Turn on Bluetooth" })),
  );
  expect(within(sheet).getByRole("alert").textContent).toMatch(/Turn it on in Quick Settings/);

  // Without Nearby devices Android does not let the app ask: no button that does nothing.
  phoneSays({ version: 2, bluetooth: "off", permission: "not_asked" });
  expect(within(sheet).queryByRole("button", { name: "Turn on Bluetooth" })).toBeNull();
  expect(within(sheet).getByText("Turn it on in Quick Settings.")).toBeTruthy();
});

test("during a ride a lost trainer is red on the pill, and the sheet has no Manage devices", () => {
  const lost = aTrainer({ state: "reconnecting", phase: "waiting", problem: "lost" });
  show(noRideWith(realDevices({ trainer: lost }), { ...ride, state: "hold" }));
  expect(marks()[0]).toBe("trainer lost");
  expect(pill().querySelector("[data-alert]")).not.toBeNull();
  const sheet = openSheet();
  expect(within(sheet).getByText("Connection lost")).toBeTruthy();
  expect(within(sheet).queryByRole("button", { name: "Manage devices" })).toBeNull();
});

test("a lost strap is red without the alert border: the ride goes on", () => {
  const strap = aStrap({ state: "reconnecting", problem: "lost" });
  show(noRideWith(realDevices({ heartRate: strap }), ride));
  expect(marks()).toEqual(["trainer connected", "heart_rate lost"]);
  expect(pill().querySelector("[data-alert]")).toBeNull();
});

test("Manage devices is offered outside a ride", () => {
  show(noRideWith(realDevices()));
  fireEvent.click(within(openSheet()).getByRole("button", { name: "Manage devices" }));
  expect(fake.onManage).toHaveBeenCalledTimes(1);
});

test("when the button that opened the sheet is gone, closing it puts the focus on the pill", () => {
  show(noRideWith(realDevices()));
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  elsewhere.focus();
  fireEvent.click(elsewhere);
  fireEvent.click(screen.getByText("Take it away"));
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Devices" })).getByRole("button", { name: "Close" }),
  );
  expect(document.activeElement).toBe(pill());
});
