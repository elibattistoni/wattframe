import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { memoryFileStore } from "../storage/fileStore";
import { defaultRideSettings } from "../storage/rideFile";
import { RideSettingsProvider, useRideSettings } from "./RideSettingsContext";

const setBlockAlerts = vi.fn();
vi.mock("../platform/engine", () => ({
  engine: { setBlockAlerts: (request: { on: boolean }) => setBlockAlerts(request) },
}));

beforeEach(() => {
  setBlockAlerts.mockReset();
});

function Switch() {
  const { settings, setBlockAlerts: set } = useRideSettings();
  return (
    <button type="button" onClick={() => set(!settings.blockAlerts)}>
      {settings.blockAlerts ? "on" : "off"}
    </button>
  );
}

function renderSwitch() {
  const store = memoryFileStore();
  render(
    <RideSettingsProvider store={store} initial={defaultRideSettings}>
      <Switch />
    </RideSettingsProvider>,
  );
  return store;
}

test("turning block alerts off and on tells the engine each time, at once", () => {
  setBlockAlerts.mockResolvedValue({ done: true });
  renderSwitch();
  fireEvent.click(screen.getByRole("button", { name: "on" }));
  fireEvent.click(screen.getByRole("button", { name: "off" }));
  expect(setBlockAlerts.mock.calls).toEqual([[{ on: false }], [{ on: true }]]);
});

test("an engine that refuses the change does not stop the switch or its saving", async () => {
  setBlockAlerts.mockRejectedValue(new Error("the engine failed"));
  const store = renderSwitch();
  fireEvent.click(screen.getByRole("button", { name: "on" }));
  expect(screen.getByRole("button", { name: "off" })).toBeTruthy();
  await waitFor(() =>
    expect(JSON.parse(store.files.get("ride.json") ?? "{}").blockAlerts).toBe(false),
  );
});
