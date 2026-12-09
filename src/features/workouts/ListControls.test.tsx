import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { App } from "../../App";
import { STORE_KEY } from "../../platform/engineStandIn";
import type { Block } from "../../domain/workout";
import { memoryFileStore } from "../../storage/fileStore";
import type { Workout } from "../../storage/workoutFiles";
import { recordedRide } from "../../test/recordedRide";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const workout = (n: number, name: string, watts: number): Workout => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111`,
  name,
  created: `2026-12-0${n}T10:00:00.000Z`,
  blocks: [steady(watts, 2400)],
  tags: [],
});
// At 205 W: Recovery, Endurance, Threshold, Endurance; saved on 1, 2, 3 and 4 Dec.
const workouts = [
  workout(1, "Easy spin", 100),
  workout(2, "Endurance 90", 135),
  workout(3, "Threshold 2×20", 210),
  workout(4, "endurance short", 140),
];

beforeEach(() => localStorage.clear());

function openApp(rides: unknown[] = []) {
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  render(
    <App
      store={memoryFileStore()}
      initialProfile={{ ftp: 205, name: null }}
      initialWorkouts={workouts}
    />,
  );
}

const namesIn = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map((row) => row.querySelector("strong")?.textContent);
const panel = () => {
  const shown = screen.getAllByRole("tabpanel").find((element) => !element.hidden);
  if (!shown) throw new Error("no tab panel is shown");
  return within(shown);
};
const chip = (name: string) =>
  within(panel().getByRole("group", { name: "Filter by category" })).getByRole("button", {
    name,
  });
const sortButton = () => panel().getByRole("button", { name: /^Sort: / });
const sheet = () => within(screen.getByRole("dialog"));

test("a chip shows only its category; All shows every workout again", () => {
  openApp();
  expect(namesIn("Planned workouts")).toEqual([
    "endurance short",
    "Threshold 2×20",
    "Endurance 90",
    "Easy spin",
  ]);
  expect(chip("All").getAttribute("aria-pressed")).toBe("true");
  expect(
    within(screen.getByRole("group", { name: "Filter by category" }))
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["All", "Recovery", "Endurance", "Tempo", "Threshold", "VO2max", "Anaerobic"]);

  fireEvent.click(chip("Endurance"));
  expect(namesIn("Planned workouts")).toEqual(["endurance short", "Endurance 90"]);
  expect(chip("Endurance").getAttribute("aria-pressed")).toBe("true");
  expect(chip("All").getAttribute("aria-pressed")).toBe("false");
  // The tab still counts every workout.
  expect(screen.getByRole("tab", { name: "Planned 4" })).toBeTruthy();

  fireEvent.click(chip("Tempo"));
  expect(screen.queryByRole("list", { name: "Planned workouts" })).toBeNull();
  expect(panel().getByText("No Tempo workouts")).toBeTruthy();
  // The chips stay, so the rider can pick another.
  fireEvent.click(chip("All"));
  expect(namesIn("Planned workouts")).toHaveLength(4);
});

test("an option of the Sort sheet re-sorts the list and closes the sheet", () => {
  openApp();
  fireEvent.click(sortButton());
  expect(sortButton().textContent).toBe("Newest");
  expect(sheet().getByRole("heading", { name: "Sort" })).toBeTruthy();
  expect(sheet().getByRole<HTMLInputElement>("radio", { name: "Newest first" }).checked).toBe(true);
  expect(
    sheet().getByText(
      "Planned workouts are dated by their latest activity: last done, or created if never done.",
    ),
  ).toBeTruthy();

  fireEvent.click(sheet().getByRole("radio", { name: "Name A–Z" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(namesIn("Planned workouts")).toEqual([
    "Easy spin",
    "Endurance 90",
    "endurance short",
    "Threshold 2×20",
  ]);
  expect(sortButton().getAttribute("aria-label")).toBe("Sort: name A–Z. Change sort");
  expect(sortButton().textContent).toBe("A–Z");

  fireEvent.click(sortButton());
  fireEvent.click(sheet().getByRole("radio", { name: "Oldest first" }));
  expect(namesIn("Planned workouts")).toEqual([
    "Easy spin",
    "Endurance 90",
    "Threshold 2×20",
    "endurance short",
  ]);
});

test("the order in use closes the sheet as well; Close changes nothing", () => {
  openApp();
  fireEvent.click(sortButton());
  fireEvent.click(sheet().getByRole("radio", { name: "Newest first" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(sortButton());
  fireEvent.click(sheet().getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(namesIn("Planned workouts")[0]).toBe("endurance short");
});

test("the chip and the order stay after a workout's view, and the lists keep their own", async () => {
  openApp([
    recordedRide([{ seconds: 40 * 60, watts: 100 }], {
      startedWallMs: new Date(2026, 11, 2, 18).getTime(),
      name: "Easy ride",
    }),
  ]);
  fireEvent.click(chip("Endurance"));
  fireEvent.click(sortButton());
  fireEvent.click(sheet().getByRole("radio", { name: "Name Z–A" }));

  fireEvent.click(screen.getByRole("button", { name: /^Endurance 90/ }));
  fireEvent.click(screen.getByRole("button", { name: "Workouts" }));
  expect(namesIn("Planned workouts")).toEqual(["endurance short", "Endurance 90"]);
  expect(chip("Endurance").getAttribute("aria-pressed")).toBe("true");
  expect(sortButton().textContent).toBe("Z–A");

  // The Completed list has its own, still All and newest first.
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  await screen.findByRole("list", { name: "Completed workouts" });
  expect(chip("All").getAttribute("aria-pressed")).toBe("true");
  expect(sortButton().textContent).toBe("Newest");
  fireEvent.click(sortButton());
  expect(
    sheet().getByText("Completed workouts are dated by the day they were ridden."),
  ).toBeTruthy();
});

test("the Completed list filters and sorts its rides", async () => {
  const at = (day: number) => new Date(2026, 11, day, 18).getTime();
  openApp([
    recordedRide([{ seconds: 40 * 60, watts: 100 }], { startedWallMs: at(1), name: "b easy" }),
    recordedRide([{ seconds: 40 * 60, watts: 210 }], { startedWallMs: at(2), name: "Hard" }),
    recordedRide([{ seconds: 40 * 60, watts: 100 }], { startedWallMs: at(3), name: "A easy" }),
  ]);
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  await screen.findByRole("list", { name: "Completed workouts" });
  expect(namesIn("Completed workouts")).toEqual(["A easy", "Hard", "b easy"]);

  fireEvent.click(chip("Recovery"));
  expect(namesIn("Completed workouts")).toEqual(["A easy", "b easy"]);
  fireEvent.click(sortButton());
  fireEvent.click(sheet().getByRole("radio", { name: "Oldest first" }));
  expect(namesIn("Completed workouts")).toEqual(["b easy", "A easy"]);
  fireEvent.click(chip("Anaerobic"));
  expect(panel().getByText("No Anaerobic workouts")).toBeTruthy();
});

test("a list with nothing in it has no chips and no Sort button", () => {
  localStorage.setItem(STORE_KEY, "[]");
  render(<App store={memoryFileStore()} initialProfile={{ ftp: 205, name: null }} />);
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: "Filter by category" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Sort: / })).toBeNull();
});
