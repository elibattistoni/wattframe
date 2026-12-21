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

/** The NOW band: the current block. */
const band = () => document.querySelector<HTMLElement>('[aria-current="step"]');
/** The Next row's list, or null when it is not there. */
const nextBlocks = () => screen.queryByRole("list", { name: "Next blocks" });
const nextTexts = () =>
  within(nextBlocks() as HTMLElement)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
/** "Completed blocks" below Pause, newest first: each row's text. */
const completedTexts = () => {
  const section = screen.queryByRole("region", { name: "Completed blocks" });
  return section === null
    ? []
    : within(section)
        .getAllByRole("listitem")
        .map((item) => item.textContent);
};

test("the workout, where the ride is in it, the NOW band, the Next row and the completed blocks", async () => {
  await renderRide(riding());

  expect(screen.getByRole("heading", { name: "Sweet Spot 3×12" })).toBeTruthy();
  expect(screen.getByText("Block 2 of 3 · round 2 of 3")).toBeTruthy();

  expect(band()?.textContent).toBe("NOW12:00 · Z4189 W · 2/3Block ends in7:41");
  // Every block after the current one, rests included.
  expect(nextTexts()).toEqual(["4:00103 W", "12:00189 W · 3/3", "4:00103 W", "8:00Cool-down"]);
  // Done blocks are no longer above Pause: newest first, with what was ridden in them. The
  // recording holds power for the warm-up's first seconds only; a ramp shows its watts.
  expect(completedTexts()).toEqual([
    "Z1103 W4:00avg —",
    "Z4189 W · 1/312:00avg —",
    "Warm-up10:0092→154 W",
  ]);
});

test("at the start: the first block in the band, all the others next, nothing completed", async () => {
  await renderRide(
    riding({
      stepIndex: 0,
      stepLabel: "0",
      workoutMs: 2000,
      stepElapsedMs: 2000,
      stepRemainingMs: 598_000,
    }),
  );

  expect(band()?.textContent).toBe("NOW10:00 · Z1→Z2Warm-upBlock ends in9:58");
  expect(nextTexts()).toHaveLength(7);
  expect(nextTexts()[0]).toBe("12:00189 W · 1/3");
  expect(completedTexts()).toEqual([]);
});

test("on the last block the Next row is gone, and every other block is completed", async () => {
  await renderRide(
    riding({ stepIndex: 7, stepLabel: "2", workoutMs: 3_500_000, stepRemainingMs: 20_000 }),
  );

  expect(band()?.textContent).toBe("NOW8:00 · Z2→Z1Cool-downBlock ends in0:20");
  expect(nextBlocks()).toBeNull();
  expect(screen.queryByRole("heading", { name: "Next" })).toBeNull();
  expect(completedTexts()).toHaveLength(7);
  expect(completedTexts()[0]).toBe("Z1103 W4:00avg —");
});

test("a completed block shows the average of the power ridden in it", async () => {
  const ride = recording();
  // Three seconds of the first work (it starts at 10:00), at 180, 190 and 200 W.
  ride.rows = {
    ...ride.rows,
    workoutMs: [600_000, 601_000, 602_000],
    stepIndex: [1, 1, 1],
    powerW: [180, 190, 200],
  };
  fake.readRideSoFar.mockResolvedValue({ ride });
  await renderRide(riding({ stepIndex: 2, workoutMs: 1_330_000 }));

  expect(completedTexts()).toEqual(["Z4189 W · 1/312:00avg 190 W", "Warm-up10:0092→154 W"]);
});

test("power with the target and its zone, the block's time left, and the metrics", async () => {
  await renderRide(riding());

  const values = (label: string) =>
    screen.getByText(label, { selector: "dt" }).parentElement?.textContent;
  expect(values("Power")).toBe("Power187W");
  expect(screen.getByText("Target").textContent).toBe("Target 189 W");
  expect(screen.getByText("Z4 Threshold")).toBeTruthy();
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

  expect(nextBlocks()).toBeNull();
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
  // The ride stands still: the Next row gives its room to the notice and the buttons.
  expect(nextBlocks()).toBeNull();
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
  expect(nextBlocks()).toBeNull();
  expect(band()?.textContent).toBe("NOW  Block ends in7:41");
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
  expect(nextTexts()).toHaveLength(3);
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
  expect(nextTexts()).toHaveLength(4);
  // The read that answered cancels the retry planned at the next step.
  act(() => fake.onState?.(riding({ workoutMs: 1_831_000, stepIndex: 4 })));
  await act(() => Promise.resolve());
  expect(fake.readRideSoFar).toHaveBeenCalledTimes(2);
});

test("the band's content rises into place at a block change, not when the view opens", async () => {
  await renderRide(riding());
  const content = () => band()?.querySelector("[data-enter]") ?? null;
  expect(content()).toBeNull();

  act(() => fake.onState?.(riding({ stepIndex: 4, workoutMs: 2_180_000 })));
  expect(content()?.textContent).toBe("NOW4:00 · Z1103 WBlock ends in7:41");
});

test("the Next row that had the focus goes on the last block: the focus moves to Pause", async () => {
  await renderRide(riding({ stepIndex: 6, workoutMs: 3_300_000 }));
  const row = (nextBlocks() as HTMLElement).parentElement as HTMLElement;
  act(() => row.focus());
  expect(document.activeElement).toBe(row);

  act(() => fake.onState?.(riding({ stepIndex: 7, stepLabel: "2", workoutMs: 3_480_000 })));
  expect(nextBlocks()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pause" }));
});
