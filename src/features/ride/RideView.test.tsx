import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { StrictMode, useState } from "react";
import { CompletedRidesProvider, type CompletedSource } from "../../app/CompletedRidesContext";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { WorkoutsProvider } from "../../app/WorkoutsContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import type { BluetoothState } from "../../platform/devices";
import type { CommandAnswer, EngineState, RideEnded, StartAnswer } from "../../platform/engine";
import { dispatchBack } from "../../platform/systemBack";
import { memoryFileStore } from "../../storage/fileStore";
import { noRides } from "../../test/noRides";
import { defaultRideSettings, type RideSettings } from "../../storage/rideFile";
import type { Workout } from "../../storage/workoutFiles";
import { entryOf, recordedRide } from "../../test/recordedRide";
import { withTexts } from "./noticeTexts";
import { RideView } from "./RideView";
import { useTargetStep, type ChooseResult } from "./useTargetStep";
import { noRideWith, realDevices, simulatedDevices } from "../../test/devices";

// The engine, faked: the view's follower, its reads, and the commands.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  reads: 0,
  startRide: vi.fn(),
  discard: vi.fn(),
  resume: vi.fn(),
  pause: vi.fn(),
  end: vi.fn(),
  changeTarget: vi.fn(),
  readRideSoFar: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: {
    startRide: fake.startRide,
    discard: fake.discard,
    resume: fake.resume,
    pause: fake.pause,
    end: fake.end,
    changeTarget: fake.changeTarget,
    readRideSoFar: fake.readRideSoFar,
  },
  // The start as the views make it: a waiting start is settled in `engine.test.ts`.
  startAndSettle: (request: unknown) => fake.startRide(request),
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => fake.reads++ };
  },
}));

afterEach(() => {
  fake.onState = null;
  fake.reads = 0;
  fake.startRide.mockReset();
  fake.discard.mockReset();
  fake.resume.mockReset();
  fake.pause.mockReset();
  fake.end.mockReset();
  fake.changeTarget.mockReset();
  fake.readRideSoFar.mockReset();
});

beforeEach(() => {
  // "This ride so far": nothing recorded, unless a test says otherwise.
  fake.readRideSoFar.mockResolvedValue({ ride: null });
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
  appliedW: 170,
  powerW: 168,
  cadenceRpm: 89,
  heartRateBpm: 139,
  ...changes,
});

/** The engine's state after the ride ended in the way given. */
const ended = (reason: RideEnded["reason"], rideId = riding().rideId as string): EngineState => ({
  ...noRide,
  lastEnded: {
    rideId,
    reason,
    mode: "free",
    endedWallMs: 0,
    sessionMs: 65_000,
    workoutMs: 65_000,
    rows: 65,
    missedSeconds: 0,
    writeErrors: 0,
  },
});

const done = (state: EngineState): CommandAnswer => ({ done: true, state });

/** The engine sends a state, as an update or the answer of a read. */
function engineSays(state: EngineState) {
  act(() => fake.onState?.(state));
}

/** The "Planned workout" tab, with no workout chosen. */
const noPlan = {
  workoutId: null,
  onPick: () => undefined,
  onChoose: () => undefined,
  onBuild: () => undefined,
};

function renderRide({
  ftp = 205 as number | null,
  settings = { ...defaultRideSettings, mode: "free" } as RideSettings,
  state = noRide as EngineState | null,
  onSaved = undefined as ((rideId: string) => void) | undefined,
  /** Inside StrictMode, as in development (`main.tsx`). */
  strict = false,
  workouts = [] as Workout[],
  rides = noRides as CompletedSource,
  bluetooth = "on" as BluetoothState,
} = {}) {
  const store = memoryFileStore();
  const view = (
    <ProfileProvider store={store} initial={{ ftp, name: null }}>
      <WorkoutsProvider store={store} initial={workouts}>
        <RideSettingsProvider store={store} initial={settings}>
          <CompletedRidesProvider store={store} source={rides}>
            <EngineProvider>
              <RideView
                onOpenDevices={() => undefined}
                bluetooth={bluetooth}
                onSaved={onSaved}
                plan={noPlan}
              />
            </EngineProvider>
          </CompletedRidesProvider>
        </RideSettingsProvider>
      </WorkoutsProvider>
    </ProfileProvider>
  );
  render(strict ? <StrictMode>{view}</StrictMode> : view);
  if (state) engineSays(state);
  return store;
}

const startButton = () => screen.getByRole("button", { name: "Start free ride" });
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function answer(result: StartAnswer["result"]) {
  fake.startRide.mockResolvedValueOnce({ result, state: noRide });
}

test("opens on Free ride with the warm-up chosen and the watts of the Profile FTP", () => {
  renderRide();

  expect(screen.getByRole("tab", { name: "Free ride" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("heading", { name: "Free ride" })).toBeTruthy();
  const warmUp = screen.getByRole("radio", { name: /Warm-up/ }) as HTMLInputElement;
  expect(warmUp.checked).toBe(true);
  expect(warmUp.closest("label")?.textContent).toContain("Power ramps up · 10 min, 92→154 W");
  expect(screen.getByRole("radio", { name: /Endurance/ }).closest("label")?.textContent).toContain(
    "114–154 W",
  );
  expect(screen.getByRole("radio", { name: /Anaerobic/ }).closest("label")?.textContent).toContain(
    "247+ W",
  );
  expect(screen.getByText("Start pedalling first. Resistance builds over 3 seconds.")).toBeTruthy();
});

test("a zone tile is chosen and the ride starts in it, with the FTP and the ride's name", async () => {
  renderRide();
  fireEvent.click(screen.getByRole("radio", { name: /Threshold/ }));
  expect((screen.getByRole("radio", { name: /Threshold/ }) as HTMLInputElement).checked).toBe(true);

  answer("started");
  fireEvent.click(startButton());
  await flush();

  expect(fake.startRide).toHaveBeenCalledWith({
    mode: "free",
    target: { watts: 200, label: "Z4", texts: { line: "Threshold · 200 W" } },
    texts: { title: "Free ride" },
    ftp: 205,
    info: JSON.stringify({ version: 1, name: "Free ride" }),
    blockAlerts: true,
  });
  // The view reads the state at once instead of waiting for an update.
  expect(fake.reads).toBe(1);
  // It shows the ride when the engine says there is one.
  engineSays(riding());
  expect(screen.getByRole("heading", { name: "Free ride" })).toBe(document.activeElement);
  expect(screen.getByText("168")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
});

test("the start tells the engine that block change alerts are off, when they are", async () => {
  renderRide({ settings: { ...defaultRideSettings, mode: "free", blockAlerts: false } });
  answer("started");
  fireEvent.click(startButton());
  await flush();
  expect(fake.startRide).toHaveBeenCalledWith(expect.objectContaining({ blockAlerts: false }));
});

test("the warm-up starts as a ramp", async () => {
  renderRide();
  answer("started");
  fireEvent.click(startButton());
  await flush();

  expect(fake.startRide.mock.calls[0]?.[0]).toMatchObject({
    target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
  });
});

test("Start tapped twice while the start is on its way starts one ride", async () => {
  renderRide();
  let resolve: (answer: StartAnswer) => void = () => {};
  fake.startRide.mockReturnValueOnce(new Promise<StartAnswer>((done) => (resolve = done)));

  fireEvent.click(startButton());
  fireEvent.click(startButton());
  expect(fake.startRide).toHaveBeenCalledTimes(1);
  expect(startButton().getAttribute("aria-disabled")).toBe("true");

  await act(async () => resolve({ result: "started", state: noRide }));
  expect(startButton().getAttribute("aria-disabled")).toBeNull();
});

test("without an FTP the tiles show shares of the FTP, and Start asks for one first", async () => {
  renderRide({ ftp: null });
  expect(screen.getByRole("radio", { name: /Warm-up/ }).closest("label")?.textContent).toContain(
    "45→75% FTP",
  );
  expect(screen.getByRole("radio", { name: /Recovery/ }).closest("label")?.textContent).toContain(
    "0–55% FTP",
  );
  expect(screen.getByRole("radio", { name: /Anaerobic/ }).closest("label")?.textContent).toContain(
    "Over 120% FTP",
  );

  fireEvent.click(startButton());
  const sheet = screen.getByRole("dialog", { name: "Set your FTP" });
  expect(fake.startRide).not.toHaveBeenCalled();

  fireEvent.change(within(sheet).getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "205" },
  });
  fireEvent.click(within(sheet).getByRole("button", { name: "Save 205 W" }));
  await flush();

  // Saved: the tiles show watts, and the ride starts only when the rider taps Start again.
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("radio", { name: /Warm-up/ }).closest("label")?.textContent).toContain(
    "92→154 W",
  );
  expect(fake.startRide).not.toHaveBeenCalled();
});

