import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import { dispatchBack } from "../../platform/systemBack";
import type { Block } from "../../domain/workout";
import { saveDraft, type Draft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { saveWorkout, type Workout } from "../../storage/workoutFiles";

const zwo = (path: string) => readFileSync(join(process.cwd(), "fixtures", "zwo", path), "utf8");

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const twoBlocks = [steady(100, 600), steady(200, 720)];
const saved: Workout = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Saved",
  created: "2026-11-18T18:00:00.000Z",
  blocks: twoBlocks,
  tags: [],
};

async function openBuilder({
  draft = { blocks: [] },
  workouts = [],
  ftp = 205,
}: { draft?: Draft; workouts?: Workout[]; ftp?: number | null } = {}) {
  const store = memoryFileStore();
  for (const [index, workout] of workouts.entries()) {
    await saveWorkout(store, workout, workouts.slice(0, index));
  }
  await saveDraft(store, draft);
  render(
    <App
      store={store}
      initialProfile={{ ftp, name: null }}
      initialDraft={draft}
      initialWorkouts={workouts}
    />,
  );
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name: "Builder" }));
  return store;
}

/** Chooses a file in the phone's picker, as the picker hands it to the page. */
function choose(name: string, text: string) {
  const input = screen.getByTestId<HTMLInputElement>("import-file");
  fireEvent.change(input, { target: { files: [new File([text], name)] } });
}

const sheet = () => screen.getByRole("dialog");
const inSheet = (name: string | RegExp) =>
  within(sheet()).getByRole<HTMLButtonElement>("button", { name });
const noSheet = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const blockNames = () =>
  screen.queryAllByRole("button", { name: /^Block \d+ of \d+:/ }).map((block) => block.ariaLabel);
const draftOf = (store: ReturnType<typeof memoryFileStore>) =>
  JSON.parse(store.files.get("draft.json") ?? "") as Draft;

