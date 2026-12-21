import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { exportRide } from "../../platform/exportRide";
import { App } from "../../App";
import { loadDraft, type Draft } from "../../storage/draftFile";
import type { Workout } from "../../storage/workoutFiles";
import { planRideInfo } from "../ride/planStart";
import { STORE_KEY } from "../../platform/engineStandIn";
import { memoryFileStore } from "../../storage/fileStore";
import { recordedRide } from "../../test/recordedRide";
import { blocksHint, damageNote, segmentsHint } from "./CompletedWorkoutView";

// The engine is the browser's stand-in: its recorded rides are in local storage, put there
// before the app opens.

vi.mock("../../platform/exportRide", () => ({ exportRide: vi.fn() }));

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).getTime();

// Board 10: 10 min Z2, 5 min Z3, at FTP 205 W.
const free = recordedRide(
  [
    { seconds: 600, watts: 140, heartRate: 124, cadence: 87, target: { watts: 140, label: "Z2" } },
    { seconds: 300, watts: 170, heartRate: 140, cadence: 90, target: { watts: 170, label: "Z3" } },
  ],
  { startedWallMs: at(30, 9, 10), ftp: 205, name: "Free ride" },
);
const other = recordedRide([{ seconds: 600, watts: 120 }], {
  startedWallMs: at(28, 18),
  name: "Easy spin",
});

beforeEach(() => {
  localStorage.clear();
  // In 2026, the rides' year: a ride of another year is written with its year.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 12) });
});
afterEach(() => vi.useRealTimers());

async function openRide(
  rides: unknown[],
  name: string,
  { workouts = [] as Workout[], draft = undefined as Draft | undefined } = {},
) {
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  const store = memoryFileStore();
  render(
    <App
      store={store}
      initialProfile={{ ftp: 250, name: null }}
      initialWorkouts={workouts}
      initialDraft={draft}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  const list = await screen.findByRole("list", { name: "Completed workouts" });
  fireEvent.click(within(list).getByRole("button", { name: new RegExp(name) }));
  await screen.findByRole("heading", { level: 1, name });
  return store;
}

test("the view shows the ride's name, day, FTP, summary, charts, segments and zones", async () => {
  await openRide([free, other], "Free ride");
  expect(screen.getByText(/Tempo · Mon 30 Nov, 09:10/)).toBeTruthy();
  expect(screen.getByText("Ridden at FTP 205 W · Simulated trainer")).toBeTruthy();

  const summary = within(screen.getByRole("region", { name: "Summary" }));
  const tiles = summary.getAllByRole("term").map((term) => term.textContent);
  expect(tiles).toEqual([
    "Duration",
    "Avg power",
    "Max power",
    "Avg heart rate",
    "Max heart rate",
    "Avg cadence",
    "Work",
  ]);
  expect(summary.getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "15:00",
    "150W",
    "170W",
    "129bpm",
    "140bpm",
    "88rpm",
    // 600 s × 140 W + 300 s × 170 W = 135,000 J.
    "135kJ",
  ]);

  for (const chart of [/^Power:/, /^Heart rate over time/, /^Cadence over time/]) {
    expect(screen.getByRole("img", { name: chart })).toBeTruthy();
  }

  const table = screen.getByRole("table", { name: "Segments" });
  // One header per column, and each row has as many cells: the badge and the name are one.
  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((header) => header.getAttribute("aria-label") ?? header.textContent)).toEqual([
    "Segment",
    "Avg power",
    "Heart rate",
    "Cadence",
  ]);
  for (const row of within(table).getAllByRole("row").slice(1)) {
    expect(within(row).getAllByRole("rowheader")).toHaveLength(1);
    expect(within(row).getAllByRole("cell")).toHaveLength(headers.length - 1);
  }
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows.map((row) => row.textContent)).toEqual([
    "Z2Endurance10:00140 Wtarget 14012487",
    "Z3Tempo5:00170 Wtarget 17014090",
  ]);

  const zones = screen.getByRole("region", { name: "Time in zones" });
  const percents = within(zones)
    .getAllByRole("listitem")
    .map((row) => Number.parseInt(row.lastElementChild?.textContent ?? "", 10));
  expect(percents.reduce((sum, value) => sum + value, 0)).toBe(100);
  // "Ride again" is the footer's button, and no bottom bar is over the view.
  expect(screen.getByRole("button", { name: "Ride again" })).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBeNull();
});