test.each([
  ["not_in_front", "The ride did not start because WattFrame left the screen. Start it again."],
  ["trainer_not_ready", "The trainer is not ready yet. Try again in a moment."],
  ["invalid_setup", "The ride could not start. Try again."],
] as const)("a start refused with %s says so and starts nothing", async (result, text) => {
  renderRide();
  answer(result);
  fireEvent.click(startButton());
  await flush();

  expect(screen.getByRole("alert").textContent).toBe(text);
  expect(fake.reads).toBe(0);
  // Choosing another start clears it.
  fireEvent.click(screen.getByRole("radio", { name: /Tempo/ }));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a start that could not be recorded says so", async () => {
  renderRide();
  fake.startRide.mockRejectedValueOnce(
    Object.assign(new Error("no space"), { code: "RECORDING_FAILED" }),
  );
  fireEvent.click(startButton());
  await flush();

  expect(screen.getByRole("alert").textContent).toBe(
    "The phone could not store the ride, so it did not start. Try again.",
  );
});

test("a ride that is already running is shown, not started again", async () => {
  renderRide();
  answer("already_riding");
  fireEvent.click(startButton());
  await flush();

  expect(fake.reads).toBe(1);
  expect(screen.queryByRole("alert")).toBeNull();
  engineSays(riding());
  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
});

test("the answer of a start that arrives after the view is gone changes nothing", async () => {
  renderRide();
  let resolve: (answer: StartAnswer) => void = () => {};
  fake.startRide.mockReturnValueOnce(new Promise<StartAnswer>((done) => (resolve = done)));
  fireEvent.click(startButton());
  // The ride starts; an update shows it before the start's answer arrives.
  engineSays(riding());
  await act(async () => resolve({ result: "started", state: riding() }));

  expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
});