test("a file imports as blocks into an empty Builder, and Save starts with its name", async () => {
  const store = await openBuilder();
  expect(screen.getByRole("button", { name: "Import a .zwo file" }).textContent).toBe("Import");

  choose("sweet-spot-3x12.zwo", zwo("imported/sweet-spot-3x12.zwo"));

  await waitFor(() => expect(blockNames()).toHaveLength(3));
  expect(blockNames()[1]).toMatch(/^Block 2 of 3: Intervals/);
  expect(screen.getByText("Total 1:06:00")).toBeTruthy();
  expect(draftOf(store)).toMatchObject({ name: "Sweet Spot 3×12" });

  fireEvent.click(screen.getByRole("button", { name: "Save workout" }));
  expect(within(sheet()).getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe(
    "Sweet Spot 3×12",
  );
});

test("with blocks in the Builder, Replace your blocks? asks first and Cancel changes nothing", async () => {
  const store = await openBuilder({ draft: { blocks: twoBlocks } });
  choose("Sweet Spot.zwo", zwo("imported/sweet-spot-3x12.zwo"));

  const replace = await screen.findByRole("dialog", { name: "Replace your blocks?" });
  expect(replace.textContent).toContain("Importing “Sweet Spot.zwo”");
  expect(replace.textContent).toContain(
    "The 2 blocks in the Builder are replaced by the imported workout. This can't be undone.",
  );
  fireEvent.click(inSheet("Cancel"));
  await noSheet();
  expect(blockNames()).toHaveLength(2);
  expect(draftOf(store).blocks).toHaveLength(2);

  choose("Sweet Spot.zwo", zwo("imported/sweet-spot-3x12.zwo"));
  fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
  await noSheet();
  expect(blockNames()).toHaveLength(3);
});

test("an import replaces an edit, and its own FTP, without asking when nothing is lost", async () => {
  // The Builder holds a saved workout's blocks, unchanged: they are not lost.
  const store = await openBuilder({
    draft: { blocks: twoBlocks, editing: saved.id },
    workouts: [saved],
  });
  expect(screen.getByText("Editing")).toBeTruthy();
  choose("no-name.zwo", zwo("imported/no-name.zwo"));

  await waitFor(() => expect(blockNames()).toHaveLength(1));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Editing")).toBeNull();
  expect(draftOf(store)).toEqual({
    version: 1,
    blocks: [{ type: "steady", power: 0.7, seconds: 1200 }],
    name: "no-name",
  });
});

test("a broken or unsupported file changes nothing and says why", async () => {
  const store = await openBuilder({ draft: { blocks: twoBlocks } });
  const before = store.files.get("draft.json");

  choose("free-ride.zwo", zwo("rejected/free-ride.zwo"));
  const failed = await screen.findByRole("dialog", { name: "This file can't be imported" });
  expect(failed.textContent).toContain("free-ride.zwo");
  expect(failed.textContent).toContain("Block 2 is a free ride block, which has no power target.");
  fireEvent.click(inSheet("OK"));
  await noSheet();

  choose("broken.zwo", zwo("rejected/broken.zwo"));
  expect((await screen.findByRole("dialog")).textContent).toContain(
    "It isn't a .zwo workout file WattFrame can read.",
  );
  fireEvent.click(inSheet("OK"));
  await noSheet();

  expect(blockNames()).toHaveLength(2);
  expect(store.files.get("draft.json")).toBe(before);
});

test("a file over 1 MB is not read", async () => {
  await openBuilder();
  choose("big.zwo", " ".repeat(1024 * 1024 + 1));
  expect((await screen.findByRole("dialog")).textContent).toContain(
    "The file is larger than 1 MB.",
  );
});

test("if the Builder cannot be written, the import says so and nothing changes", async () => {
  const store = await openBuilder();
  store.write = () => Promise.reject(new Error("disk full"));
  choose("no-name.zwo", zwo("imported/no-name.zwo"));

  expect((await screen.findByRole("dialog")).textContent).toContain(
    "The phone could not keep it in the Builder. Try again.",
  );
  expect(blockNames()).toHaveLength(0);
});

test("imported durations off the steps step to the next multiple", async () => {
  await openBuilder();
  choose("every-block.zwo", zwo("imported/every-block.zwo"));
  await waitFor(() => expect(blockNames()).toHaveLength(7));
  expect(blockNames()[0]).toMatch(/7:13$/);

  fireEvent.click(screen.getByRole("button", { name: /^Block 1 of 7:/ }));
  fireEvent.click(inSheet(/^Edit block/));
  const duration = () =>
    within(sheet()).getByRole<HTMLInputElement>("textbox", { name: "Duration" });
  expect(duration().value).toBe("7:13");
  fireEvent.click(inSheet("Increase duration to 7:30"));
  expect(duration().value).toBe("7:30");
  // On a step, the buttons move a whole step again.
  expect(inSheet("Increase duration by 30 seconds")).toBeTruthy();
  fireEvent.click(inSheet("Cancel"));
  await noSheet();

  fireEvent.click(screen.getByRole("button", { name: /^Block 1 of 7:/ }));
  fireEvent.click(inSheet(/^Edit block/));
  fireEvent.click(inSheet("Decrease duration to 7:00"));
  expect(duration().value).toBe("7:00");
});

test("without a Profile FTP there is no Import: Set FTP comes first", async () => {
  await openBuilder({ ftp: null });
  expect(screen.getByRole("button", { name: "Set FTP" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Import a .zwo file" })).toBeNull();
});

test("a slow read decides on the blocks the Builder holds when it ends", async () => {
  const store = await openBuilder();
  let finish: (text: string) => void = () => undefined;
  const file = new File([""], "late.zwo");
  file.text = () => new Promise((resolve) => (finish = resolve));
  fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });

  // While the file is read, the rider adds a block.
  fireEvent.click(screen.getByRole("button", { name: "Add first block" }));
  fireEvent.click(inSheet(/Endurance/));
  fireEvent.click(inSheet("Add block"));
  await noSheet();
  await waitFor(() => expect(draftOf(store).blocks).toHaveLength(1));

  finish(zwo("imported/no-name.zwo"));
  expect(await screen.findByRole("dialog", { name: "Replace your blocks?" })).toBeTruthy();
  expect(draftOf(store).blocks).toHaveLength(1);
});

test("a read that ends after another file was chosen is dropped", async () => {
  const store = await openBuilder();
  let finish: (text: string) => void = () => undefined;
  const first = new File([""], "first.zwo");
  first.text = () => new Promise((resolve) => (finish = resolve));
  fireEvent.change(screen.getByTestId("import-file"), { target: { files: [first] } });
  choose("no-name.zwo", zwo("imported/no-name.zwo"));
  await waitFor(() => expect(blockNames()).toHaveLength(1));

  finish(zwo("imported/sweet-spot-3x12.zwo"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(blockNames()).toHaveLength(1);
  expect(draftOf(store).name).toBe("no-name");
});

/** Chooses a file whose read ends only when the test says so. */
function chooseSlowly(name: string): (text: string) => void {
  let finish: (text: string) => void = () => undefined;
  const file = new File([""], name);
  file.text = () => new Promise((resolve) => (finish = resolve));
  fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });
  return (text) => finish(text);
}

test("a read that ends while a sheet is open waits for it to close", async () => {
  const store = await openBuilder();
  const finish = chooseSlowly("no-name.zwo");
  fireEvent.click(screen.getByRole("button", { name: "Add first block" }));
  finish(zwo("imported/no-name.zwo"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Nothing happens under the open sheet.
  expect(screen.getByRole("dialog", { name: "Add block" })).toBeTruthy();
  expect(draftOf(store).blocks).toHaveLength(0);

  fireEvent.click(inSheet("Close"));
  await waitFor(() => expect(draftOf(store).name).toBe("no-name"));
  expect(blockNames()).toHaveLength(1);
});

test("a read that ends after leaving the Builder changes nothing", async () => {
  const store = await openBuilder();
  const finish = chooseSlowly("no-name.zwo");
  // The read ends the moment the Builder leaves the page, before React's later cleanups.
  const input = screen.getByTestId("import-file");
  const watch = new MutationObserver(() => {
    if (!input.isConnected) finish(zwo("imported/no-name.zwo"));
  });
  watch.observe(document.body, { childList: true, subtree: true });
  // System Back on the phone arrives from outside the page, like this: React then runs its
  // later cleanups after the Builder has left the page, not at once as for a tap.
  setTimeout(() => dispatchBack());
  await waitFor(() => expect(input.isConnected).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 50));
  watch.disconnect();
  expect(input.isConnected).toBe(false);
  expect(draftOf(store)).toMatchObject({ blocks: [] });
  expect(draftOf(store).name).toBeUndefined();

  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name: "Builder" }));
  expect(await screen.findByRole("button", { name: "Add first block" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("choosing a newer file closes the question about an older one", async () => {
  const store = await openBuilder({ draft: { blocks: twoBlocks } });
  const finishFirst = chooseSlowly("first.zwo");
  finishFirst(zwo("imported/no-name.zwo"));
  expect(await screen.findByText("Importing “first.zwo”")).toBeTruthy();

  // The second picker was opened before the question appeared; its file arrives now.
  const finishSecond = chooseSlowly("second.zwo");
  await noSheet();
  finishSecond(zwo("imported/sweet-spot-3x12.zwo"));
  expect(await screen.findByText("Importing “second.zwo”")).toBeTruthy();
  fireEvent.click(inSheet("Replace"));
  await waitFor(() => expect(draftOf(store).name).toBe("Sweet Spot 3×12"));
});
