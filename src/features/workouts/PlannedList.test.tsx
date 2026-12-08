import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import { Startup } from "../../app/Startup";
import { formatDay } from "../../domain/dates";
import type { Block } from "../../domain/workout";
import { loadDraft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { loadWorkouts, type Workout } from "../../storage/workoutFiles";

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
}: { blocks?: Block[]; ftp?: number | null; workouts?: Workout[] } = {}) {
  const store = memoryFileStore();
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

test("if the Builder cannot be emptied after the save, the workout is saved and the blocks stay", async () => {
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
  expect(screen.getAllByRole("button", { name: /^Block \d of 3/ })).toHaveLength(3);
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
  const workout = (id: string, name: string, created: string, blocks: Block[]): Workout => ({
    id,
    name,
    created,
    blocks,
    tags: [],
  });
  openApp({
    workouts: [
      workout(A, "Easy spin", "2026-11-01T10:00:00.000Z", [steady(100, 2400)]),
      workout(B, "Threshold 2×20", "2026-12-05T10:00:00.000Z", [
        steady(100, 600),
        steady(200, 1200),
        steady(100, 300),
        steady(200, 1200),
        steady(100, 330),
      ]),
    ],
  });

  const now = new Date();
  expect(plannedTab().textContent).toBe("Planned 2");
  expect(rows()).toEqual([
    `Threshold 2×20Threshold · 61 minCreated ${formatDay("2026-12-05T10:00:00.000Z", now)}`,
    `Easy spinRecovery · 40 minCreated ${formatDay("2026-11-01T10:00:00.000Z", now)}`,
  ]);
  expect(screen.queryByText("New")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.queryByRole("heading", { name: "No planned workouts yet" })).toBeNull();
});

test("a row draws the workout's shape: one part per block, as wide as it is long", () => {
  openApp({
    workouts: [
      {
        id: A,
        name: "Shape",
        created: "2026-12-05T10:00:00.000Z",
        blocks: [steady(100, 600), steady(230, 180), steady(135, 3600)],
        tags: [],
      },
    ],
  });

  const row = within(screen.getByRole("list", { name: "Planned workouts" })).getByRole("listitem");
  const parts = [...row.querySelectorAll<HTMLElement>("[aria-hidden] > [data-zone]")];
  expect(parts.map((part) => [part.dataset.zone, part.style.flexGrow])).toEqual([
    ["1", "600"],
    ["5", "180"],
    ["2", "3600"],
  ]);
  // The dot beside the category has the category's zone.
  expect(row.querySelector("[aria-hidden][data-zone]")?.getAttribute("data-zone")).toBe("2");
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
