import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../../App";
import { formatDay } from "../../domain/dates";
import type { Block } from "../../domain/workout";
import { leaveApp } from "../../platform/systemBack";
import { loadDraft, saveDraft, type Draft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { loadWorkouts, saveWorkout, type Workout } from "../../storage/workoutFiles";

vi.mock("../../platform/systemBack", async (original) => ({
  ...(await original<typeof import("../../platform/systemBack")>()),
  leaveApp: vi.fn(),
}));
afterEach(() => vi.mocked(leaveApp).mockClear());

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
/** 66 min: 24 min in Z4 (two blocks of 12), 9:30 in Z2, the rest in Z1. */
const threshold: Workout = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Threshold 2×12",
  created: "2026-11-18T18:00:00.000Z",
  blocks: [
    steady(100, 600),
    steady(200, 720),
    steady(100, 240),
    steady(200, 720),
    steady(140, 570),
    steady(100, 1110),
  ],
  tags: [],
};
const other: Workout = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Easy hour",
  created: "2026-11-20T18:00:00.000Z",
  blocks: [steady(140, 3600)],
  tags: [],
};

async function openApp({ draft = { blocks: [] } as Draft } = {}) {
  const store = memoryFileStore();
  await saveWorkout(store, threshold, []);
  await saveWorkout(store, other, [threshold]);
  await saveDraft(store, draft);
  render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={draft}
      initialWorkouts={[threshold, other]}
    />,
  );
  return store;
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const rowOf = (name: string) => button(new RegExp(`^${name}`));
const title = () => screen.getByRole("heading", { level: 1 });
const pressBack = () => fireEvent.keyDown(window, { key: "Escape" });
const bottomBar = () => screen.queryByRole("navigation", { name: "Main" });

function openThreshold() {
  fireEvent.click(rowOf("Threshold 2×12"));
}

test("a row opens the workout's own view, which fills the screen", async () => {
  await openApp();
  openThreshold();

  expect(title().textContent).toBe("Threshold 2×12");
  expect(document.activeElement).toBe(title());
  expect(screen.getByText(/· 66 min · FTP 205 W$/).textContent).toBe(
    "Threshold · 66 min · FTP 205 W",
  );
  expect(screen.getByText(`Created ${formatDay(threshold.created)}`)).toBeTruthy();
  expect(screen.getByRole("img", { name: /^Workout profile: 6 blocks/ })).toBeTruthy();
  expect(bottomBar()).toBeNull();
  expect(button("Workouts")).toBeTruthy();
  expect(button("Start workout")).toBeTruthy();
});

test("time in zones: the hardest zone first, with percents that add up to 100", async () => {
  await openApp();
  openThreshold();

  const zones = screen.getByRole("region", { name: "Time in zones" });
  expect(
    within(zones)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual(["Z4Threshold24:0036%", "Z2Endurance9:3015%", "Z1Recovery32:3049%"]);
});

test("the blocks are listed in order with their zone, time and watts", async () => {
  await openApp();
  openThreshold();

  const blocks = screen.getByRole("region", { name: "Blocks" });
  expect(
    within(blocks)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual([
    "Z1Recovery10:00 · 100 W",
    "Z4Threshold12:00 · 200 W",
    "Z1Recovery4:00 · 100 W",
    "Z4Threshold12:00 · 200 W",
    "Z2Endurance9:30 · 140 W",
    "Z1Recovery18:30 · 100 W",
  ]);
});

test("‹ Workouts and system back return to the list, with the focus on the workout's row", async () => {
  await openApp();
  openThreshold();
  fireEvent.click(button("Workouts"));

  expect(screen.getByRole("list", { name: "Planned workouts" })).toBeTruthy();
  expect(bottomBar()).toBeTruthy();
  expect(document.activeElement).toBe(rowOf("Threshold 2×12"));

  fireEvent.click(rowOf("Easy hour"));
  expect(title().textContent).toBe("Easy hour");
  pressBack();
  expect(document.activeElement).toBe(rowOf("Easy hour"));
  expect(leaveApp).not.toHaveBeenCalled();

  // On the list, back leaves the app as before.
  pressBack();
  expect(leaveApp).toHaveBeenCalledTimes(1);
});

test("the actions of ⋯: Edit, Rename, Duplicate and Delete", async () => {
  await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));

  const sheet = screen.getByRole("dialog", { name: "Threshold 2×12" });
  expect(
    within(sheet)
      .getAllByRole("button")
      .map((option) => option.textContent || option.getAttribute("aria-label")),
  ).toEqual([
    "Close",
    "Edit Opens it in the Builder",
    "Rename Change the name only",
    "Duplicate Opens a copy in the Builder",
    "Delete Removes it from Planned",
  ]);
});