test("the tab chosen last is kept on the phone, and the view opens on it", async () => {
  const store = renderRide();
  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  await flush();

  expect(screen.getByRole("heading", { name: "Choose a workout" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toMatchObject({
    version: 1,
    mode: "plan",
  });
});

test("the view opens on Planned workout when that was the last tab", () => {
  renderRide({ settings: { ...defaultRideSettings, mode: "plan" } });

  expect(screen.getByRole("tab", { name: "Planned workout" }).getAttribute("aria-selected")).toBe(
    "true",
  );
});

test("Start waits while the trainer is not connected", () => {
  renderRide({ state: { ...noRide, trainer: "reconnecting" } });

  expect((startButton() as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Waiting for the trainer to connect.")).toBeTruthy();
});

test("the demo label shows on both tabs, only while rides use the simulated trainer", () => {
  const line = "Simulated trainer";
  renderRide();
  // On both tabs; the hidden one is mounted too.
  expect(screen.queryAllByText(line)).toHaveLength(2);
  engineSays({
    ...noRide,
    devices: {
      available: true,
      simulated: false,
      trainer: {
        id: "C4:7C:8D:6A:4F:2A",
        name: "KICKR",
        state: "ready",
        phase: "ready",
        problem: null,
        sendsCadence: true,
        targetPower: true,
      },
      heartRate: null,
      cadence: null,
    },
  });
  expect(screen.queryByText(line)).toBeNull();
});

test("a trainer the engine still has as ready cannot start a ride with Bluetooth off, on either tab", () => {
  renderRide({ state: noRideWith(realDevices()), bluetooth: "off", workouts: [] });
  expect((startButton() as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByText("Bluetooth is off")).toHaveLength(2);
  fireEvent.click(startButton());
  expect(fake.startRide).not.toHaveBeenCalled();
});

test("a start the trainer refuses control for says so", async () => {
  renderRide();
  fake.startRide.mockResolvedValue({ result: "control_unavailable", state: noRide });
  await act(async () => fireEvent.click(startButton()));
  expect(screen.getByRole("alert").textContent).toBe(
    "Trainer control unavailable. Close other apps that use the trainer, then try again.",
  );
});

test("a look at the other tab while a start is on its way does not start a second ride", async () => {
  renderRide();
  fireEvent.click(screen.getByRole("radio", { name: /Tempo/ }));
  let resolve: (answer: StartAnswer) => void = () => {};
  fake.startRide.mockReturnValueOnce(new Promise<StartAnswer>((done) => (resolve = done)));
  fireEvent.click(startButton());

  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  fireEvent.click(screen.getByRole("tab", { name: "Free ride" }));
  // The panel kept the chosen start and the start on its way.
  expect((screen.getByRole("radio", { name: /Tempo/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(startButton());
  expect(fake.startRide).toHaveBeenCalledTimes(1);

  await act(async () => resolve({ result: "started", state: noRide }));
});

test("each tab controls its own panel, and the shown panel is in the Tab order", () => {
  renderRide();

  for (const name of ["Planned workout", "Free ride"]) {
    const tab = screen.getByRole("tab", { name });
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("tabindex")).toBe("0");
  }
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
    screen.getByRole("tab", { name: "Free ride" }).id,
  );
});

test("a Resume the engine refuses says so, and the ride stays as it is", async () => {
  renderRide({ state: riding({ state: "hold", holdReason: "interrupted" }) });
  fake.resume.mockResolvedValueOnce({
    done: false,
    state: riding({ state: "hold", holdReason: "interrupted" }),
  });
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();

  expect(screen.getByRole("alert").textContent).toBe(
    "The ride did not resume. Make sure WattFrame is on the screen and try again.",
  );
  expect(fake.reads).toBe(1);
});

test("a ride that starts leaves the focus where the rider moved it", async () => {
  renderRide();
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  answer("started");
  fireEvent.click(startButton());
  await flush();

  elsewhere.focus();
  engineSays(riding());
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
});

test("leaving the Ride tab while a start is on its way and coming back does not start a second ride", async () => {
  function Away() {
    const [away, setAway] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setAway((was) => !was)}>
          Elsewhere
        </button>
        {away ? null : <RideView onOpenDevices={() => undefined} bluetooth="on" plan={noPlan} />}
      </>
    );
  }
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: 205, name: null }}>
      <WorkoutsProvider store={store} initial={[]}>
        <RideSettingsProvider store={store} initial={{ ...defaultRideSettings, mode: "free" }}>
          <CompletedRidesProvider store={store} source={noRides}>
            <EngineProvider>
              <Away />
            </EngineProvider>
          </CompletedRidesProvider>
        </RideSettingsProvider>
      </WorkoutsProvider>
    </ProfileProvider>,
  );
  engineSays(noRide);
  let resolve: (answer: StartAnswer) => void = () => {};
  fake.startRide.mockReturnValueOnce(new Promise<StartAnswer>((done) => (resolve = done)));
  fireEvent.click(startButton());

  fireEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
  fireEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(startButton().getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(startButton());
  expect(fake.startRide).toHaveBeenCalledTimes(1);

  await act(async () => resolve({ result: "started", state: noRide }));
  // The tap on the view opened again did nothing; the start's own answer reads the state.
  expect(fake.reads).toBe(1);
  expect(startButton().getAttribute("aria-disabled")).toBeNull();
});

// The Ride view (board 2 of "Ride v1") and its sheets.

const pauseButton = () => screen.getByRole("button", { name: "Pause" });
/** System back, as Android sends it. True if something took it. */
function back(): boolean {
  let taken = false;
  act(() => {
    taken = dispatchBack();
  });
  return taken;
}
const metric = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
/** The Pause or end sheet's Pause: the view's own Pause is behind the dialog. */
const sheetButton = (sheet: string, name: string) =>
  within(screen.getByRole("dialog", { name: sheet })).getByRole("button", { name });

test("a ride running when the view opens is shown at once: power, target, zone and the four metrics", () => {
  renderRide({ state: riding() });

  expect(screen.getByRole("heading", { name: "Free ride" })).toBeTruthy();
  expect(screen.getByText("Recording")).toBeTruthy();
  expect(metric("Power")).toBe("168W");
  expect(screen.getByText((_, element) => element?.textContent === "Target 170 W")).toBeTruthy();
  expect(screen.getByText("Z3 Tempo")).toBeTruthy();
  expect(metric("Heart rate")).toBe("139bpm");
  expect(metric("Cadence")).toBe("89rpm");
  expect(metric("In zone")).toBe("1:05");
  expect(metric("Elapsed time")).toBe("1:05");
  expect(pauseButton()).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
});

test("free ride cadence rounds to whole rpm", () => {
  renderRide({ state: riding({ cadenceRpm: 85.5 }) });
  expect(metric("Cadence")).toBe("86rpm");

  engineSays(riding({ cadenceRpm: 0 }));
  expect(metric("Cadence")).toBe("0rpm");
});

test("a value that did not come shows a dash, never 0", () => {
  renderRide({ state: riding({ powerW: null, heartRateBpm: null, cadenceRpm: null }) });

  expect(metric("Power")).toBe("—");
  expect(metric("Heart rate")).toBe("—");
  expect(metric("Cadence")).toBe("—");
});

test("Pause asks “Pause or end?”; Keep riding and system back close it and change nothing", () => {
  renderRide({ state: riding() });

  fireEvent.click(pauseButton());
  const sheet = screen.getByRole("dialog", { name: "Pause or end?" });
  expect(within(sheet).getByText("Free ride · 1:05")).toBeTruthy();
  fireEvent.click(within(sheet).getByRole("button", { name: "Keep riding" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(pauseButton());
  expect(back()).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fake.pause).not.toHaveBeenCalled();
  expect(fake.end).not.toHaveBeenCalled();
});

test("Pause pauses the ride and the Paused sheet takes the place of “Pause or end?”", async () => {
  renderRide({ state: riding() });
  fireEvent.click(pauseButton());
  fake.pause.mockResolvedValueOnce(done(riding({ state: "paused" })));
  fireEvent.click(sheetButton("Pause or end?", "Pause"));
  await flush();

  expect(fake.pause).toHaveBeenCalledTimes(1);
  expect(fake.reads).toBe(1);
  engineSays(riding({ state: "paused" }));
  expect(screen.queryByRole("dialog", { name: "Pause or end?" })).toBeNull();
  const paused = screen.getByRole("dialog", { name: "Paused" });
  expect(within(paused).getByText("1:05 done")).toBeTruthy();
});

test("the Paused sheet shows whenever the ride is paused, and nothing dismisses it", () => {
  renderRide({ state: riding({ state: "paused" }) });
  const paused = screen.getByRole<HTMLDialogElement>("dialog", { name: "Paused" });

  // System back is taken and does nothing; so do a tap outside and the browser's cancel.
  expect(back()).toBe(true);
  fireEvent.click(paused);
  fireEvent(paused, new Event("cancel", { cancelable: true }));
  // A drag on its top does not move it: there is no handle to drag.
  const top = within(paused).getByRole("heading", { name: "Paused" }).parentElement
    ?.parentElement as HTMLElement;
  fireEvent.pointerDown(top, { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(top, { pointerId: 1, clientY: 500 });
  fireEvent.pointerUp(top, { pointerId: 1, clientY: 500 });
  // The browser closing it by itself opens it again.
  act(() => {
    paused.close();
    paused.dispatchEvent(new Event("close"));
  });

  expect(screen.getByRole("dialog", { name: "Paused" })).toBe(paused);
  expect(paused.open).toBe(true);
  expect(paused.querySelector("section")?.style.transform).toBe("");
  expect(paused.querySelector('[aria-hidden="true"][class*="handle"]')).toBeNull();
});

test("Resume on the Paused sheet resumes; the focus comes back to Pause", async () => {
  renderRide({ state: riding({ state: "paused" }) });
  fake.resume.mockResolvedValueOnce(done(riding()));
  sheetButton("Paused", "Resume").focus();
  fireEvent.click(sheetButton("Paused", "Resume"));
  await flush();

  expect(fake.resume).toHaveBeenCalledTimes(1);
  engineSays(riding());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(pauseButton());
});

test("a Resume refused on the Paused sheet says so, and the sheet stays", async () => {
  renderRide({ state: riding({ state: "paused" }) });
  fake.resume.mockResolvedValueOnce({ done: false, state: riding({ state: "paused" }) });
  fireEvent.click(sheetButton("Paused", "Resume"));
  await flush();

  expect(
    within(screen.getByRole("dialog", { name: "Paused" })).getByRole("alert").textContent,
  ).toBe("The ride did not resume. Make sure WattFrame is on the screen and try again.");
});

test("End and save ends the ride: the Ride ready view says “Ride saved”, on the tab ridden", async () => {
  const store = renderRide({
    settings: { ...defaultRideSettings, mode: "plan" },
    state: riding({ state: "paused" }),
  });
  fake.end.mockResolvedValueOnce(done(ended("user_end")));
  fireEvent.click(sheetButton("Paused", "End and save"));
  await flush();

  expect(fake.end).toHaveBeenCalledTimes(1);
  engineSays(ended("user_end"));
  expect(screen.getByRole("tab", { name: "Free ride" }).getAttribute("aria-selected")).toBe("true");
  await waitFor(() => expect(screen.getByText("Ride saved")).toBeTruthy());
  expect(screen.getByRole("heading", { name: "Free ride" })).toBe(document.activeElement);
  await flush();
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toMatchObject({
    version: 1,
    mode: "free",
  });

  // The next start leaves it behind.
  answer("started");
  fireEvent.click(startButton());
  await flush();
  expect(screen.queryByText("Ride saved")).toBeNull();
});

test("a ride the phone could not store whole says so, instead of “Ride saved”", async () => {
  renderRide({ state: riding({ state: "paused" }) });
  const end = ended("user_end");
  const partly = { ...end, lastEnded: end.lastEnded && { ...end.lastEnded, writeErrors: 2 } };
  fake.end.mockResolvedValueOnce(done(partly));
  fireEvent.click(sheetButton("Paused", "End and save"));
  await flush();

  engineSays(partly);
  await waitFor(() =>
    expect(
      screen.getByText("The ride ended, but the phone could not store all of it"),
    ).toBeTruthy(),
  );
  expect(screen.queryByText("Ride saved")).toBeNull();
});

test("with a view for saved rides, End and save opens it instead of the Ride ready view", async () => {
  const onSaved = vi.fn();
  renderRide({ state: riding({ state: "paused" }), onSaved });
  fake.end.mockResolvedValueOnce(done(ended("user_end")));
  fireEvent.click(sheetButton("Paused", "End and save"));
  await flush();
  const end = ended("user_end");
  engineSays(end);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(end.lastEnded?.rideId));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Ride saved")).toBeNull();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
});

test("a planned workout that ended by itself opens its ride's view, as End and save does", async () => {
  const onSaved = vi.fn();
  renderRide({ state: riding({ mode: "plan", totalMs: 600_000, stepLabel: "0" }), onSaved });
  const end = ended("complete");
  engineSays({ ...end, lastEnded: end.lastEnded && { ...end.lastEnded, mode: "plan" } });
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(end.lastEnded?.rideId));
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test("a ride not stored whole, or discarded, stays on the Ride ready view", async () => {
  const onSaved = vi.fn();
  renderRide({ state: riding({ state: "paused" }), onSaved });
  const end = ended("user_end");
  const partly = { ...end, lastEnded: end.lastEnded && { ...end.lastEnded, writeErrors: 2 } };
  engineSays(partly);
  await waitFor(() =>
    expect(
      screen.getByText("The ride ended, but the phone could not store all of it"),
    ).toBeTruthy(),
  );
  engineSays(riding({ rideId: "r2" }));
  engineSays(ended("discarded", "r2"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Start free ride" })).toBeTruthy());
  expect(onSaved).not.toHaveBeenCalled();
});

test("“End and save” on “Pause or end?” ends the ride without pausing it", async () => {
  renderRide({ state: riding() });
  fireEvent.click(pauseButton());
  fake.end.mockResolvedValueOnce(done(ended("user_end")));
  fireEvent.click(sheetButton("Pause or end?", "End and save"));
  await flush();

  expect(fake.end).toHaveBeenCalledTimes(1);
  expect(fake.pause).not.toHaveBeenCalled();
  engineSays(ended("user_end"));
  expect(startButton()).toBeTruthy();
});

test("Discard ride asks first; Keep ride goes back to the Paused sheet", () => {
  renderRide({ state: riding({ state: "paused" }) });
  fireEvent.click(sheetButton("Paused", "Discard ride"));

  const ask = screen.getByRole("dialog", { name: "Discard this ride?" });
  expect(
    within(ask).getByText("1:05 of riding will not be saved. This can’t be undone."),
  ).toBeTruthy();
  fireEvent.click(within(ask).getByRole("button", { name: "Keep ride" }));
  expect(screen.queryByRole("dialog", { name: "Discard this ride?" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Paused" })).toBeTruthy();

  // System back on the question is Keep ride too; on the Paused sheet it then does nothing.
  fireEvent.click(sheetButton("Paused", "Discard ride"));
  back();
  expect(screen.queryByRole("dialog", { name: "Discard this ride?" })).toBeNull();
  expect(fake.discard).not.toHaveBeenCalled();
});

test("Discard ends the ride and keeps nothing: the Ride ready view comes back, without a message", async () => {
  renderRide({
    settings: { ...defaultRideSettings, mode: "plan" },
    state: riding({ state: "paused" }),
  });
  fireEvent.click(sheetButton("Paused", "Discard ride"));
  fake.discard.mockResolvedValueOnce(done(ended("discarded")));
  fireEvent.click(sheetButton("Discard this ride?", "Discard"));
  await flush();

  expect(fake.discard).toHaveBeenCalledTimes(1);
  expect(fake.reads).toBe(1);
  engineSays(ended("discarded"));
  expect(startButton()).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Free ride" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("heading", { name: "Free ride" })).toBe(document.activeElement);
  await flush();
  expect(screen.queryByText("Ride saved")).toBeNull();
});

test("a discard that failed says so and the ride stays", async () => {
  renderRide({ state: riding({ state: "paused" }) });
  fireEvent.click(sheetButton("Paused", "Discard ride"));
  fake.discard.mockRejectedValueOnce(new Error("engine"));
  fireEvent.click(sheetButton("Discard this ride?", "Discard"));
  await flush();

  expect(screen.getByRole("alert").textContent).toBe("The ride could not be discarded. Try again.");
  expect(screen.getByRole("dialog", { name: "Paused" })).toBeTruthy();
});

test("an end the view did not see happen is still recognised from lastEnded", async () => {
  renderRide({ state: riding() });
  // No command from this view: the ride ended elsewhere and the next state says so.
  engineSays(ended("user_end"));
  await waitFor(() => expect(screen.getByText("Ride saved")).toBeTruthy());
});

test("the end of another ride says nothing", async () => {
  renderRide({ state: riding() });
  engineSays(ended("user_end", "20261208-180000"));
  await flush();
  expect(startButton()).toBeTruthy();
  expect(screen.queryByText("Ride saved")).toBeNull();
});

test("the answer of a Pause that arrives after the ride ended says nothing", async () => {
  renderRide({ state: riding() });
  fireEvent.click(pauseButton());
  let resolve: (answer: CommandAnswer) => void = () => {};
  fake.pause.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (resolve = settle)));
  fireEvent.click(sheetButton("Pause or end?", "Pause"));

  engineSays(ended("user_end"));
  await act(async () => resolve({ done: false, state: ended("user_end") }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(startButton()).toBeTruthy();
});

// "Ride in": the ±5 W stepper.

const plus = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Increase target by 5 watts" });
const minus = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Decrease target by 5 watts" });
const stepperValue = () => plus().previousElementSibling?.textContent;

test("+ and − change the target by 5 W, with the zone of the new watts", async () => {
  renderRide({ state: riding() });
  expect(stepperValue()).toBe("170 WTarget · 83% FTP");

  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 175, stepIndex: 1 })));
  fireEvent.click(plus());
  expect(stepperValue()).toBe("175 WTarget · 85% FTP");
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(withTexts({ watts: 175, label: "Z3" }, 205));
  expect(fake.reads).toBe(1);
  engineSays(riding({ targetW: 175, stepIndex: 1, stepElapsedMs: 0 }));

  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 170, stepIndex: 2 })));
  fireEvent.click(minus());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(withTexts({ watts: 170, label: "Z3" }, 205));
});

test("a step across a zone limit changes the zone without asking", async () => {
  renderRide({ state: riding({ targetW: 185 }) });
  expect(screen.getByText("Z3 Tempo")).toBeTruthy();

  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 190, stepIndex: 1 })));
  fireEvent.click(plus());
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledWith(withTexts({ watts: 190, label: "Z4" }, 205));
  expect(screen.queryByRole("dialog")).toBeNull();
  engineSays(riding({ targetW: 190, stepIndex: 1, stepElapsedMs: 0 }));
  expect(screen.getByText("Z4 Threshold")).toBeTruthy();
});

test("quick taps add up: the next change starts from the target asked for", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 185, stepIndex: 2 })));

  fireEvent.click(plus());
  fireEvent.click(plus());
  fireEvent.click(plus());
  expect(stepperValue()).toBe("185 WTarget · 90% FTP");
  // One change at a time: the taps after the first wait, and only the last one is sent.
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);

  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget.mock.calls).toEqual([
    [withTexts({ watts: 175, label: "Z3" }, 205)],
    [withTexts({ watts: 185, label: "Z3" }, 205)],
  ]);
  engineSays(riding({ targetW: 185, stepIndex: 2, stepElapsedMs: 0 }));
  expect(stepperValue()).toBe("185 WTarget · 90% FTP");
});

