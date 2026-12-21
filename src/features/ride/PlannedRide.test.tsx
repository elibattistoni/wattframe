import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CompletedRidesProvider } from "../../app/CompletedRidesContext";
import { EngineProvider } from "../../app/EngineContext";
import { ProfileProvider } from "../../app/ProfileContext";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import { WorkoutsProvider } from "../../app/WorkoutsContext";
import { expand, type Block } from "../../domain/workout";
import type { EngineState, RecordedRide } from "../../platform/engine";
import { memoryFileStore } from "../../storage/fileStore";
import { noRides } from "../../test/noRides";
import { defaultRideSettings, type RideSettings } from "../../storage/rideFile";
import { planRideInfo } from "./planStart";
import { RideView } from "./RideView";
import { simulatedDevices } from "../../test/devices";

// The Ride view in plan mode, with the engine faked: its follower and its reads.
const fake = vi.hoisted(() => ({
  onState: null as ((state: EngineState) => void) | null,
  readRideSoFar: vi.fn(),
}));

vi.mock("../../platform/engine", () => ({
  engine: { readRideSoFar: fake.readRideSoFar },
  engineFollower: (onState: (state: EngineState) => void) => {
    fake.onState = onState;
    return { stop: () => (fake.onState = null), read: () => undefined };
  },
}));

const FTP = 205;
const BLOCKS: Block[] = [
  { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
  {
    type: "intervals",
    steps: [
      { power: 0.92, seconds: 720 },
      { power: 0.5, seconds: 240 },
    ],
    repeats: 3,
  },
  { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
];
const STEPS = expand(BLOCKS, FTP);
const RIDE_ID = "20261209-070000";

/** What the engine has recorded of the ride so far: all its steps, and a few rows. */
function recording(): RecordedRide {
  const rows: RecordedRide["rows"] = {
    wallMs: [0, 1000, 2000],
    state: ["running", "running", "running"],
    holdReason: [null, null, null],
    workoutMs: [0, 1000, 2000],
    stepIndex: [0, 0, 0],
    targetW: [92, 92, 92],
    appliedW: [92, 92, 92],
    powerW: [90, 91, 93],
    cadenceRpm: [88, 88, 88],
    heartRateBpm: [120, 120, 120],
  };
  return {
    id: RIDE_ID,
    mode: "plan",
    startedWallMs: 0,
    source: "simulated",
    ftp: FTP,
    info: planRideInfo({ name: "Sweet Spot 3×12", blocks: BLOCKS }),
    end: null,
    steps: STEPS.map((step, index) => ({
      index,
      startMs: step.start * 1000,
      durationMs: step.duration * 1000,
      startW: step.watts,
      endW: step.toWatts ?? step.watts,
      label: String(step.block),
    })),
    rows,
    events: [],
    droppedLines: 0,
    unreadableFiles: [],
  };
}

/** The ride in its second round of work, 4:19 into it, as on the board. */
const riding = (changes: Partial<EngineState> = {}): EngineState => ({
  rideId: RIDE_ID,
  state: "running",
  holdReason: null,
  mode: "plan",
  sessionMs: 1_819_000,
  workoutMs: 1_819_000,
  totalMs: 3_960_000,
  stepIndex: 3,
  stepCount: 8,
  stepLabel: "1",
  stepElapsedMs: 259_000,
  stepRemainingMs: 461_000,
  targetW: 189,
  appliedW: 189,
  powerW: 187,
  cadenceRpm: 91,
  heartRateBpm: 148,
  trainer: "ready",
  heartRate: "ready",
  cadenceSensor: null,
  cadenceSource: null,
  rows: 1819,
  missedSeconds: 0,
  writeErrors: 0,
  starting: false,
  resuming: false,
  refusedAgain: false,
  devices: simulatedDevices,
  lastEnded: null,
  ...changes,
});

beforeEach(() => fake.readRideSoFar.mockResolvedValue({ ride: recording() }));
afterEach(() => {
  fake.onState = null;
  fake.readRideSoFar.mockReset();
});

async function renderRide(state: EngineState, settings: Partial<RideSettings> = {}) {
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: FTP, name: null }}>
      <WorkoutsProvider store={store} initial={[]}>
        <RideSettingsProvider
          store={store}
          initial={{ ...defaultRideSettings, mode: "plan", ...settings }}
        >
          <CompletedRidesProvider store={store} source={noRides}>
            <EngineProvider>
              <RideView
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
  act(() => fake.onState?.(state));
  // The recording's read answers.
  await act(() => Promise.resolve());
  return store;
}

const blocks = () => screen.getByRole("list", { name: "Workout blocks" });