test("Rename changes the name and nothing else, in the view, the list and on the phone", async () => {
  const store = await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Rename/));

  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(field.value).toBe("Threshold 2×12");
  fireEvent.change(field, { target: { value: "  Sweet spot  " } });
  fireEvent.click(inSheet("Save"));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(title().textContent).toBe("Sweet spot");
  const saved = await loadWorkouts(store);
  expect(saved[0]).toEqual({ ...threshold, name: "Sweet spot" });
  expect(saved[1]).toEqual(other);

  fireEvent.click(button("Workouts"));
  expect(rowOf("Sweet spot")).toBeTruthy();
});

test("a rename that cannot be saved says so and keeps the sheet open", async () => {
  const store = await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Rename/));
  store.disk.write = () => Promise.reject(new Error("storage is full"));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Sweet spot" },
  });
  fireEvent.click(inSheet("Save"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The name could not be saved. Try again.",
  );
  expect(screen.getByRole("dialog", { name: "Rename" })).toBeTruthy();
  expect(title().textContent).toBe("Threshold 2×12");
});

test("Delete asks first, then removes the workout and shows the list", async () => {
  const store = await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Delete/));

  const sheet = screen.getByRole("dialog", { name: "Delete “Threshold 2×12”?" });
  expect(within(sheet).getByText("It's removed from Planned.")).toBeTruthy();
  fireEvent.click(inSheet("Cancel"));
  expect(title().textContent).toBe("Threshold 2×12");

  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Delete/));
  fireEvent.click(inSheet("Delete"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(screen.queryByRole("button", { name: /^Threshold 2×12/ })).toBeNull();
  expect(screen.getByRole("tab", { name: "Planned 1" })).toBeTruthy();
  expect(await loadWorkouts(store)).toEqual([other]);
});

test("Duplicate puts a copy of the blocks in an empty Builder, as a new workout", async () => {
  const store = await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Duplicate/));

  await waitFor(() => expect(bottomBar()).toBeTruthy());
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getByRole("button", { name: "Builder" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(await loadDraft(store)).toEqual({ blocks: threshold.blocks });
});

test("Edit marks the Builder's blocks as an edit of the workout", async () => {
  const store = await openApp();
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Edit/));

  await waitFor(() => expect(bottomBar()).toBeTruthy());
  expect(await loadDraft(store)).toEqual({ blocks: threshold.blocks, editing: threshold.id });
});

test("blocks in the Builder that are not saved: Edit asks before replacing them", async () => {
  const mine = [steady(250, 300)];
  const store = await openApp({ draft: { blocks: mine } });
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Edit/));

  const replace = screen.getByRole("dialog", { name: "Replace your blocks?" });
  expect(replace.textContent).toContain("Editing “Threshold 2×12”");
  expect(replace.textContent).toContain(
    "The block in the Builder is replaced by this workout's. This can't be undone.",
  );
  fireEvent.click(inSheet("Cancel"));
  expect(title().textContent).toBe("Threshold 2×12");
  expect(await loadDraft(store)).toEqual({ blocks: mine });

  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Duplicate/));
  expect(screen.getByRole("dialog", { name: "Replace your blocks?" }).textContent).toContain(
    "Duplicating “Threshold 2×12”",
  );
  fireEvent.click(inSheet("Replace"));
  await waitFor(() => expect(bottomBar()).toBeTruthy());
  expect(await loadDraft(store)).toEqual({ blocks: threshold.blocks });
});

test("blocks in the Builder that are a saved workout's own are not asked about", async () => {
  await openApp({ draft: { blocks: other.blocks, editing: other.id } });
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Duplicate/));

  await waitFor(() => expect(bottomBar()).toBeTruthy());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Start workout opens the Ride view", async () => {
  await openApp();
  openThreshold();
  fireEvent.click(button("Start workout"));

  expect(title().textContent).toBe("Ride");
  expect(bottomBar()).toBeTruthy();
});

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

/** From the view: "⋯", then one of its actions. */
function action(name: RegExp) {
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(name));
}