test("a change the engine refuses drops what was asked for: the stepper shows the engine's target", async () => {
  renderRide({ state: riding() });
  fake.changeTarget.mockResolvedValueOnce({ done: false, state: riding({ state: "hold" }) });
  fireEvent.click(plus());
  await flush();

  expect(stepperValue()).toBe("170 WTarget · 83% FTP");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a change that failed says so", async () => {
  renderRide({ state: riding() });
  fake.changeTarget.mockRejectedValueOnce(new Error("engine"));
  fireEvent.click(plus());
  await flush();

  expect(screen.getByRole("alert").textContent).toBe("The target could not be changed. Try again.");
  expect(stepperValue()).toBe("170 WTarget · 83% FTP");
});

test("the stepper stays between 0 W and 150 % of the FTP, and waits while the ride is paused", () => {
  renderRide({ state: riding({ targetW: 0 }) });
  expect(minus().disabled).toBe(true);
  expect(plus().disabled).toBe(false);

  engineSays(riding({ targetW: 307 }));
  expect(plus().disabled).toBe(true);

  engineSays(riding({ state: "paused" }));
  expect(plus().disabled).toBe(true);
  expect(minus().disabled).toBe(true);
});

test("a change asked for while another is on its way is not sent once the ride is paused", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  engineSays(riding({ state: "paused" }));
  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
});

