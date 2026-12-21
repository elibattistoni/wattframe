import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { App } from "../../App";
import { Startup } from "../../app/Startup";
import { formatDay } from "../../domain/dates";
import type { Block } from "../../domain/workout";
import { loadDraft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { loadWorkouts, saveWorkout, type Workout } from "../../storage/workoutFiles";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
/** 10 min in Z1, 60 min in Z2, 5 min in Z1. */
const endurance = [steady(100, 600), steady(135, 3600), steady(100, 300)];
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function openApp({
  blocks = [],
  ftp = 205,
  workouts = [],
  store = memoryFileStore(),
}: {
  blocks?: Block[];
  ftp?: number | null;
  workouts?: Workout[];
  store?: ReturnType<typeof memoryFileStore>;
} = {}) {
  render(
    <App
      store={store}
      initialProfile={{ ftp, name: null }}
      initialDraft={{ blocks }}
      initialWorkouts={workouts}
    />,
  );
  return store;
}

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
const rows = () =>
  within(screen.getByRole("list", { name: "Planned workouts" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);
const plannedTab = () => screen.getByRole("tab", { name: /^Planned/ });
const listedNames = () =>
  within(screen.getByRole("list", { name: "Planned workouts" }))
    .getAllByRole("listitem")
    .map((row) => row.querySelector("strong")?.textContent);

/**
 * Makes the next write of the index reach the phone and fail all the same: the rename puts
 * the new index in place and reports an error, and the check after it cannot read the file.
 * Returns the function that makes the disk work again.
 */
function failIndexAfterWriting(store: ReturnType<typeof memoryFileStore>) {
  const { rename, read } = store.disk;
  let checking = false;
  store.disk.rename = async (from, to) => {
    await rename(from, to);
    if (to !== "workouts.json") return;
    checking = true;
    throw new Error("the rename reported a failure");
  };
  store.disk.read = (name) => {
    if (!checking || name !== "workouts.json") return read(name);
    checking = false;
    return Promise.reject(new Error("storage is not ready"));
  };
  return () => {
    store.disk.rename = rename;
    store.disk.read = read;
  };
}

async function openWithOneSaved() {
  const store = memoryFileStore();
  const first: Workout = {
    id: A,
    name: "First",
    created: "2026-12-01T10:00:00.000Z",
    blocks: [steady(100, 600)],
    tags: [],
  };
  await saveWorkout(store, first, []);
  openApp({ store, blocks: endurance, workouts: [first] });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.change(nameField(), { target: { value: "Second" } });
  const restore = failIndexAfterWriting(store);
  fireEvent.click(inSheet("Save"));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The workout could not be saved. Try again.",
  );
  restore();
  // The index on the phone lists "Second", though the save was reported as failed.
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual(["First", "Second"]);
  return store;
}
const today = () => formatDay(new Date().toISOString());

test("Save workout shows once the Builder has a block", () => {
  openApp();
  goTo("Builder");
  expect(screen.queryByRole("button", { name: "Save workout" })).toBeNull();
});

test("the sheet suggests a name and says what is saved", () => {
  openApp({ blocks: endurance });
  goTo("Builder");

  fireEvent.click(button("Save workout"));

  const sheet = screen.getByRole("dialog", { name: "Save workout" });
  expect(nameField().value).toBe("60′ Endurance");
  expect(document.activeElement).toBe(nameField());
  expect(nameField().getAttribute("aria-describedby")).toBe(
    within(sheet).getByText("Suggested from the main block. Change it as you like.").id,
  );
  expect(
    within(sheet)
      .getAllByRole("definition")
      .map((fact) => fact.textContent),
  ).toEqual(["1:15:00", "3", "205 W"]);
  expect(within(sheet).getByText("It’s saved to Workouts as a planned workout.")).toBeTruthy();
});

test("saving lists the workout in Planned, marks it New and says so; the Builder starts again", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));

  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(plannedTab().getAttribute("aria-selected")).toBe("true");
  expect(plannedTab().textContent).toBe("Planned 1");
  expect(rows()).toEqual([`60′ EnduranceNewEndurance · 75 min` + `Created ${today()}`]);
  // The status line is there first, empty; its text follows, so a screen reader announces it.
  expect(screen.getByRole("status").textContent).toBe("");
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved · 60′ Endurance is in Planned"),
  );
  // The view changed: the focus is on its title.
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Workouts" }));

  const saved = await loadWorkouts(store);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ name: "60′ Endurance", blocks: endurance, tags: [] });

  await waitFor(async () => expect(await loadDraft(store)).toEqual({ blocks: [] }));
  goTo("Builder");
  expect(button("Add first block")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save workout" })).toBeNull();
});

