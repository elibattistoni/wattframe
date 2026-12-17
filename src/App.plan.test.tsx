import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import type { EngineState } from "./platform/engine";
import { leaveApp } from "./platform/systemBack";
import { memoryFileStore } from "./storage/fileStore";
import { defaultRideSettings, type RideSettings } from "./storage/rideFile";
import type { Workout } from "./storage/workoutFiles";
import { simulatedDevices } from "./test/devices";

// The Ride ready view in plan mode and the Planned list in Pick mode, in the whole shell.
// The engine is faked: the app's follower and what it is told.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  startRide: null as unknown as import("vitest").Mock,
}));

vi.mock("./platform/engine", () => ({
  engine: {
    listRides: () => Promise.resolve({ rides: [] }),
    startRide: (fake.startRide = vi.fn()),
    listInterrupted: () => Promise.resolve({ rides: [] }),
    addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
  },
  // The start as the views make it: a waiting start is settled in `engine.test.ts`.
  startAndSettle: (request: unknown) => fake.startRide(request),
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
  fake.startRide.mockReset();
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

const workout = (id: string, name: string, created: string, power = 0.9): Workout => ({
  id,
  name,
  created,
  blocks: [{ type: "steady", power, seconds: 1800 }],
  tags: [],
});

// Saved in this order; the newest is the last one.
const WORKOUTS = [
  workout("w1", "Endurance 90", "2026-12-01T08:00:00.000Z", 0.65),
  workout("w2", "Sweet Spot 3×12", "2026-12-02T08:00:00.000Z"),
  workout("w3", "Over-unders 4×8", "2026-12-03T08:00:00.000Z"),
  workout("w4", "5×3′ VO2max", "2026-12-04T08:00:00.000Z", 1.1),
];

function renderApp({
  workouts = WORKOUTS,
  settings = { ...defaultRideSettings, mode: "plan" } as RideSettings,
  ftp = 205 as number | null,
} = {}) {
  // The shell listens to system back itself: a second listener would take each back twice.
  const { unmount } = render(
    <App
      store={memoryFileStore()}
      initialProfile={{ ftp, name: null }}
      initialWorkouts={workouts}
      initialRideSettings={settings}
    />,
  );
  act(() => fake.onState?.(noRide));
  return unmount;
}

const bottomBar = () => screen.getByRole("navigation", { name: "Main" });
const goTo = (name: string) => fireEvent.click(within(bottomBar()).getByRole("button", { name }));
const startWorkout = () =>
  screen.getByRole("button", { name: "Start workout" }) as HTMLButtonElement;
const pressBack = () => fireEvent.keyDown(window, { key: "Escape" });
/** "‹ Ride" in the top bar, in Pick mode. */
const backToRide = () => within(screen.getByRole("banner")).getByRole("button", { name: "Ride" });
const chosenName = () =>
  within(screen.getByRole("region", { name: "Selected workout" })).getByRole("heading").textContent;

test("with no workout chosen, Start is disabled and the three most recent are offered", () => {
  const stop = renderApp();
  goTo("Ride");

  expect(screen.getByRole("heading", { name: "Choose a workout" })).toBeTruthy();
  const recent = screen.getByRole("list", { name: "Recent planned workouts" });
  expect(
    within(recent)
      .getAllByRole("button")
      .map((row) => row.textContent),
  ).toEqual([
    expect.stringContaining("5×3′ VO2max"),
    expect.stringContaining("Over-unders 4×8"),
    expect.stringContaining("Sweet Spot 3×12"),
  ]);
  expect(startWorkout().disabled).toBe(true);
  expect(screen.getByText("Choose a workout to start.")).toBeTruthy();

  // A tap on one chooses it.
  fireEvent.click(within(recent).getByRole("button", { name: /Over-unders/ }));
  expect(chosenName()).toBe("Over-unders 4×8");
  expect(startWorkout().disabled).toBe(false);
  stop();
});

test("Start workout on a planned workout opens the Ride ready view with it and its graph", () => {
  const stop = renderApp({ settings: { ...defaultRideSettings, mode: "free" } });
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start workout" }));

  expect(screen.getByRole("tab", { name: "Planned workout" }).getAttribute("aria-selected")).toBe(
    "true",
  );
  expect(chosenName()).toBe("Sweet Spot 3×12");
  expect(screen.getByRole("region", { name: "Selected workout" }).textContent).toContain(
    "30 min · FTP 205 W",
  );
  expect(screen.getByRole("img", { name: /Workout profile/ })).toBeTruthy();
  // The Ride tab is the active one.
  expect(
    within(bottomBar()).getByRole("button", { name: "Ride" }).getAttribute("aria-current"),
  ).toBe("page");
  stop();
});

test("Start workout starts the chosen workout in plan mode, at its FTP", async () => {
  fake.startRide.mockResolvedValue({ result: "started", state: noRide });
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(startWorkout());
  await waitFor(() => expect(fake.startRide).toHaveBeenCalledTimes(1));

  expect(fake.startRide).toHaveBeenCalledWith({
    mode: "plan",
    steps: [{ start: 0, duration: 1800, watts: 185, block: 0 }],
    ftp: 205,
    info: JSON.stringify({
      version: 1,
      name: "Sweet Spot 3×12",
      workoutId: "w2",
      workout: { blocks: [{ type: "steady", power: 0.9, seconds: 1800 }] },
    }),
    blockAlerts: true,
    texts: {
      title: "Sweet Spot 3×12",
      steps: [
        {
          line: "Block 1 of 1 · Tempo · 185 W",
          alertTitle: "Tempo in 5 s",
          alertText: "Next block: 30:00 at 185 W",
        },
      ],
    },
  });
  stop();
});

test("a refused start says why, until another workout is chosen", async () => {
  fake.startRide.mockResolvedValue({ result: "not_in_front", state: noRide });
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(startWorkout());

  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "The ride did not start because WattFrame left the screen. Start it again.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Pick another" }));
  fireEvent.click(screen.getByRole("button", { name: /Endurance 90/ }));
  expect(screen.queryByRole("alert")).toBeNull();
  stop();
});