test("a change asked for on one ride is never sent to the ride that replaces it", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  engineSays(riding({ rideId: "20261209-073000", targetW: 220 }));
  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
  expect(stepperValue()).toBe("220 WTarget · 107% FTP");
});

test("taps waiting behind a change are dropped by a Pause, even one resumed before its answer", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  engineSays(riding({ state: "paused", stepIndex: 1, targetW: 175 }));
  engineSays(riding({ stepIndex: 1, targetW: 175 }));
  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
  expect(stepperValue()).toBe("175 WTarget · 85% FTP");
});

test("a change accepted just before a hold sends nothing more", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  await act(async () =>
    first(done(riding({ state: "hold", holdReason: "interrupted", targetW: 175, stepIndex: 1 }))),
  );
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
});

test("taps waiting behind a change do not overwrite a newer target from elsewhere", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  engineSays(riding({ targetW: 200, stepIndex: 2, stepElapsedMs: 0 }));
  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
  expect(stepperValue()).toBe("200 WTarget · 98% FTP");
});

test("a newer target than the one asked for is shown, and the next step starts from it", async () => {
  renderRide({ state: riding() });
  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 175, stepIndex: 1 })));
  fireEvent.click(plus());
  await flush();

  // Another change (a zone tile, later) came after it: the engine's target wins.
  engineSays(riding({ targetW: 200, stepIndex: 2, stepElapsedMs: 0 }));
  expect(stepperValue()).toBe("200 WTarget · 98% FTP");
  fake.changeTarget.mockResolvedValueOnce(done(riding({ targetW: 205, stepIndex: 3 })));
  fireEvent.click(plus());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(withTexts({ watts: 205, label: "Z4" }, 205));
});

// A ride on hold: not paused by the rider.

test("a ride on hold after an interruption says why, and offers Resume and End and save", async () => {
  renderRide({ state: riding({ state: "hold", holdReason: "interrupted" }) });

  expect(screen.getByText("Ride paused at 1:05")).toBeTruthy();
  expect(screen.getByText("WattFrame was interrupted · Resume when you are ready")).toBeTruthy();
  // The engine released the trainer: the target is what Resume will apply.
  expect(screen.getByText("after Resume", { exact: false }).textContent).toBe("170 W after Resume");
  expect(screen.queryByText("Target", { exact: false })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Increase target/ })).toBeNull();

  fake.end.mockResolvedValueOnce(done(ended("user_end")));
  fireEvent.click(screen.getByRole("button", { name: "End and save" }));
  await flush();
  expect(fake.end).toHaveBeenCalledTimes(1);
});

test("a lost trainer reads differently from an interruption, and from a trainer that is back", () => {
  renderRide({
    state: riding({
      state: "hold",
      holdReason: "trainer_disconnected",
      trainer: "reconnecting",
      powerW: null,
    }),
  });
  expect(screen.getByRole("alert").textContent).toBe(
    "Trainer connection lostPaused at 1:05 · reconnecting…",
  );
  expect(metric("Power")).toBe("—");

  engineSays(riding({ state: "hold", holdReason: "trainer_disconnected", powerW: 0 }));
  expect(screen.getByText("Trainer reconnected")).toBeTruthy();
  expect(screen.getByText("after Resume", { exact: false }).textContent).toBe("170 W after Resume");
});

test("on hold, a Resume refused while the trainer is away says so", async () => {
  const lost = riding({
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
  });
  renderRide({ state: lost });
  fake.resume.mockResolvedValueOnce({ done: false, state: lost });
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();

  expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(
    "The trainer is not connected yet.",
  );
});

test("Resume after a hold gives the focus to Pause", async () => {
  renderRide({ state: riding({ state: "hold", holdReason: "interrupted" }) });
  const resume = screen.getByRole("button", { name: "Resume" });
  resume.focus();
  fake.resume.mockResolvedValueOnce(done(riding()));
  fireEvent.click(resume);
  await flush();

  engineSays(riding());
  expect(document.activeElement).toBe(pauseButton());
});

test("a Resume refusal that arrives after the trainer came back says nothing", async () => {
  const lost = riding({
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
  });
  renderRide({ state: lost });
  let refuse: (answer: CommandAnswer) => void = () => {};
  fake.resume.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (refuse = settle)));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  engineSays(riding({ state: "hold", holdReason: "trainer_disconnected" }));
  await act(async () => refuse({ done: false, state: lost }));
  await flush();
  expect(screen.getByText("Trainer reconnected")).toBeTruthy();
  expect(screen.queryByText("The trainer is not connected yet.")).toBeNull();
});

test("a Resume refusal goes once the trainer comes back", async () => {
  const lost = riding({
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
  });
  renderRide({ state: lost });
  fake.resume.mockResolvedValueOnce({ done: false, state: lost });
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();
  expect(screen.getByText("The trainer is not connected yet.")).toBeTruthy();

  engineSays(riding({ state: "hold", holdReason: "trainer_disconnected" }));
  expect(screen.queryByText("The trainer is not connected yet.")).toBeNull();
});

test("a ride that takes the place of another moves the focus to its title", () => {
  renderRide({ state: riding() });
  plus().focus();

  engineSays(riding({ rideId: "20261209-073000" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Free ride" }));
});

test("a Resume refusal that went does not come back when the trainer is lost again", async () => {
  const lost = riding({
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
  });
  renderRide({ state: lost });
  fake.resume.mockResolvedValueOnce({ done: false, state: lost });
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();
  expect(screen.getByText("The trainer is not connected yet.")).toBeTruthy();

  engineSays(riding({ state: "hold", holdReason: "trainer_disconnected" }));
  engineSays(lost);
  expect(screen.queryByText("The trainer is not connected yet.")).toBeNull();
});

test("a Resume that fails after the ride is running again says nothing", async () => {
  renderRide({ state: riding({ state: "hold", holdReason: "interrupted" }) });
  let fail: (error: Error) => void = () => {};
  fake.resume.mockReturnValueOnce(new Promise<CommandAnswer>((_, reject) => (fail = reject)));
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));

  engineSays(riding());
  await act(async () => fail(new Error("engine")));
  await flush();
  expect(screen.queryByText("The ride could not resume. Try again.")).toBeNull();
});

// "Ride in": the zone tiles and "Change zone?".

const tile = (name: RegExp) => screen.getByRole<HTMLButtonElement>("radio", { name });
const zoneSheet = () => screen.getByRole("dialog", { name: "Change zone?" });
const switchButton = () => within(zoneSheet()).getByRole("button", { name: /^Switch to/ });

test("the tiles loop through warm-up, Z1 to Z6 and cool-down; the zone of the target is marked", () => {
  renderRide({ state: riding() });

  const tiles = within(screen.getByRole("radiogroup", { name: "Ride in" })).getAllByRole("radio");
  expect(tiles.map((item) => item.textContent)).toEqual([
    "Warm-upPower ramps up",
    "Z1Recovery0–113 W",
    "Z2Endurance114–154 W",
    "Z3Tempo155–185 W",
    "Z4Threshold186–215 W",
    "Z5VO2max216–246 W",
    "Z6Anaerobic247+ W",
    "Cool-downPower ramps down",
  ]);
  expect(tiles.filter((item) => item.getAttribute("aria-checked") === "true")).toEqual([
    tile(/Tempo/),
  ]);
  expect(screen.getByText("Swipe · tap to choose · confirm to apply")).toBeTruthy();
});

test("a zone tile asks first; Switch moves the target to the zone over 3 s", async () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Threshold/));

  const sheet = zoneSheet();
  expect(within(sheet).getByText("You tapped Z4 Threshold")).toBeTruthy();
  expect(sheet.textContent).toContain("170 W");
  expect(sheet.textContent).toContain("200 W");
  expect(sheet.textContent).toContain("Closes in 5 s · you keep riding Z3 Tempo");
  expect(fake.changeTarget).not.toHaveBeenCalled();

  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 170, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();

  expect(fake.changeTarget).toHaveBeenCalledWith(
    withTexts(
      {
        watts: 170,
        toWatts: 200,
        seconds: 3,
        label: "Z4",
      },
      205,
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  // While the target moves there, the stepper and the marked tile show where it goes.
  engineSays(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 180, stepRemainingMs: 2000 }));
  expect(stepperValue()).toBe("200 WTarget · 98% FTP");
  expect(tile(/Threshold/).getAttribute("aria-checked")).toBe("true");
});