test("the name can be changed; it is saved trimmed", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));

  fireEvent.change(nameField(), { target: { value: "  Sunday long ride " } });
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved · Sunday long ride is in Planned"),
  );
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual(["Sunday long ride"]);
});

test("a workout needs a name: without one Save is off and the done key saves nothing", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));

  fireEvent.change(nameField(), { target: { value: "   " } });
  expect(inSheet("Save").disabled).toBe(true);
  fireEvent.submit(nameField());

  expect(screen.getByRole("dialog", { name: "Save workout" })).toBeTruthy();
  expect(await loadWorkouts(store)).toEqual([]);
});

test("a name is at most 60 characters", () => {
  openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));

  fireEvent.change(nameField(), { target: { value: "x".repeat(80) } });

  expect(nameField().value).toBe("x".repeat(60));
});

test("Cancel saves nothing and leaves the Builder as it was", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));

  fireEvent.click(inSheet("Cancel"));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getAllByRole("button", { name: /^Block \d of 3/ })).toHaveLength(3);
  expect(store.files.size).toBe(0);
});

test("if the workout cannot be saved the sheet says so, and trying again saves it once", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.change(nameField(), { target: { value: "Kept name" } });

  // The workout's own file is written; the index that lists it is not.
  const write = store.write;
  store.write = (name, ...rest) =>
    name === "workouts.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);
  fireEvent.click(inSheet("Save"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The workout could not be saved. Try again.",
  );
  expect(nameField().value).toBe("Kept name");
  expect(await loadWorkouts(store)).toEqual([]);
  // Nothing was saved, so the Builder keeps its blocks.
  expect(screen.getAllByRole("button", { name: /^Block \d of 3/ })).toHaveLength(3);

  store.write = write;
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(rows()).toHaveLength(1);
  // The same id both times: one file for the workout, not two.
  expect([...store.files.keys()].filter((name) => name.startsWith("workout-"))).toHaveLength(1);
});

test("a save that failed but reached the phone is not dropped by the next save", async () => {
  const store = await openWithOneSaved();

  // The rider gives up on it, changes the Builder's workout and saves that one.
  fireEvent.click(inSheet("Cancel"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(button(/^Block 3 of 3/));
  fireEvent.click(inSheet(/^Delete block/));
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: /^Block \d of 2/ })).toHaveLength(2),
  );
  fireEvent.click(button("Save workout"));
  fireEvent.change(nameField(), { target: { value: "Third" } });
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  // The list was read again before the save: what is listed is what the phone holds.
  expect(listedNames()).toEqual(["Third", "Second", "First"]);
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual([
    "First",
    "Second",
    "Third",
  ]);
});