test("after a save that failed, Duplicate still asks before replacing the Builder's blocks", async () => {
  const mine = [steady(250, 300)];
  const store = await openApp({ draft: { blocks: mine } });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  const write = store.disk.write;
  store.disk.write = () => Promise.reject(new Error("storage is full"));
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("alert");
  store.disk.write = write;
  fireEvent.click(inSheet("Cancel"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  goTo("Workouts");
  openThreshold();
  action(/^Duplicate/);

  expect(screen.getByRole("dialog", { name: "Replace your blocks?" })).toBeTruthy();
  expect(await loadDraft(store)).toEqual({ blocks: mine });
});

test("Duplicate of a workout the Builder could not be emptied after saves a new workout", async () => {
  const mine = [steady(250, 300)];
  const store = await openApp({ draft: { blocks: mine } });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Mine" } });
  const write = store.disk.write;
  // The workout is saved; emptying the Builder after it fails.
  store.disk.write = (name, text) =>
    name.startsWith("draft") ? Promise.reject(new Error("storage is full")) : write(name, text);
  fireEvent.click(inSheet("Save"));
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved · Mine is in Planned"),
  );
  store.disk.write = write;

  fireEvent.click(rowOf("Mine"));
  action(/^Duplicate/);
  await waitFor(() => expect(bottomBar()).toBeTruthy());
  fireEvent.click(button("Save workout"));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Copy" } });
  fireEvent.click(inSheet("Save"));
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved · Copy is in Planned"),
  );

  const names = (await loadWorkouts(store)).map((workout) => workout.name);
  expect(names).toEqual(["Threshold 2×12", "Easy hour", "Mine", "Copy"]);
});

test("Edit waits while the Builder is being written, then asks about the blocks it left", async () => {
  const mine = [steady(250, 300)];
  const store = await openApp({ draft: { blocks: mine } });
  goTo("Builder");
  fireEvent.click(button(/^Block 1 of 1:/));
  fireEvent.click(inSheet(/^Delete/));
  const undo = await screen.findByRole("button", { name: /^Undo$/ });

  // The Undo is written slowly; meanwhile the rider opens a workout and taps Edit.
  const write = store.disk.write;
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  store.disk.write = async (name, text) => {
    await gate;
    return write(name, text);
  };
  fireEvent.click(undo);
  goTo("Workouts");
  openThreshold();
  fireEvent.click(button("More actions for this workout"));
  const edit = inSheet(/^Edit/);
  expect(edit.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(edit);
  expect(screen.queryByRole("dialog", { name: "Replace your blocks?" })).toBeNull();

  release();
  await waitFor(() => expect(inSheet(/^Edit/).getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(inSheet(/^Edit/));
  expect(screen.getByRole("dialog", { name: "Replace your blocks?" })).toBeTruthy();
  expect(await loadDraft(store)).toEqual({ blocks: mine });
});

test("Edit without a question keeps its sheet while it writes, and says so if it fails", async () => {
  const store = await openApp();
  openThreshold();
  const waiting: { fail?: () => void } = {};
  store.disk.write = () =>
    new Promise((_, reject) => (waiting.fail = () => reject(new Error("storage is full"))));
  action(/^Edit/);
  // The write has reached the disk and waits there.
  await waitFor(() => expect(waiting.fail).toBeDefined());

  // Back does nothing while the Builder is written.
  pressBack();
  expect(screen.getByRole("dialog", { name: "Threshold 2×12" })).toBeTruthy();

  waiting.fail?.();
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The Builder could not be changed. Try again.",
  );
  expect(screen.getByRole("dialog", { name: "Threshold 2×12" })).toBeTruthy();
  expect(bottomBar()).toBeNull();
  expect(await loadDraft(store)).toEqual({ blocks: [] });
});

test("after a write that failed, Duplicate asks: a listed copy of the blocks may be gone", async () => {
  // The Builder holds the same blocks as Threshold 2×12.
  const store = await openApp({ draft: { blocks: threshold.blocks } });
  fireEvent.click(rowOf("Easy hour"));
  action(/^Delete/);
  const write = store.disk.write;
  store.disk.write = () => Promise.reject(new Error("storage is full"));
  fireEvent.click(inSheet("Delete"));
  await screen.findByRole("alert");
  store.disk.write = write;
  fireEvent.click(inSheet("Cancel"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  action(/^Duplicate/);

  expect(screen.getByRole("dialog", { name: "Replace your blocks?" })).toBeTruthy();
  expect(await loadDraft(store)).toEqual({ blocks: threshold.blocks });
});
