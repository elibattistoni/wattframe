import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import type { EngineState, StartAnswer } from "../../platform/engine";
import { memoryFileStore } from "../../storage/fileStore";
import type { RideSettings } from "../../storage/rideFile";
import { RideView } from "./RideView";

// The engine, faked: the view's follower, its reads, and the commands.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  reads: 0,
  startRide: vi.fn(),
  discard: vi.fn(),
  resume: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: { startRide: fake.startRide, discard: fake.discard, resume: fake.resume },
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
  rows: 0,
  missedSeconds: 0,
  writeErrors: 0,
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
  targetW: 170,
  appliedW: 170,
  powerW: 168,
  ...changes,
});

/** The engine sends a state, as an update or the answer of a read. */
function engineSays(state: EngineState) {
  act(() => fake.onState?.(state));
}

function renderRide({
  ftp = 205 as number | null,
  settings = { mode: "free" } as RideSettings,
  state = noRide as EngineState | null,
} = {}) {
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp, name: null }}>
      <RideSettingsProvider store={store} initial={settings}>
        <EngineProvider>
          <RideView />
        </EngineProvider>
      </RideSettingsProvider>
    </ProfileProvider>,
  );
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
    target: { watts: 200, label: "Z4" },
    ftp: 205,
    info: JSON.stringify({ version: 1, name: "Free ride" }),
  });
  // The view reads the state at once instead of waiting for an update.
  expect(fake.reads).toBe(1);
  // It shows the ride when the engine says there is one.
  engineSays(riding());
  expect(screen.getByRole("heading", { name: "Free ride" })).toBe(document.activeElement);
  expect(screen.getByText("168")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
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
  expect(screen.getByRole("button", { name: "Discard ride" })).toBeTruthy();
});

test("a ride running when the view opens is shown at once", () => {
  renderRide({ state: riding() });

  expect(screen.getByText("Riding")).toBeTruthy();
  expect(screen.getByText("168")).toBeTruthy();
  expect(screen.getByText("170 W")).toBeTruthy();
  expect(screen.getByText("1:05")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

test("the answer of a start that arrives after the view is gone changes nothing", async () => {
  renderRide();
  let resolve: (answer: StartAnswer) => void = () => {};
  fake.startRide.mockReturnValueOnce(new Promise<StartAnswer>((done) => (resolve = done)));
  fireEvent.click(startButton());
  // The ride starts; an update shows it before the start's answer arrives.
  engineSays(riding());
  await act(async () => resolve({ result: "started", state: riding() }));

  expect(screen.getByRole("button", { name: "Discard ride" })).toBeTruthy();
});

test("paused and on hold read differently; both offer Resume", async () => {
  renderRide({ state: riding({ state: "paused" }) });
  expect(screen.getByText("Paused")).toBeTruthy();

  engineSays(riding({ state: "hold", holdReason: "interrupted", powerW: null }));
  expect(screen.getByText("On hold · WattFrame was interrupted")).toBeTruthy();
  expect(screen.getByText("—")).toBeTruthy();

  fake.resume.mockResolvedValueOnce({ done: true, state: riding() });
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();
  expect(fake.resume).toHaveBeenCalledTimes(1);
  expect(fake.reads).toBe(1);
});

test("Discard ends the ride and the Ride ready view comes back", async () => {
  renderRide({ state: riding() });
  fake.discard.mockResolvedValueOnce({ done: true, state: noRide });
  fireEvent.click(screen.getByRole("button", { name: "Discard ride" }));
  await flush();

  expect(fake.discard).toHaveBeenCalledTimes(1);
  expect(fake.reads).toBe(1);
  engineSays({ ...noRide, lastEnded: null });
  expect(startButton()).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Free ride" })).toBe(document.activeElement);
});

test("a discard that failed says so and the ride stays", async () => {
  renderRide({ state: riding() });
  fake.discard.mockRejectedValueOnce(new Error("engine"));
  fireEvent.click(screen.getByRole("button", { name: "Discard ride" }));
  await flush();

  expect(screen.getByRole("alert").textContent).toBe("The ride could not be discarded. Try again.");
  expect(screen.getByText("168")).toBeTruthy();
});

test("the tab chosen last is kept on the phone, and the view opens on it", async () => {
  const store = renderRide();
  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  await flush();

  expect(screen.getByRole("heading", { name: "Planned workout" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start free ride" })).toBeNull();
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toEqual({ version: 1, mode: "plan" });
});

test("the view opens on Planned workout when that was the last tab", () => {
  renderRide({ settings: { mode: "plan" } });

  expect(screen.getByRole("tab", { name: "Planned workout" }).getAttribute("aria-selected")).toBe(
    "true",
  );
});

test("Start waits while the trainer is not connected", () => {
  renderRide({ state: { ...noRide, trainer: "reconnecting" } });

  expect((startButton() as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Waiting for the trainer to connect.")).toBeTruthy();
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
        {away ? null : <RideView />}
      </>
    );
  }
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: 205, name: null }}>
      <RideSettingsProvider store={store} initial={{ mode: "free" }}>
        <EngineProvider>
          <Away />
        </EngineProvider>
      </RideSettingsProvider>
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
  expect(fake.reads).toBe(2);
  expect(startButton().getAttribute("aria-disabled")).toBeNull();
});