test("a save that failed but reached the phone is listed once the Workouts view opens", async () => {
  await openWithOneSaved();

  fireEvent.click(inSheet("Cancel"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  goTo("Workouts");

  await waitFor(() => expect(listedNames()).toEqual(["Second", "First"]));
});

test("saving the same blocks again after such a save writes the same workout, not a copy", async () => {
  const store = await openWithOneSaved();

  fireEvent.click(inSheet("Cancel"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(button("Save workout"));
  fireEvent.change(nameField(), { target: { value: "Renamed" } });
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(listedNames()).toEqual(["Renamed", "First"]);
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual(["First", "Renamed"]);
  expect([...store.files.keys()].filter((name) => name.startsWith("workout-"))).toHaveLength(2);
});

test("trying again after a save that failed but reached the phone lists the workout once", async () => {
  const store = await openWithOneSaved();

  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(listedNames()).toEqual(["Second", "First"]);
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual(["First", "Second"]);
  expect([...store.files.keys()].filter((name) => name.startsWith("workout-"))).toHaveLength(2);
});

test("while the workout is being saved the sheet is locked", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  const write = store.write;
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  store.write = (...file) => held.then(() => write(...file));

  fireEvent.click(inSheet("Save"));
  fireEvent.click(inSheet("Save"));
  fireEvent.keyDown(window, { key: "Escape" });

  expect(screen.getByRole("dialog", { name: "Save workout" })).toBeTruthy();
  expect(inSheet("Save").disabled).toBe(true);
  expect(inSheet("Cancel").disabled).toBe(true);
  expect(nameField().readOnly).toBe(true);

  store.write = write;
  finish();
  await screen.findByRole("list", { name: "Planned workouts" });
  expect(await loadWorkouts(store)).toHaveLength(1);
});

/** Saves the Builder's workout while the Builder cannot be emptied, and goes back to it. */
async function saveWithoutEmptying() {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  const write = store.write;
  store.write = (name, ...rest) =>
    name === "draft.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);

  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(rows()).toHaveLength(1);
  goTo("Builder");
  await waitFor(() => expect(button("Save workout").getAttribute("aria-disabled")).toBeNull());
  // The workout is saved; the blocks stay, and the Builder says why they are still here.
  expect(screen.getAllByRole("button", { name: /^Block \d of 3/ })).toHaveLength(3);
  // The Builder comes with the message: it shows a frame later, so that it is announced.
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "Saved, but the Builder could not be emptiedTry again",
    ),
  );
  store.write = write;
  return store;
}

test("if the Builder cannot be emptied after the save, it says so, and Try again empties it", async () => {
  const store = await saveWithoutEmptying();

  fireEvent.click(button("Try again"));

  expect(await screen.findByRole("button", { name: "Add first block" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("");
  // Its button is gone: the focus goes to what took its place.
  await waitFor(() => expect(document.activeElement).toBe(button("Add first block")));
  expect(await loadDraft(store)).toEqual({ blocks: [] });
  expect(await loadWorkouts(store)).toHaveLength(1);
});

test("a change made after that ends the offer: Try again never empties newer blocks", async () => {
  await saveWithoutEmptying();

  fireEvent.click(button(/^Block 3 of 3/));
  fireEvent.click(inSheet(/^Delete block/));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Block deletedUndo"));

  // Leaving ends the offer to undo; the other message does not come back.
  goTo("Profile");
  goTo("Builder");
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.getAllByRole("button", { name: /^Block \d of 2/ })).toHaveLength(2);
});

test("saving blocks the Builder could not empty writes the same workout again, not a copy", async () => {
  const store = await saveWithoutEmptying();

  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(rows()).toHaveLength(1);
  expect(await loadWorkouts(store)).toHaveLength(1);
});

test("saving the same blocks again starts from the name they were saved under", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.change(nameField(), { target: { value: "Sunday long ride" } });
  const write = store.write;
  store.write = (name, ...rest) =>
    name === "draft.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });
  goTo("Builder");

  fireEvent.click(await screen.findByRole("button", { name: "Save workout" }));
  expect(nameField().value).toBe("Sunday long ride");
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  expect((await loadWorkouts(store)).map((workout) => workout.name)).toEqual(["Sunday long ride"]);
});

test("a block saved without a change is not a change: the Builder still offers to empty itself, and Save makes no copy", async () => {
  const store = await saveWithoutEmptying();

  fireEvent.click(button(/^Block 1 of 3/));
  fireEvent.click(inSheet(/^Edit block/));
  fireEvent.click(inSheet("Save changes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  expect(screen.getByRole("status").textContent).toBe(
    "Saved, but the Builder could not be emptiedTry again",
  );
  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });
  expect(await loadWorkouts(store)).toHaveLength(1);
});

test("a workout is created when it is first saved, not when the Save sheet was first opened", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-08T20:00:00.000Z"));
    const store = openApp({ blocks: endurance });
    goTo("Builder");
    fireEvent.click(button("Save workout"));
    fireEvent.click(inSheet("Cancel"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    vi.setSystemTime(new Date("2026-12-09T08:00:00.000Z"));
    fireEvent.click(button("Save workout"));
    fireEvent.click(inSheet("Save"));
    await screen.findByRole("list", { name: "Planned workouts" });

    expect((await loadWorkouts(store))[0]?.created).toBe("2026-12-09T08:00:00.000Z");
  } finally {
    vi.useRealTimers();
  }
});

test("the same blocks built again after the Builder was emptied are a new workout", async () => {
  /** One Endurance block, as the add sheet makes it, from the empty Builder. */
  async function buildOneBlock() {
    fireEvent.click(await screen.findByRole("button", { name: "Add first block" }));
    fireEvent.click(button(/Endurance/));
    fireEvent.click(inSheet("Add block"));
    await screen.findByRole("button", { name: "Save workout" });
  }

  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-08T20:00:00.000Z"));
    const store = openApp();
    goTo("Builder");
    await buildOneBlock();
    fireEvent.click(button("Save workout"));
    fireEvent.change(nameField(), { target: { value: "First endurance" } });
    fireEvent.click(inSheet("Save"));
    await screen.findByRole("list", { name: "Planned workouts" });

    goTo("Builder");
    await buildOneBlock();
    vi.setSystemTime(new Date("2026-12-09T08:00:00.000Z"));
    fireEvent.click(button("Save workout"));
    // A new workout: the name is suggested again.
    expect(nameField().value).not.toBe("First endurance");
    fireEvent.change(nameField(), { target: { value: "Second endurance" } });
    fireEvent.click(inSheet("Save"));
    await screen.findByRole("list", { name: "Planned workouts" });

    const saved = await loadWorkouts(store);
    expect(saved.map(({ name, created }) => [name, created])).toEqual([
      ["First endurance", "2026-12-08T20:00:00.000Z"],
      ["Second endurance", "2026-12-09T08:00:00.000Z"],
    ]);
    expect(saved[0]?.blocks).toEqual(saved[1]?.blocks);
    expect(saved[0]?.id).not.toBe(saved[1]?.id);
  } finally {
    vi.useRealTimers();
  }
});