test("the workout, where the ride is in it, and the block list", async () => {
  await renderRide(riding());

  expect(screen.getByRole("heading", { name: "Sweet Spot 3×12" })).toBeTruthy();
  expect(screen.getByText("Block 2 of 3 · round 2 of 3")).toBeTruthy();

  const rows = within(blocks()).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "10:00Warm-upDone",
    "12:00189 W · 1/3Done",
    "4:00103 WDone",
    "NOW12:00 · Z4189 W · 2/3",
    "4:00103 W",
    "12:00189 W · 3/3",
    "4:00103 W",
    "8:00Cool-down",
  ]);
  expect(rows.slice(0, 3).every((row) => within(row).queryByText("Done"))).toBe(true);
  expect(within(rows[4] as HTMLElement).queryByText("Done")).toBeNull();
  expect(rows[3]?.getAttribute("aria-current")).toBe("step");
});

test("power with the target and its zone, the block's time left, and the metrics", async () => {
  await renderRide(riding());

  const values = (label: string) =>
    screen.getByText(label, { selector: "dt" }).parentElement?.textContent;
  expect(values("Power")).toBe("Power187WTarget 189 WZ4");
  expect(values("Block ends in")).toBe("Block ends in7:41");
  expect(values("Heart rate")).toBe("Heart rate148bpm");
  expect(values("Cadence")).toBe("Cadence91rpm");
  expect(values("Elapsed")).toBe("Elapsed30:19");
  expect(values("Workout left")).toBe("Workout left35:41");
});

test("planned ride cadence rounds to whole rpm and shows a dash when missing", async () => {
  await renderRide(riding({ cadenceRpm: 85.5 }));

  const cadence = () => screen.getByText("Cadence", { selector: "dt" }).nextElementSibling;
  expect(cadence()?.textContent).toBe("86rpm");

  act(() => fake.onState?.(riding({ cadenceRpm: null })));
  expect(cadence()?.textContent).toBe("—");
});

// "Shown while riding" in plan mode: the sliders icon, and a planned ride's own choice.
const shownValues = () =>
  [...document.querySelectorAll("dt")]
    .map((term) => term.textContent)
    .filter((label) => label !== "Power" && label !== "Block ends in");

test("the sliders icon opens the sheet with a planned ride's values; a choice applies at once", async () => {
  const store = await renderRide(riding());
  expect(shownValues()).toEqual(["Heart rate", "Cadence", "Elapsed", "Workout left"]);

  fireEvent.click(screen.getByRole("button", { name: "Shown while riding" }));
  const sheet = screen.getByRole("dialog", { name: "Shown while riding" });
  expect(sheet.textContent).toContain("Power and Block ends in are always shown");
  expect(
    within(sheet)
      .getAllByRole("switch")
      .map((item) => item.textContent),
  ).toEqual([
    "Heart rate",
    "Cadence",
    "Elapsed time",
    "Energy",
    "Time left in workout",
    "Time in current block",
  ]);
  expect(within(sheet).getByRole("status").textContent).toBe(
    "4 of 4 chosen · turn one off to choose another",
  );

  fireEvent.click(within(sheet).getByRole("switch", { name: "Time left in workout" }));
  fireEvent.click(within(sheet).getByRole("switch", { name: "Time in current block" }));

  expect(shownValues()).toEqual(["Heart rate", "Cadence", "Elapsed", "In block"]);
  expect(screen.getByText("In block", { selector: "dt" }).parentElement?.textContent).toBe(
    "In block4:19",
  );
  await act(() => Promise.resolve());
  const file = JSON.parse(store.files.get("ride.json") ?? "{}");
  expect(file.planMetrics).toEqual(["heartRate", "cadence", "elapsed", "timeInBlock"]);
  // A free ride keeps its own choice.
  expect(file.metrics).toEqual(["heartRate", "cadence", "elapsed"]);
});

test("the values chosen fill board 3's slots, in the order of the sheet", async () => {
  // As `ride.json` gives them: cleaned and in order.
  await renderRide(riding(), { planMetrics: ["energy", "timeInBlock"] });
  expect(shownValues()).toEqual(["Energy", "In block"]);
  const energy = () => screen.getByText("Energy", { selector: "dt" }).parentElement?.textContent;
  // The view has seen one state: nothing added up yet is "—", never 0.
  expect(energy()).toBe("Energy—");

  // 4 s at 500 W: 2 kJ.
  act(() => fake.onState?.(riding({ workoutMs: 1_823_000, sessionMs: 1_823_000, powerW: 500 })));
  expect(energy()).toBe("Energy2kJ");
});

test("In block follows the engine even when the recording could not be read", async () => {
  fake.readRideSoFar.mockRejectedValueOnce(new Error("busy"));
  await renderRide(riding(), { planMetrics: ["timeInBlock"] });

  expect(within(blocks()).queryAllByRole("listitem")).toHaveLength(0);
  expect(screen.getByText("In block", { selector: "dt" }).parentElement?.textContent).toBe(
    "In block4:19",
  );
});

test("none chosen: only the power and Block ends in", async () => {
  await renderRide(riding(), { planMetrics: [] });
  expect(shownValues()).toEqual([]);
  expect(screen.getByText("Block ends in")).toBeTruthy();
});

