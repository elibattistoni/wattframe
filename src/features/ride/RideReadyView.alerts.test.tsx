import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CompletedRidesProvider } from "../../app/CompletedRidesContext";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import { WorkoutsProvider } from "../../app/WorkoutsContext";
import type { NotificationState } from "../../platform/alertSound";
import type { EngineState } from "../../platform/engine";
import { memoryFileStore } from "../../storage/fileStore";
import { defaultRideSettings } from "../../storage/rideFile";
import { simulatedDevices } from "../../test/devices";
import { noRides } from "../../test/noRides";
import { RideReadyView } from "./RideReadyView";

// The Ride alerts gate is shared by both tabs of the Ride ready view (R0.3 slice 11, Codex
// review round 2): a tab switch while Android is read must not open the sheet in the hidden
// tab. The engine and Android are faked; the start itself is tested in RideView.test.tsx.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  startRide: vi.fn(),
  getNotifications: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: { startRide: fake.startRide },
  startAndSettle: (request: unknown) => fake.startRide(request),
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => undefined };
  },
}));

vi.mock("../../platform/alertSound", async (actual) => ({
  ...(await actual<typeof import("../../platform/alertSound")>()),
  alerts: { getNotifications: fake.getNotifications, askNotifications: vi.fn() },
}));

afterEach(() => {
  cleanup();
  fake.onState = null;
  fake.startRide.mockReset();
  fake.getNotifications.mockReset();
});

/** No ride, a real trainer connected and ready. */
const ready = {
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
  devices: { ...simulatedDevices, simulated: false },
  lastEnded: null,
} satisfies EngineState;

function renderReady() {
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: 205, name: null }}>
      <WorkoutsProvider store={store} initial={[]}>
        <RideSettingsProvider store={store} initial={{ ...defaultRideSettings, mode: "free" }}>
          <CompletedRidesProvider store={store} source={noRides}>
            <EngineProvider>
              <RideReadyView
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
  act(() => fake.onState?.(ready));
}

test("a tab switch while Android is read leaves the Ride alerts sheet in sight", async () => {
  let answer: (state: NotificationState) => void = () => undefined;
  fake.getNotifications.mockReturnValue(
    new Promise<NotificationState>((resolve) => (answer = resolve)),
  );
  renderReady();

  fireEvent.click(screen.getByRole("button", { name: "Start free ride" }));
  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  await act(async () => answer({ askable: true, permission: "prompt", enabled: false }));

  const sheet = screen.getByRole("dialog", { name: "Ride alerts", hidden: true });
  expect(sheet.closest("[hidden]")).toBeNull();
  expect(fake.startRide).not.toHaveBeenCalled();
});