test("+ during the 3 s of a zone change starts from the zone's watts, not from the ramp", async () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Threshold/));
  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 170, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  engineSays(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 180, stepRemainingMs: 2000 }));

  fake.changeTarget.mockResolvedValueOnce(done(riding({ stepIndex: 2, targetW: 205 })));
  fireEvent.click(plus());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(withTexts({ watts: 205, label: "Z4" }, 205));

  // Once the ramp is over, the stepper follows the engine's target again.
  engineSays(riding({ stepIndex: 2, stepLabel: "Z4", targetW: 205, stepRemainingMs: null }));
  expect(stepperValue()).toBe("205 WTarget · 100% FTP");
});

test("Cancel, system back and the current tile change nothing", () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Tempo/));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(tile(/Threshold/));
  fireEvent.click(within(zoneSheet()).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(tile(/VO2max/));
  expect(back()).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fake.changeTarget).not.toHaveBeenCalled();
});

test("without a tap the sheet closes after 5 s and nothing changes", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "performance"] });
  try {
    renderRide({ state: riding() });
    fireEvent.click(tile(/Threshold/));
    const bar = within(zoneSheet()).getByTestId("zone-countdown");
    expect(bar.style.transform).toBe("scaleX(1)");
    act(() => vi.advanceTimersByTime(2_000));
    expect(bar.style.transform).toBe("scaleX(0.6)");
    expect(zoneSheet().textContent).toContain("Closes in 3 s · you keep riding Z3 Tempo");
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fake.changeTarget).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("the sheet closes when the ride is paused, and sends nothing", () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Threshold/));
  engineSays(riding({ state: "paused" }));
  expect(screen.queryByRole("dialog", { name: "Change zone?" })).toBeNull();
  engineSays(riding());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fake.changeTarget).not.toHaveBeenCalled();
});

test("a zone change that failed says so in the sheet, which stays; a refused one closes it", async () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Threshold/));
  fake.changeTarget.mockRejectedValueOnce(new Error("engine"));
  fireEvent.click(switchButton());
  expect(within(zoneSheet()).getByTestId("zone-countdown").style.transform).toBe("scaleX(0)");
  await flush();
  expect(within(zoneSheet()).getByTestId("zone-countdown").style.transform).toBe("scaleX(1)");
  expect(within(zoneSheet()).getByRole("alert").textContent).toBe(
    "The zone could not be changed. Try again.",
  );

  fake.changeTarget.mockResolvedValueOnce({ done: false, state: riding({ state: "paused" }) });
  fireEvent.click(switchButton());
  await flush();
  expect(screen.queryByRole("dialog", { name: "Change zone?" })).toBeNull();
});

