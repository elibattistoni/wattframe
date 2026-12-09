import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../../App";
import { STORE_KEY } from "../../platform/engineStandIn";
import { memoryFileStore } from "../../storage/fileStore";
import { recordedRide } from "../../test/recordedRide";
import { damageNote, segmentsHint } from "./CompletedWorkoutView";

// The engine is the browser's stand-in: its recorded rides are in local storage, put there
// before the app opens.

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

async function openRide(rides: unknown[], name: string) {
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ftp: 250, name: null }} />);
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
  // No "Ride again" until slice 14, and no bottom bar over the view.
  expect(screen.queryByRole("button", { name: /Ride again/ })).toBeNull();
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

test("Rename changes the name in the view and in the list", async () => {
  await openRide([free, other], "Free ride");
  fireEvent.click(screen.getByRole("button", { name: "More actions for this ride" }));
  const actions = screen.getByRole("dialog", { name: "Free ride" });
  expect(within(actions).getByText("Completed · Mon 30 Nov")).toBeTruthy();
  // Left out until slice 14.
  expect(within(actions).queryByText("Save as planned workout")).toBeNull();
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