test("a value that was never recorded shows no tile, no chart and no column", async () => {
  const noSensors = recordedRide(
    [{ seconds: 600, watts: 140, heartRate: null, cadence: null, target: { watts: 140 } }],
    { startedWallMs: at(30, 9), name: "No sensors" },
  );
  await openRide([noSensors], "No sensors");
  const summary = within(screen.getByRole("region", { name: "Summary" }));
  expect(summary.queryByText(/heart rate/i)).toBeNull();
  expect(summary.queryByText(/cadence/i)).toBeNull();
  expect(screen.queryByRole("img", { name: /^Heart rate/ })).toBeNull();
  expect(screen.queryByRole("img", { name: /^Cadence/ })).toBeNull();
  const header = within(screen.getByRole("table", { name: "Segments" })).getAllByRole("row")[0];
  expect(header?.textContent).toBe("SegmentAvg power");
  expect(screen.queryByText(/\b0 bpm|\b0 rpm/)).toBeNull();
});

test("the ride's title takes the focus once the ride is read", async () => {
  await openRide([free, other], "Free ride");
  const title = screen.getByRole("heading", { level: 1, name: "Free ride" });
  await vi.waitFor(() => expect(document.activeElement).toBe(title));
});

test("back returns to the Completed list, on the ride's row", async () => {
  await openRide([free, other], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: /Workouts/ }));
  const list = await screen.findByRole("list", { name: "Completed workouts" });
  expect(document.activeElement).toBe(within(list).getByRole("button", { name: /Free ride/ }));
});