test("saving ends an Undo that failed: the Builder then offers only to empty itself", async () => {
  const store = openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button(/^Block 3 of 3/));
  fireEvent.click(inSheet(/^Delete block/));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Block deletedUndo"));

  const write = store.write;
  store.write = (name, ...rest) =>
    name === "draft.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);
  fireEvent.click(button("Undo"));
  await screen.findByText("The block could not be put back");

  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });
  goTo("Builder");
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "Saved, but the Builder could not be emptiedTry again",
    ),
  );

  store.write = write;
  fireEvent.click(button("Try again"));
  expect(await screen.findByRole("button", { name: "Add first block" })).toBeTruthy();
  // Emptied, not the deleted block put back.
  expect(await loadDraft(store)).toEqual({ blocks: [] });
  expect((await loadWorkouts(store))[0]?.blocks).toHaveLength(2);
});

test("New and Saved last until the Workouts view is left", async () => {
  openApp({ blocks: endurance });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });

  // The other tab and back: still marked.
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  fireEvent.click(plannedTab());
  expect(rows()[0]).toContain("New");

  goTo("Profile");
  goTo("Workouts");
  expect(rows()).toEqual([`60′ EnduranceEndurance · 75 min` + `Created ${today()}`]);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("the list shows the newest workout first, each with its category and duration", () => {
  const C = "33333333-3333-4333-8333-333333333333";
  const workout = (id: string, name: string, created: string, blocks: Block[]): Workout => ({
    id,
    name,
    created,
    blocks,
    tags: [],
  });
  // Saved in this order: the save order is not the order of the dates, and two share an instant.
  openApp({
    workouts: [
      workout(A, "Threshold 2×20", "2026-12-05T10:00:00.000Z", [
        steady(100, 600),
        steady(200, 1200),
        steady(100, 300),
        steady(200, 1200),
        steady(100, 330),
      ]),
      workout(B, "Easy spin", "2026-11-01T10:00:00.000Z", [steady(100, 2400)]),
      workout(C, "Same instant", "2026-12-05T10:00:00.000Z", [steady(135, 1800)]),
    ],
  });

  const now = new Date();
  expect(plannedTab().textContent).toBe("Planned 3");
  // Newest first; of two saved in the same instant, the one saved later comes first.
  expect(rows()).toEqual([
    `Same instantEndurance · 30 minCreated ${formatDay("2026-12-05T10:00:00.000Z", now)}`,
    `Threshold 2×20Threshold · 61 minCreated ${formatDay("2026-12-05T10:00:00.000Z", now)}`,
    `Easy spinRecovery · 40 minCreated ${formatDay("2026-11-01T10:00:00.000Z", now)}`,
  ]);
  expect(screen.queryByText("New")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.queryByRole("heading", { name: "No planned workouts yet" })).toBeNull();
});