test("a zone change waits for the ±5 W change on its way, starts from its target, and drops the taps behind it", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(plus());

  fireEvent.click(tile(/Threshold/));
  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 2, stepLabel: "Z4", targetW: 175, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  // Nothing more is sent until the change on its way has answered.
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);

  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  // The tap waiting behind it (180 W) is never sent: the zone change took its place, and
  // its ramp starts from the 175 W the engine took, not from the 170 W drawn before.
  expect(fake.changeTarget.mock.calls).toEqual([
    [withTexts({ watts: 175, label: "Z3" }, 205)],
    [withTexts({ watts: 175, toWatts: 200, seconds: 3, label: "Z4" }, 205)],
  ]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a zone change waiting behind a ±5 W change is dropped by a Pause, even one resumed before its answer", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(tile(/Threshold/));
  // Should the zone change be sent after all, the engine takes it.
  fake.changeTarget.mockResolvedValue(
    done(riding({ stepIndex: 2, stepLabel: "Z4", targetW: 175, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());

  engineSays(riding({ state: "paused" }));
  expect(screen.queryByRole("dialog", { name: "Change zone?" })).toBeNull();
  engineSays(riding());
  await act(async () => first(done(riding({ targetW: 175, stepIndex: 1 }))));
  await flush();
  // Its sheet closed with the pause: the zone change is never sent after it.
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
});

test("a zone change waiting behind a ±5 W change is not sent when that change's answer shows a pause", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(plus());
  fireEvent.click(tile(/Threshold/));
  // Should the zone change be sent after all, the engine takes it.
  fake.changeTarget.mockResolvedValue(
    done(riding({ stepIndex: 2, stepLabel: "Z4", targetW: 175, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());

  // The answer shows the pause before the view does.
  await act(async () => first(done(riding({ state: "paused", targetW: 175, stepIndex: 1 }))));
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
});

test("the answer of a zone change sent before a pause never stands for one confirmed after it", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(tile(/Threshold/));
  fireEvent.click(switchButton());

  engineSays(riding({ state: "paused" }));
  engineSays(riding());
  fireEvent.click(tile(/VO2max/));
  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 2, stepLabel: "Z5", targetW: 170, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);

  await act(async () =>
    first(done(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 170, stepRemainingMs: 3000 }))),
  );
  await flush();
  // The VO2max change is sent once the Threshold one has answered, and its sheet closes then.
  expect(fake.changeTarget).toHaveBeenCalledTimes(2);
  expect(fake.changeTarget).toHaveBeenLastCalledWith(expect.objectContaining({ label: "Z5" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an answer that shows another ride drops the zone change waiting behind it", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(tile(/Threshold/));
  fireEvent.click(switchButton());

  engineSays(riding({ state: "paused" }));
  engineSays(riding());
  fireEvent.click(tile(/VO2max/));
  // Should the VO2max change be sent after all, the engine takes it.
  fake.changeTarget.mockResolvedValue(
    done(riding({ stepIndex: 2, stepLabel: "Z5", targetW: 170, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();

  await act(async () => first(done(riding({ rideId: "20261209-073000", targetW: 220 }))));
  await flush();
  // Never sent to the ride the answer names: it was confirmed on another one.
  expect(fake.changeTarget).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("− and + wait while a zone change is on its way, also once a pause and resume closed its sheet", async () => {
  renderRide({ state: riding() });
  let first: (answer: CommandAnswer) => void = () => {};
  fake.changeTarget.mockReturnValueOnce(new Promise<CommandAnswer>((settle) => (first = settle)));
  fireEvent.click(tile(/Threshold/));
  fireEvent.click(switchButton());
  engineSays(riding({ state: "paused" }));
  engineSays(riding());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(plus().disabled).toBe(true);
  expect(minus().disabled).toBe(true);

  await act(async () =>
    first(done(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 170, stepRemainingMs: 3000 }))),
  );
  await flush();
  expect(plus().disabled).toBe(false);
});

test("a zone change whose target cannot be made ends as failed, and nothing is sent", async () => {
  const hook: { choose?: ReturnType<typeof useTargetStep>["choose"] } = {};
  function Probe() {
    hook.choose = useTargetStep(riding(), 205).choose;
    return null;
  }
  render(
    <EngineProvider>
      <Probe />
    </EngineProvider>,
  );
  let result: Promise<ChooseResult> = Promise.resolve("done");
  act(() => {
    result =
      hook.choose?.(() => {
        throw new Error("no target");
      }) ?? result;
  });
  await expect(result).resolves.toBe("failed");
  expect(fake.changeTarget).not.toHaveBeenCalled();
});

test("a view that first sees a zone change's 3 s (after a hold, or made again) starts from the zone's watts", async () => {
  renderRide({
    state: riding({ stepIndex: 1, stepLabel: "Z4", targetW: 180, stepRemainingMs: 2000 }),
  });
  expect(stepperValue()).toBe("200 WTarget · 98% FTP");
  expect(tile(/Threshold/).getAttribute("aria-checked")).toBe("true");

  fake.changeTarget.mockResolvedValueOnce(done(riding({ stepIndex: 2, targetW: 205 })));
  fireEvent.click(plus());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(withTexts({ watts: 205, label: "Z4" }, 205));
});

test("in Strict Mode the sheet still closes on a change done or refused, and restarts after a failure", async () => {
  renderRide({ state: riding(), strict: true });

  fireEvent.click(tile(/Threshold/));
  fake.changeTarget.mockRejectedValueOnce(new Error("engine"));
  fireEvent.click(switchButton());
  await flush();
  expect(within(zoneSheet()).getByRole("alert")).toBeTruthy();
  expect((switchButton() as HTMLButtonElement).disabled).toBe(false);

  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 1, stepLabel: "Z4", targetW: 170, stepRemainingMs: 3000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the warm-up tile asks first and starts the start's warm-up; the cool-down ramps down", async () => {
  renderRide({ state: riding() });
  fireEvent.click(tile(/Warm-up/));
  expect(zoneSheet().textContent).toContain("92→154 W");
  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 1, stepLabel: "warm-up", targetW: 92, stepRemainingMs: 600_000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(
    withTexts(
      {
        watts: 92,
        toWatts: 154,
        seconds: 600,
        label: "warm-up",
      },
      205,
    ),
  );

  engineSays(
    riding({ stepIndex: 1, stepLabel: "warm-up", targetW: 100, stepRemainingMs: 590_000 }),
  );
  expect(tile(/Warm-up/).getAttribute("aria-checked")).toBe("true");

  fireEvent.click(tile(/Cool-down/));
  fake.changeTarget.mockResolvedValueOnce(
    done(riding({ stepIndex: 2, stepLabel: "cool-down", targetW: 100, stepRemainingMs: 600_000 })),
  );
  fireEvent.click(switchButton());
  await flush();
  expect(fake.changeTarget).toHaveBeenLastCalledWith(
    withTexts(
      {
        watts: 100,
        toWatts: 82,
        seconds: 600,
        label: "cool-down",
      },
      205,
    ),
  );
});

test("when the warm-up ends the view says so, and the power stays", () => {
  const rideIn = () => within(screen.getByRole("region", { name: "Ride in" }));
  renderRide({ state: riding({ stepLabel: "warm-up", targetW: 150, stepRemainingMs: 20_000 }) });
  expect(rideIn().getByRole("status").textContent).toBe("");

  engineSays(riding({ stepLabel: "warm-up", targetW: 154, stepRemainingMs: null }));
  expect(rideIn().getByRole("status").textContent).toBe("Warm-up done · holding 154 W");
  // The ride is now in the zone of the power held.
  expect(tile(/Endurance/).getAttribute("aria-checked")).toBe("true");

  engineSays(riding({ stepIndex: 1, stepLabel: "Z2", targetW: 159, stepRemainingMs: null }));
  expect(rideIn().getByRole("status").textContent).toBe("");
});

// "This ride so far".

const soFar = (stretches: Parameters<typeof recordedRide>[0]) => ({
  ride: recordedRide(stretches, { id: riding().rideId as string, ftp: 205 }),
});

test("“This ride so far” lists the segments that ended, newest first; it is read again when the segment changes", async () => {
  fake.readRideSoFar.mockResolvedValue(
    soFar([
      {
        seconds: 600,
        watts: 120,
        target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
      },
      { seconds: 750, watts: 141, target: { watts: 140, label: "Z2" } },
      { seconds: 192, watts: 172, target: { watts: 170, label: "Z3" } },
    ]),
  );
  renderRide({ state: riding({ stepIndex: 2 }) });
  await flush();

  const list = screen.getByRole("region", { name: "This ride so far" });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Z2Endurance12:30avg 141 W", "Warm-up10:0092→154 W"]);
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);

  // A ±5 W step inside the zone is the same segment: nothing is read.
  engineSays(riding({ stepIndex: 3, targetW: 175 }));
  await flush();
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);

  // Another zone: the Z3 segment has ended, and is listed first.
  fake.readRideSoFar.mockResolvedValue(
    soFar([
      {
        seconds: 600,
        watts: 120,
        target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
      },
      { seconds: 750, watts: 141, target: { watts: 140, label: "Z2" } },
      { seconds: 192, watts: 172, target: { watts: 170, label: "Z3" } },
    ]),
  );
  engineSays(riding({ stepIndex: 4, stepLabel: "Z4", targetW: 175, stepRemainingMs: 3_000 }));
  await flush();
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
  expect(
    within(screen.getByRole("region", { name: "This ride so far" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Z3Tempo3:12avg 172 W", "Z2Endurance12:30avg 141 W", "Warm-up10:0092→154 W"]);
});

test("“This ride so far” is not shown before a segment has ended, nor for another ride's recording", async () => {
  fake.readRideSoFar.mockResolvedValueOnce({
    ride: recordedRide([{ seconds: 60, watts: 170, target: { watts: 170, label: "Z3" } }], {
      id: "20261209-060000",
      ftp: 205,
    }),
  });
  renderRide({ state: riding() });
  await flush();
  expect(screen.queryByRole("region", { name: "This ride so far" })).toBeNull();
});

// "Shown while riding" (board 4 of "Ride v1"): the sliders icon and its sheet.

const slidersButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Shown while riding" });
const metricSwitch = (name: string) =>
  within(screen.getByRole("dialog", { name: "Shown while riding" })).getByRole<HTMLButtonElement>(
    "switch",
    { name },
  );
/** A value of the Ride view, found by its label there and not by the sheet's switch. */
const shown = (label: string) =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
const counter = () =>
  within(screen.getByRole("dialog", { name: "Shown while riding" })).getByRole("status")
    .textContent;
const savedMetrics = (store: ReturnType<typeof memoryFileStore>) =>
  (JSON.parse(store.files.get("ride.json") ?? "{}") as { metrics?: string[] }).metrics;

test("the Ride view shows the power, In zone and the values chosen: by default heart rate, cadence and elapsed time", () => {
  renderRide({ state: riding() });

  expect(metric("Power")).toBe("168W");
  expect(metric("In zone")).toBe("1:05");
  expect(metric("Heart rate")).toBe("139bpm");
  expect(metric("Cadence")).toBe("89rpm");
  expect(metric("Elapsed time")).toBe("1:05");
  expect(screen.queryByText("Energy")).toBeNull();
  expect(screen.queryByText("Average power in zone")).toBeNull();
});

test("the sliders icon opens the sheet: the chosen ones are on, with a counter and only a close button", () => {
  renderRide({ state: riding() });

  fireEvent.click(slidersButton());

  const sheet = screen.getByRole("dialog", { name: "Shown while riding" });
  expect(within(sheet).getByText("Power and In zone are always shown")).toBeTruthy();
  expect(within(sheet).getByRole("status").textContent).toBe("3 of 4 chosen");
  expect(
    within(sheet)
      .getAllByRole("switch")
      .map((s) => [s.textContent, s.ariaChecked]),
  ).toEqual([
    ["Heart rate", "true"],
    ["Cadence", "true"],
    ["Elapsed time", "true"],
    ["Average power in zone", "false"],
    ["Energy", "false"],
  ]);
  expect(
    within(sheet)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent),
  ).toEqual(expect.not.arrayContaining(["Cancel", "Save"]));
  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("turning a value off removes it from the Ride view at once and writes it to the phone", async () => {
  const store = renderRide({ state: riding() });
  fireEvent.click(slidersButton());

  fireEvent.click(metricSwitch("Cadence"));

  expect(metricSwitch("Cadence").ariaChecked).toBe("false");
  expect(counter()).toBe("2 of 4 chosen");
  expect(screen.queryByText("Cadence", { selector: "dt" })).toBeNull();
  expect(shown("Heart rate")).toBe("139bpm");
  await flush();
  expect(savedMetrics(store)).toEqual(["heartRate", "elapsed"]);
});

test("with four on, a fifth switch cannot be turned on until one is turned off", async () => {
  const store = renderRide({
    state: riding(),
    settings: {
      ...defaultRideSettings,
      metrics: ["heartRate", "cadence", "elapsed", "avgPowerInZone"],
    },
  });
  fireEvent.click(slidersButton());

  expect(counter()).toBe("4 of 4 chosen · turn one off to choose another");
  expect(metricSwitch("Energy").disabled).toBe(true);
  fireEvent.click(metricSwitch("Energy"));
  expect(metricSwitch("Energy").ariaChecked).toBe("false");
  // A value that is on can always be turned off.
  expect(metricSwitch("Heart rate").disabled).toBe(false);

  fireEvent.click(metricSwitch("Heart rate"));
  expect(metricSwitch("Energy").disabled).toBe(false);
  fireEvent.click(metricSwitch("Energy"));
  expect(counter()).toContain("4 of 4 chosen");
  expect(shown("Energy")).toBe("—");
  await flush();
  expect(savedMetrics(store)).toEqual(["cadence", "elapsed", "avgPowerInZone", "energy"]);
});

test("two switches in a row, before the screen draws again, both count", async () => {
  const store = renderRide({ state: riding() });
  fireEvent.click(slidersButton());

  act(() => {
    metricSwitch("Energy").click();
    metricSwitch("Cadence").click();
  });

  await flush();
  expect(savedMetrics(store)).toEqual(["heartRate", "elapsed", "energy"]);
});

test("none chosen leaves the power and In zone; Energy and the average count from what the view saw", () => {
  renderRide({
    state: riding({ workoutMs: 10_000, powerW: 200 }),
    settings: { ...defaultRideSettings, metrics: ["avgPowerInZone", "energy"] },
  });
  expect(screen.queryByText("Heart rate")).toBeNull();
  // Nothing has been counted yet: a dash, never 0.
  expect(metric("Energy")).toBe("—");
  expect(metric("Average power in zone")).toBe("—");

  engineSays(riding({ workoutMs: 11_000, powerW: 200 }));
  engineSays(riding({ workoutMs: 12_000, powerW: 300 }));

  expect(metric("Average power in zone")).toBe("250W");
});

test("a sheet open when the ride goes on hold closes, and the hold's Resume is in reach", () => {
  renderRide({ state: riding() });
  fireEvent.click(slidersButton());

  engineSays(riding({ state: "hold", holdReason: "interrupted" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
});

test("a sheet open when the ride is paused closes: the Paused sheet is the one on the screen", () => {
  renderRide({ state: riding() });
  fireEvent.click(slidersButton());

  engineSays(riding({ state: "paused" }));

  expect(screen.queryByRole("dialog", { name: "Shown while riding" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Paused" })).toBeTruthy();
  engineSays(riding());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a state older than the last one does not break the Ride view", () => {
  renderRide({
    state: riding({ workoutMs: 10_000 }),
    settings: { ...defaultRideSettings, metrics: ["energy"] },
  });
  engineSays(riding({ workoutMs: 12_000 }));

  engineSays(riding({ workoutMs: 11_500 }));

  expect(shown("Energy")).toBe("0kJ");
});

test("a delayed state from an earlier zone does not undo the zone average or In zone", () => {
  renderRide({
    state: riding({ workoutMs: 9_000, targetW: 100, stepIndex: 0, stepElapsedMs: 9_000 }),
    settings: { ...defaultRideSettings, metrics: ["avgPowerInZone"] },
  });
  // The target is in Z3 from 10 s (step 1); a ±5 W step at 11 s (step 2) stays in the zone.
  const z3 = (workoutMs: number, stepIndex: number, stepElapsedMs: number, powerW: number) =>
    riding({ workoutMs, targetW: 170, stepIndex, stepElapsedMs, powerW });
  engineSays(z3(10_000, 1, 0, 100));
  engineSays(z3(11_000, 2, 0, 100));

  // A snapshot read before the change arrives late, then 300 W at 12 s.
  engineSays(
    riding({ workoutMs: 9_000, targetW: 100, stepIndex: 0, stepElapsedMs: 9_000, powerW: 90 }),
  );
  engineSays(z3(12_000, 2, 1_000, 300));

  expect(shown("Average power in zone")).toBe("200W");
  // Still counted from 10 s, not from the step at 11 s.
  expect(shown("In zone")).toBe("0:02");
});

test("the sliders icon is disabled when the ride is not running, and the focus goes to Resume", () => {
  renderRide({ state: riding() });
  slidersButton().focus();

  engineSays(riding({ state: "hold", holdReason: "interrupted" }));

  expect(slidersButton().disabled).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Resume" }));
  engineSays(riding());
  expect(slidersButton().disabled).toBe(false);
});

/** A planned workout of one 10 min block, saved on the day of December given. */
const plannedOn = (day: number, id: string): Workout => ({
  id,
  name: `Workout ${day}`,
  created: new Date(Date.UTC(2026, 11, day, 8)).toISOString(),
  blocks: [{ type: "steady", power: 0.6, seconds: 600 }],
  tags: [],
});

/** The engine's completed rides, listed when [listed] resolves. */
function heldRides(rides: ReturnType<typeof recordedRide>[]) {
  let release: () => void = () => {};
  const listed = new Promise<void>((done) => (release = done));
  const source = {
    ...noRides,
    listRides: vi.fn(() => listed.then(() => ({ rides: rides.map(entryOf) }))),
    readRide: vi.fn(({ id }: { id: string }) =>
      Promise.resolve({ ride: rides.find((ride) => ride.id === id) ?? null }),
    ),
  } satisfies CompletedSource;
  return { source, release };
}

test("the hidden Planned workout tab does not read the completed rides", async () => {
  const { source, release } = heldRides([]);
  release();
  renderRide({ workouts: [plannedOn(1, "11111111-1111-4111-8111-111111111111")], rides: source });
  await flush();
  expect(source.listRides).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  await flush();
  expect(source.listRides).toHaveBeenCalledTimes(1);
});

test("a recent workout's row taken away by the rides read leaves the focus on the title", async () => {
  const ids = [1, 2, 3, 4].map(
    (n) =>
      `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`,
  );
  const [oldest] = ids as [string, string, string, string];
  // Saved on 1, 2, 3 and 4 Dec: the three recent ones are 4, 3 and 2 Dec, until the rides
  // say that the oldest was ridden on 8 Dec.
  const workouts = ids.map((id, index) => plannedOn(index + 1, id));
  const ridden = recordedRide([{ seconds: 60, watts: 150 }], {
    mode: "plan",
    startedWallMs: Date.UTC(2026, 11, 8, 8),
    info: JSON.stringify({ version: 1, name: "Workout 1", workoutId: oldest }),
  });
  const { source, release } = heldRides([ridden]);
  renderRide({ settings: { ...defaultRideSettings, mode: "plan" }, workouts, rides: source });

  const recent = () =>
    within(screen.getByRole("list", { name: "Recent planned workouts" })).getAllByRole("button");
  expect(recent().map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^Workout 4/),
    expect.stringMatching(/^Workout 3/),
    expect.stringMatching(/^Workout 2/),
  ]);
  // The third row, Workout 2, has the focus.
  const row = recent()[2] as HTMLButtonElement;
  row.focus();
  expect(document.activeElement).toBe(row);

  release();
  await flush();
  await flush();
  expect(recent().map((item) => item.textContent)).toEqual([
    expect.stringMatching(/^Workout 1.*Done 8 Dec/),
    expect.stringMatching(/^Workout 4.*Never done/),
    expect.stringMatching(/^Workout 3.*Never done/),
  ]);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Choose a workout" }));
});
