import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import type { Block } from "../../domain/workout";
import { loadDraft, saveDraft, type Draft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { loadWorkouts, saveWorkout, type Workout } from "../../storage/workoutFiles";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const threshold: Workout = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Threshold 2×12",
  created: "2026-11-18T18:00:00.000Z",
  blocks: [steady(100, 600), steady(200, 720), steady(100, 240), steady(200, 720)],
  tags: [],
};

async function openApp(draft: Draft = { blocks: [] }) {
  const store = memoryFileStore();
  await saveWorkout(store, threshold, []);
  await saveDraft(store, draft);
  render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={draft}
      initialWorkouts={[threshold]}
    />,
  );
  return store;
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const title = () => screen.getByRole("heading", { level: 1 });
const blockCount = () => screen.queryAllByRole("button", { name: /^Block \d+ of \d+:/ }).length;

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

/** From the Planned list: the workout's view, then Edit. */
async function editThreshold() {
  fireEvent.click(button(/^Threshold 2×12/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Edit/));
  await screen.findByText("Editing");
}

async function deleteLastBlock() {
  const count = blockCount();
  fireEvent.click(button(new RegExp(`^Block ${count} of ${count}:`)));
  fireEvent.click(inSheet(/^Delete/));
  await waitFor(() => expect(blockCount()).toBe(count - 1));
  // A sheet still closing would take the next system back.
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

test("Edit opens the Builder with the workout's blocks, its name and Cancel edit", async () => {
  await openApp();
  await editThreshold();

  expect(title().textContent).toBe("Threshold 2×12");
  expect(blockCount()).toBe(4);
  expect(button("Cancel edit")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
});

test("Update replaces the workout, keeps its id and date, and opens its view", async () => {
  const store = await openApp();
  await editThreshold();
  await deleteLastBlock();
  fireEvent.click(button("Save workout"));

  const sheet = screen.getByRole("dialog", { name: "Save changes" });
  expect(within(sheet).getByText("You edited “Threshold 2×12”")).toBeTruthy();
  const name = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(name.value).toBe("Threshold 2×12");
  // The sheet takes the focus, not the name: a focused field would open the keyboard.
  expect(sheet.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(name);
  expect(
    screen.getByRole<HTMLInputElement>("radio", { name: /^Update the original/ }).checked,
  ).toBe(true);
  fireEvent.click(inSheet("Update"));

  await screen.findByRole("button", { name: "Start workout" });
  expect(title().textContent).toBe("Threshold 2×12");
  expect(await loadWorkouts(store)).toEqual([
    { ...threshold, blocks: threshold.blocks.slice(0, 3) },
  ]);
  await waitFor(async () => expect(await loadDraft(store)).toEqual({ blocks: [] }));
});

test("Save as a new workout keeps the original and adds the copy under the new name", async () => {
  const store = await openApp();
  await editThreshold();
  await deleteLastBlock();
  fireEvent.click(button("Save workout"));
  fireEvent.click(screen.getByRole("radio", { name: /^Save as a new workout/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Threshold short" },
  });
  fireEvent.click(inSheet("Save"));

  await screen.findByRole("list", { name: "Planned workouts" });
  const saved = await loadWorkouts(store);
  expect(saved[0]).toEqual(threshold);
  expect(saved[1]).toMatchObject({ name: "Threshold short", blocks: threshold.blocks.slice(0, 3) });
  expect(saved[1]?.id).not.toBe(threshold.id);
  // The message comes a frame after the list.
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved · Threshold short is in Planned"),
  );
});

test("Cancel edit without changes opens the workout again and empties the Builder", async () => {
  const store = await openApp();
  await editThreshold();
  fireEvent.click(button("Cancel edit"));

  await screen.findByRole("button", { name: "Start workout" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await loadDraft(store)).toEqual({ blocks: [] });
});

test("Cancel edit that cannot empty the Builder says so, and Try again finishes it", async () => {
  const store = await openApp();
  await editThreshold();
  const write = store.disk.write;
  store.disk.write = () => Promise.reject(new Error("storage is full"));
  fireEvent.click(button("Cancel edit"));

  const status = screen.getByRole("status");
  await waitFor(() => expect(status.textContent).toContain("The edit could not be cancelled"));
  expect(screen.getByText("Editing")).toBeTruthy();
  expect(blockCount()).toBe(4);

  store.disk.write = write;
  fireEvent.click(within(status).getByRole("button", { name: "Try again" }));
  await screen.findByRole("button", { name: "Start workout" });
  expect(await loadDraft(store)).toEqual({ blocks: [] });
});

test("Cancel edit after a change asks first; Discard leaves the workout as it was", async () => {
  const store = await openApp();
  await editThreshold();
  await deleteLastBlock();
  fireEvent.click(button("Cancel edit"));

  const sheet = screen.getByRole("dialog", { name: "Discard changes?" });
  expect(
    within(sheet).getByText(
      "Your changes to “Threshold 2×12” are lost. The saved workout stays as it is.",
    ),
  ).toBeTruthy();
  fireEvent.click(inSheet("Keep editing"));
  expect(blockCount()).toBe(3);

  fireEvent.click(button("Cancel edit"));
  fireEvent.click(inSheet("Discard"));
  await screen.findByRole("button", { name: "Start workout" });
  expect(await loadWorkouts(store)).toEqual([threshold]);
  expect(await loadDraft(store)).toEqual({ blocks: [] });
});

test("back from the Builder while editing goes to the list and keeps the edit", async () => {
  const store = await openApp();
  await editThreshold();
  await deleteLastBlock();
  fireEvent.keyDown(window, { key: "Escape" });

  expect(screen.getByRole("list", { name: "Planned workouts" })).toBeTruthy();
  goTo("Builder");
  expect(screen.getByText("Editing")).toBeTruthy();
  expect(blockCount()).toBe(3);
  expect(await loadDraft(store)).toEqual({
    blocks: threshold.blocks.slice(0, 3),
    editing: threshold.id,
  });
});

test("a rename while editing shows the new name in the Builder", async () => {
  await openApp({ blocks: threshold.blocks, editing: threshold.id });
  fireEvent.click(button(/^Threshold 2×12/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Rename/));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Sweet spot" },
  });
  fireEvent.click(inSheet("Save"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(button("Workouts"));
  goTo("Builder");
  expect(title().textContent).toBe("Sweet spot");
});

test("a workout deleted while it is edited: the Builder's blocks become a new workout", async () => {
  const store = await openApp({ blocks: threshold.blocks, editing: threshold.id });
  fireEvent.click(button(/^Threshold 2×12/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Delete/));
  fireEvent.click(inSheet("Delete"));
  await screen.findByRole("heading", { name: "No planned workouts yet" });

  goTo("Builder");
  expect(title().textContent).toBe("New workout");
  expect(screen.queryByText("Editing")).toBeNull();
  fireEvent.click(button("Save workout"));
  expect(screen.getByRole("dialog", { name: "Save workout" })).toBeTruthy();
  fireEvent.click(inSheet("Save"));
  await screen.findByRole("list", { name: "Planned workouts" });
  const saved = await loadWorkouts(store);
  expect(saved).toHaveLength(1);
  expect(saved[0]?.id).not.toBe(threshold.id);
});