test("a tap while a start is on its way does nothing, and its refusal is not told under another workout", async () => {
  let answer: (value: unknown) => void = () => undefined;
  fake.startRide.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(startWorkout());
  await waitFor(() => expect(startWorkout().getAttribute("aria-disabled")).toBe("true"));

  // Another workout, chosen while the first start is on its way, and a tap on Start.
  fireEvent.click(screen.getByRole("button", { name: "Pick another" }));
  fireEvent.click(screen.getByRole("button", { name: /Endurance 90/ }));
  fireEvent.click(startWorkout());
  await act(() => answer({ result: "not_in_front", state: noRide }));

  expect(fake.startRide).toHaveBeenCalledTimes(1);
  expect(chosenName()).toBe("Endurance 90");
  expect(screen.queryByRole("alert")).toBeNull();
  stop();
});

test("Pick another opens the list in Pick mode; a tap on a workout comes back with it", () => {
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(screen.getByRole("button", { name: "Pick another" }));

  expect(screen.getByRole("heading", { level: 1, name: "Choose a workout" })).toBeTruthy();
  expect(screen.queryByRole("tablist", { name: "Workouts" })).toBeNull();
  expect(backToRide()).toBeTruthy();
  expect(
    within(bottomBar()).getByRole("button", { name: "Ride" }).getAttribute("aria-current"),
  ).toBe("page");
  // All four, not only the recent ones.
  expect(
    within(screen.getByRole("list", { name: "Planned workouts" })).getAllByRole("button"),
  ).toHaveLength(4);

  fireEvent.click(screen.getByRole("button", { name: /Endurance 90/ }));
  expect(chosenName()).toBe("Endurance 90");
  stop();
});

test("Ride, system back and the Ride tab come back from Pick mode with nothing changed", () => {
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));

  for (const leave of [() => fireEvent.click(backToRide()), pressBack, () => goTo("Ride")]) {
    fireEvent.click(screen.getByRole("button", { name: "Pick another" }));
    expect(screen.getByRole("heading", { level: 1, name: "Choose a workout" })).toBeTruthy();
    leave();
    expect(chosenName()).toBe("Sweet Spot 3×12");
  }
  expect(leaveApp).not.toHaveBeenCalled();
  stop();
});