/** The parts a row's thumbnail draws: zone, left edge and width, in the thumbnail's 56 units. */
function thumbParts(row: HTMLElement) {
  return [...row.querySelectorAll("rect[data-zone]")].map((part) => ({
    zone: part.getAttribute("data-zone"),
    x: Number(part.getAttribute("x")),
    width: Number(part.getAttribute("width")),
  }));
}

test("a row draws the workout's shape: one part per steady power, as wide as it is long", () => {
  openApp({
    workouts: [
      {
        id: A,
        name: "Shape",
        created: "2026-12-05T10:00:00.000Z",
        // Two adjacent blocks at the same power make one part.
        blocks: [steady(100, 600), steady(230, 180), steady(135, 1800), steady(135, 1800)],
        tags: [],
      },
    ],
  });

  const row = within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
  const parts = thumbParts(row);
  expect(parts.map((part) => part.zone)).toEqual(["1", "5", "2"]);
  // 4380 s across 56 units, with a 1 unit gap after each part but the last.
  const unit = 56 / 4380;
  [
    [0, 600 * unit - 1],
    [600 * unit, 180 * unit - 1],
    [780 * unit, 3600 * unit],
  ].forEach(([x, width], index) => {
    expect(parts[index]?.x).toBeCloseTo(x ?? NaN, 6);
    expect(parts[index]?.width).toBeCloseTo(width ?? NaN, 6);
  });
  // The dot beside the category has the category's zone.
  expect(row.querySelector("[aria-hidden][data-zone]")?.getAttribute("data-zone")).toBe("2");
});

test("a shape of many short blocks stays inside its thumbnail", () => {
  openApp({
    workouts: [
      {
        id: A,
        name: "Many",
        created: "2026-12-05T10:00:00.000Z",
        blocks: Array.from({ length: 40 }, (_, index) => steady(index % 2 ? 230 : 100, 30)),
        tags: [],
      },
    ],
  });

  const row = within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
  const parts = thumbParts(row);
  expect(parts).toHaveLength(40);
  parts.forEach((part, index) => {
    expect(part.width).toBeGreaterThan(0);
    expect(part.x + part.width).toBeLessThanOrEqual((parts[index + 1]?.x ?? 56) + 1e-9);
  });
  expect((parts[39]?.x ?? 0) + (parts[39]?.width ?? 0)).toBeCloseTo(56, 9);
});

test("the saved workouts are read from the phone before the app is shown", async () => {
  const store = memoryFileStore({ "profile.json": '{"version":1,"ftp":205,"name":null}' });
  const first = render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={{ blocks: endurance }}
    />,
  );
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });
  await waitFor(async () => expect(await loadDraft(store)).toEqual({ blocks: [] }));
  first.unmount();

  render(<Startup store={store} />);

  await screen.findByRole("list", { name: "Planned workouts" });
  expect(rows()).toEqual([`60′ EnduranceEndurance · 75 min` + `Created ${today()}`]);
  expect(plannedTab().textContent).toBe("Planned 1");
});

test("without an FTP the welcome comes first, also when workouts are saved", () => {
  openApp({
    ftp: null,
    workouts: [
      {
        id: A,
        name: "Kept",
        created: "2026-12-05T10:00:00.000Z",
        blocks: [steady(100, 600)],
        tags: [],
      },
    ],
  });

  expect(screen.getByRole("heading", { name: "Welcome to WattFrame" })).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Planned workouts" })).toBeNull();
  expect(plannedTab().textContent).toBe("Planned 1");
});

