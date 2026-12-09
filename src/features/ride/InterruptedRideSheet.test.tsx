import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../../App";
import { engine } from "../../platform/engine";
import { STORE_KEY } from "../../platform/engineStandIn";
import { memoryFileStore } from "../../storage/fileStore";
import { interruptedRide, recordedRide } from "../../test/recordedRide";
import { interruptedSummary, recordedPart } from "./interruptedRide";

// The engine is the browser's stand-in: an interrupted ride is one stored with no end, put
// there before the app opens, as the phone finds a folder without an end file at launch.
// A test can make one of its calls answer otherwise (`answers`).
const answers = vi.hoisted(() => new Map<PropertyKey, unknown>());
vi.mock("../../platform/engine", async (original) => {
  const real = await original<typeof import("../../platform/engine")>();
  const engine = new Proxy(real.engine, {
    get: (target, key) => (answers.has(key) ? answers.get(key) : Reflect.get(target, key)),
  });
  return { ...real, engine };
});

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).getTime();

// 30:18 of a 66:00 plan, the board's example; the app writes 66:00 as "1:06:00".
const planned = interruptedRide(
  [
    { seconds: 1200, watts: 180, target: { watts: 180, label: "0" } },
    { seconds: 60, watts: 0, state: "paused" },
    { seconds: 618, watts: 230, target: { watts: 230, label: "1" } },
  ],
  { startedWallMs: at(28, 18, 42), mode: "plan", name: "Sweet Spot 3×12" },
);
planned.steps = [
  { index: 0, startMs: 0, durationMs: 1_200_000, startW: 180, endW: 180, label: "0" },
  { index: 1, startMs: 1_200_000, durationMs: 2_760_000, startW: 230, endW: 230, label: "1" },
];
const free = interruptedRide([{ seconds: 125, watts: 150 }], {
  startedWallMs: at(30, 9, 10),
  name: "Free ride",
});
const completed = recordedRide([{ seconds: 600, watts: 120 }], {
  startedWallMs: at(27, 18),
  name: "Easy spin",
});

beforeEach(() => {
  localStorage.clear();
  // In 2026, the rides' year: a ride of another year is written with its year.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 12) });
});
afterEach(() => {
  answers.clear();
  vi.useRealTimers();
});

function launch(rides: unknown[]) {
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  render(<App store={memoryFileStore()} initialProfile={{ ftp: 250, name: null }} />);
}

const sheetOf = async () => within(await screen.findByRole("dialog", { name: /interrupted/ }));

test("the summary says how much was recorded, and of how long a plan", () => {
  expect(interruptedSummary(planned)).toEqual({
    name: "Sweet Spot 3×12",
    startedWallMs: planned.startedWallMs,
    recordedSeconds: 1818,
    plannedSeconds: 3960,
  });
  expect(recordedPart(interruptedSummary(planned))).toBe("30:18 of 1:06:00");
  expect(recordedPart(interruptedSummary(free))).toBe("2:05");
});

test("at launch the newest interrupted ride is offered, with its name, day and what was recorded", async () => {
  launch([planned, completed]);
  const sheet = await sheetOf();
  expect(sheet.getByRole("heading", { name: "Your last ride was interrupted" })).toBeTruthy();
  expect(sheet.getByText("Sweet Spot 3×12 · Sat 28 Nov, 18:42")).toBeTruthy();
  expect(sheet.getByText(/WattFrame was closed during the ride/).textContent).toBe(
    "WattFrame was closed during the ride. 30:18 of 1:06:00 were recorded and are safe.",
  );
  expect(sheet.getByRole("button", { name: "Save what was recorded" })).toBeTruthy();
  expect(sheet.getByRole("button", { name: "Discard ride" })).toBeTruthy();
});

test("Save what was recorded opens the ride's Completed view, with its own message", async () => {
  launch([free, completed]);
  const sheet = await sheetOf();
  fireEvent.click(sheet.getByRole("button", { name: "Save what was recorded" }));
  await screen.findByRole("heading", { level: 1, name: "Free ride" });
  await screen.findByText("Ride saved");
  expect(screen.getByText("· in Completed")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: /interrupted/ })).toBeNull();
  const ride = (await engine.readRide({ id: free.id })).ride;
  expect(ride?.end?.reason).toBe("interrupted");
  expect((await engine.listInterrupted()).rides).toEqual([]);
});