test("All planned workouts opens Pick mode too, with its own category chip", () => {
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: "All planned workouts" }));
  fireEvent.click(screen.getByRole("button", { name: "Endurance" }));
  expect(
    within(screen.getByRole("list", { name: "Planned workouts" })).getAllByRole("button"),
  ).toHaveLength(1);

  // The Planned list in Workouts keeps its own: All.
  pressBack();
  goTo("Workouts");
  expect(
    within(screen.getByRole("list", { name: "Planned workouts" })).getAllByRole("button"),
  ).toHaveLength(4);
  stop();
});

test("a chosen workout that is deleted counts as none chosen", async () => {
  const stop = renderApp();
  goTo("Workouts");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start workout" }));
  expect(chosenName()).toBe("Sweet Spot 3×12");

  // Deleted from its own view.
  goTo("Workouts");
  fireEvent.click(screen.getByRole("button", { name: /Sweet Spot/ }));
  fireEvent.click(screen.getByRole("button", { name: "More actions for this workout" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Delete/ }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  await screen.findByRole("list", { name: "Planned workouts" });
  goTo("Ride");

  expect(screen.getByRole("heading", { name: "Choose a workout" })).toBeTruthy();
  expect(startWorkout().disabled).toBe(true);
  stop();
});

test("with no planned workouts, Choose a workout leads to the Builder", () => {
  const stop = renderApp({ workouts: [] });
  goTo("Ride");
  expect(screen.queryByRole("list", { name: "Recent planned workouts" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open the Builder" }));
  expect(
    within(bottomBar()).getByRole("button", { name: "Builder" }).getAttribute("aria-current"),
  ).toBe("page");
  stop();
});

test("a recent workout chosen with the keyboard moves the focus to its name", () => {
  const stop = renderApp();
  goTo("Ride");
  const row = screen.getByRole("button", { name: /Sweet Spot/ });
  row.focus();
  fireEvent.click(row);

  expect(document.activeElement).toBe(
    within(screen.getByRole("region", { name: "Selected workout" })).getByRole("heading"),
  );
  stop();
});

test("a workout with its own FTP is shown at it, not at the Profile's", () => {
  const own: Workout = { ...workout("w9", "At 250", "2026-12-05T08:00:00.000Z"), ftp: 250 };
  const stop = renderApp({ workouts: [...WORKOUTS, own] });
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: /At 250/ }));

  expect(screen.getByRole("region", { name: "Selected workout" }).textContent).toContain(
    "30 min · FTP 250 W",
  );
  stop();
});

test("a look at the list in Pick mode keeps the Free ride start that was chosen", () => {
  const stop = renderApp();
  goTo("Ride");
  fireEvent.click(screen.getByRole("tab", { name: "Free ride" }));
  fireEvent.click(screen.getByRole("radio", { name: /Tempo/ }));
  fireEvent.click(screen.getByRole("tab", { name: "Planned workout" }));
  fireEvent.click(screen.getByRole("button", { name: "All planned workouts" }));
  pressBack();
  fireEvent.click(screen.getByRole("tab", { name: "Free ride" }));

  expect((screen.getByRole("radio", { name: /Tempo/ }) as HTMLInputElement).checked).toBe(true);
  stop();
});

test("without an FTP, planned workouts that exist lead to Set your FTP, not the Builder", () => {
  const stop = renderApp({ ftp: null });
  goTo("Ride");

  expect(screen.queryByRole("button", { name: "Open the Builder" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Set your FTP" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(startWorkout().disabled).toBe(true);
  stop();
});

test("after the FTP is saved there, the focus goes to Choose a workout", async () => {
  const stop = renderApp({ ftp: null });
  goTo("Ride");
  fireEvent.click(screen.getByRole("button", { name: "Set your FTP" }));
  fireEvent.change(screen.getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "205" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save 205 W" }));

  // The save is written first; then the sheet closes and the list takes the button's place.
  await screen.findByRole("list", { name: "Recent planned workouts" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Choose a workout" }));
  stop();
});