test("the sliders icon is disabled on hold, and a hold closes the sheet", async () => {
  await renderRide(riding());
  fireEvent.click(screen.getByRole("button", { name: "Shown while riding" }));
  expect(screen.getByRole("dialog", { name: "Shown while riding" })).toBeTruthy();

  act(() =>
    fake.onState?.(
      riding({ state: "hold", holdReason: "trainer_disconnected", trainer: "reconnecting" }),
    ),
  );

  expect(screen.queryByRole("dialog", { name: "Shown while riding" })).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Shown while riding" }).disabled,
  ).toBe(true);
});

test("the graph says how far the ride is, and draws the power ridden", async () => {
  await renderRide(riding());

  const graph = screen.getByRole("img", { name: /Workout progress/ });
  expect(graph.getAttribute("aria-label")).toBe(
    "Workout progress: 30:19 of 1:06:00 done. Now: 189 W, 12:00.",
  );
  // The seconds recorded (0 to 2 s: the lowest and the highest power of their column); the
  // state's own, 30 minutes later, is not joined to them across the seconds not recorded.
  const line = graph.querySelector("path")?.getAttribute("d") ?? "";
  expect(line.match(/M/g)).toHaveLength(2);
  expect(line).toMatch(/^M[\d.,]+ L[\d.,]+ M[\d.,]+ h0\.6$/);
  expect(graph.textContent).toContain("30:19");
});

test("a ride on hold says why and how long is left in the block", async () => {
  await renderRide(
    riding({ state: "hold", holdReason: "trainer_disconnected", trainer: "reconnecting" }),
  );

  expect(screen.getByRole("alert").textContent).toContain("Trainer connection lost");
  expect(screen.getByText("Left in block")).toBeTruthy();
  expect(screen.getByText("No data from trainer")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
});

test("Pause asks Pause or end?, as in free mode", async () => {
  await renderRide(riding());
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(screen.getByRole("dialog", { name: "Pause or end?" }).textContent).toContain(
    "Planned workout · 30:19",
  );
});

test("until the recording is read, the numbers are there and the list is empty", async () => {
  fake.readRideSoFar.mockReturnValue(new Promise(() => undefined));
  await renderRide(riding());

  expect(screen.getByRole("heading", { name: "Planned workout" })).toBeTruthy();
  expect(within(blocks()).queryAllByRole("listitem")).toHaveLength(0);
  expect(screen.getByText("Block ends in").parentElement?.textContent).toBe("Block ends in7:41");
  expect(screen.queryByRole("img", { name: /Workout progress/ })).toBeNull();
});

test("a read still on its way when the step changes is kept, not read again", async () => {
  let answer: (value: { ride: RecordedRide }) => void = () => undefined;
  fake.readRideSoFar.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await renderRide(riding());
  act(() => fake.onState?.(riding({ stepIndex: 4, stepLabel: "1", workoutMs: 1_820_000 })));

  await act(async () => answer({ ride: recording() }));
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);
  expect(within(blocks()).getAllByRole("listitem")).toHaveLength(8);
});

test("seconds the view did not see are read from the recording", async () => {
  await renderRide(riding());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);

  // One second after another: nothing to read.
  act(() => fake.onState?.(riding({ workoutMs: 1_820_000 })));
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);
  // Ten seconds later (the phone was locked): the recording has them.
  act(() => fake.onState?.(riding({ workoutMs: 1_830_000 })));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
});

test("seconds skipped while a read is on its way are read once more after it", async () => {
  let answer: (value: { ride: RecordedRide }) => void = () => undefined;
  fake.readRideSoFar.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await renderRide(riding());
  act(() => fake.onState?.(riding({ workoutMs: 1_830_000 })));
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);

  await act(async () => answer({ ride: recording() }));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
  // Nothing skipped since: no third read.
  act(() => fake.onState?.(riding({ workoutMs: 1_831_000 })));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
});

test("the graph's time axis is the engine's, even with a step missing from the recording", async () => {
  const partial = recording();
  fake.readRideSoFar.mockResolvedValue({ ride: { ...partial, steps: partial.steps.slice(0, -1) } });
  await renderRide(riding());
  expect(screen.getByRole("img", { name: /Workout progress/ }).getAttribute("aria-label")).toMatch(
    /^Workout progress: 30:19 of 1:06:00 done\./,
  );
});

test("after a first read that failed, skipped seconds read again without waiting for a step", async () => {
  fake.readRideSoFar.mockRejectedValueOnce(new Error("busy"));
  await renderRide(riding());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(1);

  act(() => fake.onState?.(riding({ workoutMs: 1_830_000 })));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
  expect(within(blocks()).getAllByRole("listitem")).toHaveLength(8);
  // The read that answered cancels the retry planned at the next step.
  act(() => fake.onState?.(riding({ workoutMs: 1_831_000, stepIndex: 4 })));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
});