test("Discard ride asks first; Keep ride changes nothing, Discard removes it", async () => {
  launch([free]);
  const sheet = await sheetOf();
  fireEvent.click(sheet.getByRole("button", { name: "Discard ride" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Discard this ride?" }));
  expect(confirm.getByText("2:05 of riding will not be saved. This can’t be undone.")).toBeTruthy();
  fireEvent.click(confirm.getByRole("button", { name: "Keep ride" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Discard this ride?" })).toBeNull(),
  );
  expect((await engine.listInterrupted()).rides).toHaveLength(1);

  fireEvent.click(sheet.getByRole("button", { name: "Discard ride" }));
  const again = within(await screen.findByRole("dialog", { name: "Discard this ride?" }));
  fireEvent.click(again.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /interrupted/ })).toBeNull());
  expect((await engine.readRide({ id: free.id })).ride).toBeNull();
  // The app is where it was: the Workouts list.
  expect(screen.getByRole("tab", { name: /^Planned/ })).toBeTruthy();
});

test("a Discard refused because the ride was saved meanwhile moves on to the next ride", async () => {
  launch([planned, free]);
  const sheet = await sheetOf();
  fireEvent.click(sheet.getByRole("button", { name: "Discard ride" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Discard this ride?" }));
  // Saved elsewhere while the question is open.
  expect(await engine.finishInterrupted({ id: free.id })).toEqual({ done: true });
  fireEvent.click(confirm.getByRole("button", { name: "Discard" }));
  await screen.findByText(/^Sweet Spot 3×12 ·/);
  expect(screen.queryByText(/could not be discarded/)).toBeNull();
  expect((await engine.readRide({ id: free.id })).ride?.end?.reason).toBe("interrupted");
});

test("a Discard refused for a ride still interrupted can be tried again", async () => {
  launch([free]);
  const sheet = await sheetOf();
  const refuse = vi.fn(() => Promise.resolve({ done: false }));
  answers.set("discardInterrupted", refuse);
  fireEvent.click(sheet.getByRole("button", { name: "Discard ride" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Discard this ride?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Discard" }));
  await screen.findByText("The ride could not be discarded. Try again.");
  expect(refuse).toHaveBeenCalledTimes(1);
  expect((await engine.listInterrupted()).rides).toHaveLength(1);

  // Refused, and the ride cannot be read now: tried again too, never passed over.
  answers.set("readRide", () => Promise.resolve({ ride: null }));
  fireEvent.click(confirm.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(refuse).toHaveBeenCalledTimes(2));
  await screen.findByText("The ride could not be discarded. Try again.");
  expect(screen.getByRole("dialog", { name: "Discard this ride?" })).toBeTruthy();
});

test("several interrupted rides are offered one after another, newest first", async () => {
  launch([planned, free]);
  let sheet = await sheetOf();
  expect(sheet.getByText(/^Free ride ·/)).toBeTruthy();
  fireEvent.click(sheet.getByRole("button", { name: "Discard ride" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Discard this ride?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Discard" }));
  await screen.findByText(/^Sweet Spot 3×12 ·/);
  sheet = await sheetOf();
  expect(sheet.getByText(/30:18 of 1:06:00/)).toBeTruthy();
});

test("closing the sheet decides nothing: the ride stays, and nothing more is offered", async () => {
  launch([planned, free]);
  await sheetOf();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /interrupted/ })).toBeNull());
  expect((await engine.listInterrupted()).rides.map((ride) => ride.id)).toEqual([
    free.id,
    planned.id,
  ]);
});

test("with nothing interrupted there is no sheet", async () => {
  launch([completed]);
  await screen.findByRole("tab", { name: /^Planned/ });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByRole("dialog", { name: /interrupted/ })).toBeNull();
});

test("a ride stopped before anything was recorded says so", async () => {
  launch([interruptedRide([], { startedWallMs: at(30, 9, 10) })]);
  const sheet = await sheetOf();
  expect(sheet.getByText("WattFrame was closed before any riding was recorded.")).toBeTruthy();
});
