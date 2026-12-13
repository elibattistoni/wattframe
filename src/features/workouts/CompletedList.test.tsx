import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../../App";
import { STORE_KEY } from "../../platform/engineStandIn";
import { memoryFileStore } from "../../storage/fileStore";
import { recordedRide } from "../../test/recordedRide";

// In these tests the engine is the browser's stand-in: its recorded rides are in local
// storage, put there before the app opens.

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();

const easy = recordedRide([{ seconds: 40 * 60, watts: 120 }], {
  startedWallMs: at(2, 18),
  name: "Easy spin",
});
const threshold = recordedRide(
  [
    { seconds: 10 * 60, watts: 160 },
    { seconds: 20 * 60, watts: 250 },
    { seconds: 2 * 60, watts: 0, state: "paused" },
    { seconds: 20 * 60, watts: 250 },
    { seconds: 10 * 60, watts: 130 },
  ],
  { startedWallMs: at(4, 7), name: "Threshold 2×20" },
);
const free = recordedRide([{ seconds: 45 * 60, watts: 170 }], {
  startedWallMs: at(1, 9),
  info: null,
});

beforeEach(() => {
  localStorage.clear();
  // In 2026, the rides' year: a ride of another year is written with its year.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 12) });
});
afterEach(() => vi.useRealTimers());

function openCompleted(rides: unknown[]) {
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ftp: 250, name: null }} />);
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  return store;
}

test("the Completed tab lists the recorded rides, newest first", async () => {
  const store = openCompleted([easy, threshold, free]);

  const list = await screen.findByRole("list", { name: "Completed workouts" });
  const rows = within(list).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^Threshold 2×20Threshold · 60 minFri 4 Dec$/),
    expect.stringMatching(/^Easy spinRecovery · 40 minWed 2 Dec$/),
    expect.stringMatching(/^Free rideEndurance · 45 minTue 1 Dec$/),
  ]);
  expect(screen.getByRole("tab", { name: "Completed 3" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "No completed rides yet" })).toBeNull();
  // Each row has the thumbnail of its power: the threshold ride climbs to Z4 twice.
  const parts = rows[0]?.querySelectorAll("rect[data-zone]") ?? [];
  const z4 = [...parts].find((part) => part.getAttribute("data-zone") === "4");
  expect(z4?.getAttribute("height")).toBe("21");
  // What the list showed is kept, so the rides are not read whole again.
  expect(store.files.has("ride-summaries.json")).toBe(true);
});

test("a row opens that ride", async () => {
  openCompleted([easy, threshold]);
  const list = await screen.findByRole("list", { name: "Completed workouts" });
  fireEvent.click(within(list).getByRole("button", { name: /Easy spin/ }));
  expect(await screen.findByRole("heading", { level: 1, name: "Easy spin" })).toBeTruthy();
});

test("a ride the stand-in discarded or did not finish is not listed", async () => {
  openCompleted([
    { ...easy, end: { ...easy.end, reason: "discarded" } },
    { ...threshold, end: null },
  ]);
  expect(await screen.findByRole("heading", { name: "No completed rides yet" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Completed 0" })).toBeTruthy();
});