test("thumbnail ramps keep their direction, duration and colours even beside the same zone", () => {
  openApp({
    workouts: [
      {
        id: A,
        name: "Ramps",
        created: "2026-12-05T10:00:00.000Z",
        tags: [],
        blocks: [
          { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
          steady(135, 1200),
          { type: "cool-down", from: 0.75, to: 0.6, seconds: 600 },
        ],
      },
    ],
  });
  const row = within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
  expect(thumbParts(row)).toEqual([{ zone: "2", x: 14, width: 27 }]);
  const slopes = [...row.querySelectorAll("polygon")].map((ramp) => {
    const points = (ramp.getAttribute("points") ?? "")
      .split(" ")
      .map((pair) => pair.split(",").map(Number));
    return Math.sign(Number(points[1]?.[1]) - Number(points[2]?.[1]));
  });
  expect(slopes).toEqual([1, -1]);
  expect([...row.querySelectorAll("stop")].map((stop) => stop.getAttribute("data-zone"))).toEqual([
    "1",
    "2",
    "2",
    "2",
  ]);
});

test("Planned uses one scale for ramp ends and different powers in the same zone", () => {
  openApp({
    workouts: [
      {
        id: A,
        name: "High",
        created: "2026-12-05T10:00:00.000Z",
        tags: [],
        blocks: [
          { type: "warm-up", from: 0.6, to: 1.2, seconds: 600 },
          { type: "steady", power: 1.1, seconds: 600 },
          { type: "steady", power: 1.2, seconds: 1200 },
        ],
      },
    ],
  });
  const row = within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
  const points = row
    .querySelector("polygon")
    ?.getAttribute("points")
    ?.split(" ")
    .map((pair) => pair.split(",").map(Number));
  expect(points).toEqual([
    [0, 29],
    [0, expect.closeTo(17.4, 5)],
    [13, expect.closeTo(5.8, 5)],
    [13, 29],
  ]);
  const bars = [...row.querySelectorAll("rect[data-zone='5']")];
  expect(bars).toHaveLength(2);
  expect(Number(bars[0]?.getAttribute("height"))).toBeCloseTo((29 * 1.1) / 1.5);
  expect(Number(bars[1]?.getAttribute("y"))).toBeCloseTo(5.8);
});

test("each row uses its own gradient and the workout FTP for rounded zone limits", () => {
  const block: Block = { type: "warm-up", from: 0.45, to: 0.753, seconds: 600 };
  const shared = { created: "2026-12-05T10:00:00.000Z", tags: [], blocks: [block] };
  openApp({
    workouts: [
      { ...shared, id: A, name: "Follows" },
      { ...shared, id: B, name: "Custom", ftp: 220 },
    ],
  });
  // 75.3% gives 154 W at 205 W (Z2), but 166 W at 220 W (Z3).
  const ids = new Set<string>();
  for (const [name, zone] of [
    ["Follows", "2"],
    ["Custom", "3"],
  ] as const) {
    const row = screen.getByRole("button", { name: new RegExp("^" + name) });
    const gradient = row.querySelector("linearGradient");
    expect(gradient?.id).toBeTruthy();
    expect(gradient?.lastElementChild?.getAttribute("data-zone")).toBe(zone);
    expect(row.querySelector("polygon")?.getAttribute("fill")).toBe(`url(#${gradient?.id})`);
    if (gradient) ids.add(gradient.id);
  }
  expect(ids.size).toBe(2);
});

function intervalPreview(work: number, recovery: number, repeats: number) {
  openApp({
    workouts: [
      {
        id: A,
        name: "Repeats",
        created: "2026-12-05T10:00:00.000Z",
        tags: [],
        blocks: [
          {
            type: "intervals",
            steps: [
              { power: work, seconds: 60 },
              { power: recovery, seconds: 60 },
            ],
            repeats,
          },
        ],
      },
    ],
  });
  return within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
}

test("a Planned interval preview alternates work and recovery through the last round", () => {
  const row = intervalPreview(1.1, 0.5, 2);
  expect(thumbParts(row).map((part) => part.zone)).toEqual(["5", "1", "5", "1"]);
  const heights = [...row.querySelectorAll("rect[data-zone]")].map((bar) =>
    Number(bar.getAttribute("height")),
  );
  expect(heights).toEqual(
    [1.1, 0.5, 1.1, 0.5].map((power) => expect.closeTo((29 * power) / 1.5, 5)),
  );
});

test("short same-zone interval parts touch and fill the entire thumbnail", () => {
  const row = intervalPreview(0.7, 0.6, 20);
  const parts = thumbParts(row);
  expect(parts).toHaveLength(40);
  for (const [index, part] of parts.entries()) {
    expect(part.zone).toBe("2");
    expect(part.x).toBeCloseTo(index * 1.4);
    expect(part.width).toBeCloseTo(1.4);
  }
});