test("a real ride offers Save and Share, and a failed export can be retried", async () => {
  vi.mocked(exportRide)
    .mockRejectedValueOnce(new Error("Cannot save this file"))
    .mockResolvedValueOnce(true);
  await openRide([{ ...free, source: "ftms" }], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  fireEvent.click(screen.getByRole("button", { name: /Export FIT file/ }));
  fireEvent.click(screen.getByRole("button", { name: /Save to files/ }));
  expect((await screen.findByRole("alert")).textContent).toBe("Cannot save this file");
  expect(exportRide).toHaveBeenLastCalledWith(expect.objectContaining({ id: free.id }), "save");
  fireEvent.click(screen.getByRole("button", { name: /^Share/ }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(exportRide).toHaveBeenLastCalledWith(expect.objectContaining({ id: free.id }), "share");
});

test("backing out of the file picker keeps the sheet; a saved file is said", async () => {
  vi.mocked(exportRide).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await openRide([{ ...free, source: "ftms" }], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  fireEvent.click(screen.getByRole("button", { name: /Export FIT file/ }));
  const save = screen.getByRole<HTMLButtonElement>("button", { name: /Save to files/ });
  fireEvent.click(save);
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  expect(screen.getByRole("dialog", { name: "Export FIT file" })).toBeTruthy();
  expect(screen.queryByText("File saved")).toBeNull();
  fireEvent.click(save);
  expect(await screen.findByText("File saved")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Rename changes the name in the view and in the list", async () => {
  await openRide([free, other], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  const actions = screen.getByRole("dialog", { name: "Free ride" });
  expect(within(actions).getByText("Completed · Mon 30 Nov")).toBeTruthy();
  expect(within(actions).queryByRole("button", { name: /Export FIT file/ })).toBeNull();
  // A free ride has no planned workout to open: its segments can become one.
  expect(within(actions).getByText("Opens its segments in the Builder as blocks")).toBeTruthy();
  expect(within(actions).queryByText("Open planned workout")).toBeNull();
  fireEvent.click(within(actions).getByRole("button", { name: /Rename/ }));

  const sheet = screen.getByRole("dialog", { name: "Rename" });
  fireEvent.change(within(sheet).getByRole("textbox", { name: "Name" }), {
    target: { value: "  Hills  " },
  });
  fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Hills" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Workouts/ }));
  const list = await screen.findByRole("list", { name: "Completed workouts" });
  expect(await within(list).findByText("Hills")).toBeTruthy();
  const kept = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as { info: string }[];
  expect(JSON.parse(kept[0]?.info ?? "")).toEqual({ version: 1, name: "Hills" });
});

test("Delete ride asks first, then lands on the list; the last one leaves it empty", async () => {
  await openRide([free], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  fireEvent.click(screen.getByRole("button", { name: /Delete ride/ }));
  const sheet = screen.getByRole("dialog", { name: "Delete this ride?" });
  expect(
    within(sheet).getByText(
      "“Free ride” from Mon 30 Nov is removed from Completed. This can't be undone.",
    ),
  ).toBeTruthy();
  // Cancel keeps it.
  fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("heading", { level: 1, name: "Free ride" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  fireEvent.click(screen.getByRole("button", { name: /Delete ride/ }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByRole("heading", { name: "No completed rides yet" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Completed 0", selected: true })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")).toEqual([]);
});

test("a ride deleted elsewhere while its view opens goes back to the list", async () => {
  localStorage.setItem(STORE_KEY, JSON.stringify([free]));
  render(<App store={memoryFileStore()} initialProfile={{ ftp: 250, name: null }} />);
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  const list = await screen.findByRole("list", { name: "Completed workouts" });
  act(() => localStorage.setItem(STORE_KEY, "[]"));
  fireEvent.click(within(list).getByRole("button", { name: /Free ride/ }));
  expect(await screen.findByRole("heading", { name: "No completed rides yet" })).toBeTruthy();
});

test("a damaged ride says what is missing", async () => {
  const damaged = { ...free, droppedLines: 2, unreadableFiles: ["events.csv"] };
  await openRide([damaged], "Free ride");
  expect(screen.getByRole("note").textContent).toBe(
    "This ride could not be read whole: the pauses and other events are missing. 2 damaged lines were left out. What is shown may be incomplete.",
  );
});

test("what the view says of a damaged ride, and of the columns shown", () => {
  expect(damageNote({ droppedLines: 0, unreadableFiles: [] })).toBeNull();
  expect(damageNote({ droppedLines: 1, unreadableFiles: [] })).toBe(
    "One damaged line was left out. What is shown may be incomplete.",
  );
  expect(segmentsHint(true, true)).toBe(
    "Each zone you rode in, in order: average power against the target you chose, heart rate in bpm and cadence in rpm.",
  );
  expect(segmentsHint(false, true)).toBe(
    "Each zone you rode in, in order: average power against the target you chose, cadence in rpm.",
  );
  expect(segmentsHint(false, false)).toBe(
    "Each zone you rode in, in order: average power against the target you chose.",
  );
});

/** The Builder is the view shown: its tab in the bottom bar is the current one. */
async function builderShown() {
  const nav = await screen.findByRole("navigation");
  await vi.waitFor(() =>
    expect(within(nav).getByRole("button", { name: "Builder" }).getAttribute("aria-current")).toBe(
      "page",
    ),
  );
}

// Board 9: a warm-up, 2 rounds of intervals and a steady block, ridden at FTP 200 W from the
// planned workout "Sweet Spot 2×5".
const SWEET_SPOT: Workout = {
  id: "0b6f5a3e-2c1d-4e8f-9a7b-6c5d4e3f2a1b",
  name: "Sweet Spot 2×5",
  created: "2026-11-20T08:00:00.000Z",
  blocks: [
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 60 },
    {
      type: "intervals",
      steps: [
        { power: 0.9, seconds: 60 },
        { power: 0.5, seconds: 30 },
      ],
      repeats: 2,
    },
    { type: "steady", power: 0.8, seconds: 60 },
  ],
  tags: [],
};
const planned = recordedRide(
  [
    { seconds: 60, watts: 120, target: { watts: 90, toWatts: 150, seconds: 60, label: "0" } },
    { seconds: 60, watts: 181, heartRate: 150, target: { watts: 180, label: "1" } },
    { seconds: 30, watts: 99, target: { watts: 100, label: "1" } },
    { seconds: 60, watts: 179, heartRate: 152, target: { watts: 180, label: "1" } },
    { seconds: 30, watts: 101, target: { watts: 100, label: "1" } },
    { seconds: 60, watts: 160, target: { watts: 160, label: "2" } },
  ],
  {
    startedWallMs: at(29, 18, 42),
    ftp: 200,
    mode: "plan",
    info: planRideInfo(SWEET_SPOT),
  },
);

test("a planned ride shows Blocks: every block it rode against its target", async () => {
  await openRide([planned], "Sweet Spot 2×5", { workouts: [SWEET_SPOT] });
  expect(screen.queryByRole("table", { name: "Segments" })).toBeNull();
  const table = screen.getByRole("table", { name: "Blocks" });
  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((header) => header.textContent)).toEqual(["Block", "Avg power", "HR", "Cad."]);
  expect(
    within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent),
  ).toEqual([
    "Warm-up1:00120 Wtarget 90→15012088",
    "Z3Tempo1 of 2 · 1:00181 Wtarget 18015088",
    "Z1Recovery1 of 2 · 0:3099 Wtarget 10012088",
    "Z3Tempo2 of 2 · 1:00179 Wtarget 18015288",
    "Z1Recovery2 of 2 · 0:30101 Wtarget 10012088",
    "Z3Tempo1:00160 Wtarget 16012088",
  ]);
  expect(
    screen.getByText(
      "Average power against the target, heart rate in bpm and cadence in rpm, for each block of the workout.",
    ),
  ).toBeTruthy();
});

test("Open planned workout opens the plan the ride came from, while it exists", async () => {
  await openRide([planned], "Sweet Spot 2×5", { workouts: [SWEET_SPOT] });
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  const actions = screen.getByRole("dialog", { name: "Sweet Spot 2×5" });
  expect(within(actions).queryByText("Save as planned workout")).toBeNull();
  fireEvent.click(within(actions).getByRole("button", { name: /Open planned workout/ }));
  // The Planned workout view: its own "Start workout".
  expect(await screen.findByRole("button", { name: "Start workout" })).toBeTruthy();
  expect(screen.getByText(/^Created /)).toBeTruthy();
});

test("a planned ride whose plan was deleted offers Save as planned workout, with its blocks", async () => {
  const store = await openRide([planned], "Sweet Spot 2×5");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  const actions = screen.getByRole("dialog", { name: "Sweet Spot 2×5" });
  expect(within(actions).queryByText("Open planned workout")).toBeNull();
  expect(
    within(actions).getByText("The plan was deleted. Opens a copy in the Builder"),
  ).toBeTruthy();
  fireEvent.click(within(actions).getByRole("button", { name: /Save as planned workout/ }));
  await builderShown();
  const draft = await loadDraft(store);
  expect(draft.blocks).toEqual(SWEET_SPOT.blocks);
  expect(draft.name).toBe("Sweet Spot 2×5");
  expect(draft.editing).toBeUndefined();
});

test("a planned ride that never had a planned workout (Ride again of a free ride) is not said to be deleted", async () => {
  const replay = recordedRide([{ seconds: 600, watts: 140, target: { watts: 140, label: "0" } }], {
    startedWallMs: at(29, 18),
    ftp: 200,
    mode: "plan",
    info: planRideInfo({
      name: "Free ride",
      blocks: [{ type: "steady", power: 0.7, seconds: 600 }],
    }),
  });
  await openRide([replay], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  const actions = screen.getByRole("dialog", { name: "Free ride" });
  expect(within(actions).getByText("Opens its blocks in the Builder")).toBeTruthy();
  expect(within(actions).queryByText(/was deleted/)).toBeNull();
});

test("Save as planned workout on a free ride opens its segments as blocks; it asks before replacing the Builder's", async () => {
  const unsaved: Draft = { blocks: [{ type: "steady", power: 0.5, seconds: 300 }] };
  const store = await openRide([free], "Free ride", { draft: unsaved });
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  fireEvent.click(screen.getByRole("button", { name: /Save as planned workout/ }));
  const sheet = screen.getByRole("dialog", { name: "Replace your blocks?" });
  expect(
    within(sheet).getByText(
      "The block in the Builder is replaced by this ride's. This can't be undone.",
    ),
  ).toBeTruthy();
  fireEvent.click(within(sheet).getByRole("button", { name: "Replace" }));
  await builderShown();
  const draft = await loadDraft(store);
  // 10:00 at 140 W and 5:00 at 170 W, as shares of the ride's FTP (205 W); it follows the
  // Profile FTP.
  expect(draft.blocks).toEqual([
    { type: "steady", power: 140 / 205, seconds: 600 },
    { type: "steady", power: 170 / 205, seconds: 300 },
  ]);
  expect(draft.ftp).toBeUndefined();
  expect(draft.name).toBe("Free ride");
});

test("Ride again opens the Ride ready view in plan mode with the ride's workout", async () => {
  await openRide([planned], "Sweet Spot 2×5");
  fireEvent.click(screen.getByRole("button", { name: "Ride again" }));
  const chosen = await screen.findByRole("region", { name: "Selected workout" });
  expect(within(chosen).getByRole("heading", { name: "Sweet Spot 2×5" })).toBeTruthy();
  // Its watts come from the Profile FTP of the day (250 W), not the ride's (200 W).
  expect(within(chosen).getByText(/FTP 250 W/)).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Planned workout", selected: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start workout" })).toHaveProperty("disabled", false);
});

test("the line under Blocks names only the columns shown", () => {
  expect(blocksHint(true, true)).toBe(
    "Average power against the target, heart rate in bpm and cadence in rpm, for each block of the workout.",
  );
  expect(blocksHint(true, false)).toBe(
    "Average power against the target and heart rate in bpm, for each block of the workout.",
  );
  expect(blocksHint(false, false)).toBe(
    "Average power against the target, for each block of the workout.",
  );
});
