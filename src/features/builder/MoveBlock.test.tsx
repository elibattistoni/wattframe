import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import type { Block } from "../../domain/workout";
import { memoryFileStore } from "../../storage/fileStore";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const A = steady(135, 600);
const B = steady(170, 300);
const C = steady(105, 480);

function openBuilder(blocks: Block[]) {
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ftp: 205, name: null }} initialDraft={{ blocks }} />);
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name: "Builder" }));
  return store;
}

const saved = (store: ReturnType<typeof memoryFileStore>) =>
  (JSON.parse(store.files.get("draft.json") ?? "{}") as { blocks?: Block[] }).blocks;
const openBlock = (number: number) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Block ${number} of`) }));
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const off = (name: string) => inSheet(name).getAttribute("aria-disabled") === "true";
const sheetNamed = (name: string) => screen.findByRole("dialog", { name });
const message = () => screen.getAllByRole("status").map((line) => line.textContent);

test("the first block can only move later, and the sheet follows it", async () => {
  const store = openBuilder([A, B, C]);
  openBlock(1);
  expect([off("Move earlier"), off("Move later")]).toEqual([true, false]);
  fireEvent.click(inSheet("Move earlier"));
  expect(store.files.size).toBe(0);

  fireEvent.click(inSheet("Move later"));
  const sheet = await sheetNamed("Block 2 of 3");
  expect(saved(store)).toEqual([B, A, C]);
  expect(within(sheet).getByText("Z2 Endurance")).toBeTruthy();
  expect(within(sheet).getByText("66% FTP · starts at 5:00")).toBeTruthy();
  expect(
    within(sheet).getByRole("img", { name: "Where block 2 sits in the workout" }),
  ).toBeTruthy();
  await waitFor(() => expect(off("Move earlier")).toBe(false));
  expect(within(sheet).getByText("Block moved to place 2 of 3").ariaLive).toBe("polite");
});

test("a middle block moves one place either way", async () => {
  const store = openBuilder([A, B, C]);
  openBlock(2);
  fireEvent.click(inSheet("Move earlier"));
  await sheetNamed("Block 1 of 3");
  expect(saved(store)).toEqual([B, A, C]);

  await waitFor(() => expect(off("Move later")).toBe(false));
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 2 of 3");
  await waitFor(() => expect(off("Move later")).toBe(false));
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 3 of 3");
  expect(saved(store)).toEqual([A, C, B]);
});

test("the last block can only move earlier; a workout's only block cannot move", async () => {
  const store = openBuilder([A, B]);
  openBlock(2);
  expect([off("Move earlier"), off("Move later")]).toEqual([false, true]);
  fireEvent.click(inSheet("Move earlier"));
  await sheetNamed("Block 1 of 2");
  expect(saved(store)).toEqual([B, A]);

  await waitFor(() => expect(inSheet(/^Delete block/).ariaDisabled).toBeNull());
  fireEvent.click(inSheet(/^Delete block/));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  openBlock(1);
  expect([off("Move earlier"), off("Move later")]).toEqual([true, true]);
});

test("Undo takes back the last move only, and the focus follows the block", async () => {
  const store = openBuilder([A, B, C]);
  openBlock(1);
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 2 of 3");
  await waitFor(() => expect(off("Move later")).toBe(false));
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 3 of 3");
  await waitFor(() => expect(inSheet("Close").disabled).toBe(false));
  fireEvent.click(inSheet("Close"));

  expect(message()).toEqual(["Block movedUndo"]);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Block 3 of 3/ }));

  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(saved(store)).toEqual([B, A, C]));
  await waitFor(() => expect(message()).toEqual([""]));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Block 2 of 3/ }));
});

test("an edit right after a move changes the moved block and gives it the focus", async () => {
  const store = openBuilder([A, B, C]);
  openBlock(1);
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 2 of 3");
  await waitFor(() => expect(inSheet(/^Edit block/).ariaDisabled).toBeNull());
  fireEvent.click(inSheet(/^Edit block/));
  fireEvent.click(inSheet("Increase duration by 30 seconds"));
  fireEvent.click(inSheet("Save changes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(saved(store)).toEqual([B, { ...A, seconds: 630 }, C]);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Block 2 of 3/ }));
  expect(message()).toEqual([""]);
});

test("if a move cannot be written, the block stays and the sheet says so", async () => {
  const store = openBuilder([A, B]);
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  openBlock(1);
  fireEvent.click(inSheet("Move later"));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The block could not be moved. Try again.",
  );
  await sheetNamed("Block 1 of 2");

  store.write = write;
  fireEvent.click(inSheet("Move later"));
  await sheetNamed("Block 2 of 2");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(saved(store)).toEqual([B, A]);
});

test("while a move is written, nothing else in the sheet starts", async () => {
  const store = openBuilder([A, B, C]);
  const write = store.write;
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  let writes = 0;
  store.write = (...file) => {
    writes += 1;
    return wait.then(() => write(...file));
  };
  openBlock(1);
  fireEvent.click(inSheet("Move later"));
  fireEvent.click(inSheet("Move later"));
  fireEvent.click(inSheet(/^Edit block/));
  fireEvent.click(inSheet(/^Delete block/));
  fireEvent.click(inSheet("Close"));
  expect(screen.getByRole("dialog", { name: "Block 1 of 3" })).toBeTruthy();
  release();
  await sheetNamed("Block 2 of 3");
  expect(saved(store)).toEqual([B, A, C]);
  // Two moves from the same order would end alike: only one was written.
  expect(writes).toBe(1);
});

test("the sheet shows a ramp from its start to its end, and each step of intervals", () => {
  openBuilder([
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
    {
      type: "intervals",
      steps: [
        { power: 230 / 205, seconds: 180 },
        { power: 105 / 205, seconds: 120 },
      ],
      repeats: 4,
    },
  ]);
  const text = () => screen.getByRole("dialog").textContent;
  openBlock(1);
  expect(text()).toContain("Block 1 of 2Warm-up");
  expect(text()).toContain("Z1 Z2 92 → 154 W 10:0045 to 75% FTP · starts at 0:00");
  fireEvent.click(inSheet("Close"));

  openBlock(2);
  expect(text()).toContain("Block 2 of 2Intervals · 4 rounds");
  expect(text()).toContain(
    "Z5 VO2max 230 W 3:00Z1 Recovery 105 W 2:0020:00 in total · starts at 10:00",
  );
});

test("a round of up to three steps is shown whole; of a longer one, the first three", () => {
  const steps = [225, 190, 105, 250, 135, 100].map((watts) => ({
    power: watts / 205,
    seconds: 60,
  }));
  openBuilder([
    { type: "intervals", steps: steps.slice(0, 3), repeats: 4 },
    { type: "intervals", steps, repeats: 1 },
  ]);
  const text = () => screen.getByRole("dialog").textContent;
  const rows = "Z5 VO2max 225 W 1:00Z4 Threshold 190 W 1:00Z1 Recovery 105 W 1:00";
  openBlock(1);
  expect(text()).toContain("Block 1 of 2Intervals · 4 rounds");
  expect(text()).not.toContain("shown");
  expect(text()).toContain(`${rows}12:00 in total · starts at 0:00`);
  fireEvent.click(inSheet("Close"));

  openBlock(2);
  expect(text()).toContain("Block 2 of 2Intervals · 1 round · 6 steps, first 3 shown");
  expect(text()).toContain(`${rows}6:00 in total · starts at 12:00`);
  // The strip draws every step in its own zone's colour, also those without a row.
  const strip = screen.getByRole("img", { name: "Where block 2 sits in the workout" });
  const zones = [...strip.querySelectorAll("rect[data-zone]")].map((bar) =>
    bar.getAttribute("data-zone"),
  );
  expect(zones).toEqual([
    ...Array.from({ length: 4 }, () => ["5", "4", "1"]).flat(),
    ...["5", "4", "1", "6", "2", "1"],
  ]);
});
