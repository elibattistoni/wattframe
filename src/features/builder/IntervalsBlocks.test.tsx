import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import {
  newIntervals,
  RAMP_DEFAULT,
  type Block,
  type IntervalsBlock,
  type RampBlock,
} from "../../domain/workout";
import { saveDraft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { saveWorkout, type Workout } from "../../storage/workoutFiles";

const FTP = 205;
const warmUp: RampBlock = { type: "warm-up", ...RAMP_DEFAULT["warm-up"], seconds: 600 };
const coolDown: RampBlock = { type: "cool-down", ...RAMP_DEFAULT["cool-down"], seconds: 480 };
const threeByTwelve: IntervalsBlock = {
  type: "intervals",
  steps: [
    { power: 189 / FTP, seconds: 720 },
    { power: 103 / FTP, seconds: 240 },
  ],
  repeats: 3,
};

function openBuilder(blocks: Block[] = []) {
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ftp: FTP, name: null }} initialDraft={{ blocks }} />);
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name: "Builder" }));
  return store;
}

const savedBlocks = (store: ReturnType<typeof memoryFileStore>) => {
  const text = store.files.get("draft.json");
  return text === undefined ? undefined : (JSON.parse(text) as { blocks: Block[] }).blocks;
};
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
const noSheet = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const blockNames = () =>
  screen.queryAllByRole("button", { name: /^Block \d+ of \d+:/ }).map((block) => block.ariaLabel);
/** The intervals drawn in a graph (not in its overview strip): rounds, bars and label. */
const drawnIntervals = () =>
  Array.from(document.querySelectorAll("g[data-intervals]"))
    .filter((group) => group.closest("[data-overview]") === null)
    .map((group) => ({
      repeats: group.getAttribute("data-intervals"),
      bars: Array.from(group.querySelectorAll("rect[data-zone]")).map((bar) =>
        bar.getAttribute("data-zone"),
      ),
      grouped: group.querySelectorAll("rect:not([data-zone])").length === 1,
      label: group.querySelector("text")?.textContent ?? null,
    }));

function type(input: HTMLInputElement, text: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

test("new intervals are added from their tile and drawn round by round, grouped", async () => {
  const store = openBuilder();

  fireEvent.click(button("Add first block"));
  fireEvent.click(inSheet(/^Intervals/));
  const sheet = screen.getByRole("dialog", { name: "Intervals" });
  expect(within(sheet).getByText("New block · first block")).toBeTruthy();
  expect(within(sheet).getByText("30:00 total")).toBeTruthy();
  fireEvent.click(inSheet("Add intervals"));
  await noSheet();

  expect(savedBlocks(store)).toEqual([newIntervals(FTP)]);
  expect(blockNames()).toEqual([
    "Block 1 of 1: Intervals, 5 rounds of 3:00 at 230 W and 3:00 at 105 W, 30:00",
  ]);
  expect(drawnIntervals()).toEqual([
    {
      repeats: "5",
      bars: Array.from({ length: 5 }, () => ["5", "1"]).flat(),
      grouped: true,
      label: "Intervals · 5 rounds",
    },
  ]);
  expect(screen.getByText("Total 30:00")).toBeTruthy();
});

test("the canvas's Sweet Spot 3×12 is built in the Builder and named after its intervals", async () => {
  const store = openBuilder([warmUp]);

  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(inSheet(/^Intervals/));
  type(field("Step 1 power in watts"), "189");
  type(field("Step 1 duration"), "12");
  fireEvent.click(inSheet(/^Step 2 of 2: /));
  type(field("Step 2 power in watts"), "103");
  type(field("Step 2 duration"), "4");
  type(field("Number of repeats"), "3");
  expect(screen.getByText("48:00 total")).toBeTruthy();
  fireEvent.click(inSheet("Add intervals"));
  await noSheet();

  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(inSheet(/^Cool-down/));
  type(field("Duration"), "8");
  fireEvent.click(inSheet("Add cool-down"));
  await noSheet();

  expect(savedBlocks(store)).toEqual([warmUp, threeByTwelve, coolDown]);
  expect(screen.getByText("Total 1:06:00")).toBeTruthy();
  fireEvent.click(button("Save workout"));
  expect(within(screen.getByRole("dialog")).getByDisplayValue("3×12′ Threshold")).toBeTruthy();
});

test("intervals are edited in their sheet; untouched powers keep their stored share", async () => {
  const kept: IntervalsBlock = {
    ...threeByTwelve,
    steps: [{ power: 0.9221, seconds: 720 }, ...threeByTwelve.steps.slice(1)],
  };
  const store = openBuilder([warmUp, kept, coolDown]);

  fireEvent.click(button(/^Block 2 of 3/));
  expect(within(screen.getByRole("dialog")).getByText("Intervals · 3 rounds")).toBeTruthy();
  fireEvent.click(inSheet(/^Edit/));
  const sheet = screen.getByRole("dialog", { name: "Edit intervals" });
  expect(within(sheet).getByText("Block 2 of 3 · intervals")).toBeTruthy();
  fireEvent.click(inSheet("More repeats"));
  fireEvent.click(inSheet("Save changes"));
  await noSheet();

  expect(savedBlocks(store)?.[1]).toEqual({ ...kept, repeats: 4 });
  expect(drawnIntervals()[0]?.label).toBe("Intervals · 4 rounds");
});

test("a short intervals block is labelled with its rounds alone, and a tiny one not at all", () => {
  const short = (seconds: number, repeats: number): IntervalsBlock => ({
    ...threeByTwelve,
    steps: threeByTwelve.steps.map((step) => ({ ...step, seconds })),
    repeats,
  });
  // 10 minutes are 112 px here, under the 124 px of the full label.
  openBuilder([short(150, 2), short(15, 1), { ...coolDown, seconds: 2700 }]);
  expect(drawnIntervals().map(({ label }) => label)).toEqual(["2×", null]);
});

test("a planned Sweet Spot 3×12 reads Threshold · 66 min and lists and draws every round", async () => {
  const workout: Workout = {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Sweet Spot 3×12",
    created: "2026-12-01T18:00:00.000Z",
    blocks: [warmUp, threeByTwelve, coolDown],
    tags: [],
  };
  const store = memoryFileStore();
  await saveWorkout(store, workout, []);
  await saveDraft(store, { blocks: [] });
  render(
    <App
      store={store}
      initialProfile={{ ftp: FTP, name: null }}
      initialDraft={{ blocks: [] }}
      initialWorkouts={[workout]}
    />,
  );

  fireEvent.click(button(/^Sweet Spot 3×12/));

  expect(screen.getByText(/· 66 min · FTP 205 W$/).textContent).toBe(
    "Threshold · 66 min · FTP 205 W",
  );
  const blocks = screen.getByRole("heading", { name: "Blocks" }).nextElementSibling as HTMLElement;
  expect(
    within(blocks)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    "Warm-up10:00 · 92→154 W",
    "Z4Intervals · 3 rounds12:00 at 189 W4:00 at 103 W",
    "Cool-down8:00 · 133→82 W",
  ]);
  const zones = screen.getByRole("heading", { name: "Time in zones" }).closest("section");
  expect(zones?.textContent).toMatch(/36:00.*55%/);
  expect(zones?.textContent).toMatch(/9:35.*14%/);
  expect(zones?.textContent).toMatch(/20:25.*31%/);
  // The profile draws the bars without the Builder's box and label.
  expect(drawnIntervals()).toEqual([
    {
      repeats: "3",
      bars: ["4", "1", "4", "1", "4", "1"],
      grouped: false,
      label: null,
    },
  ]);
});

test("the intervals label sits on the part of the block that is on screen", () => {
  openBuilder([
    { type: "steady", power: 0.6, seconds: 1200 },
    {
      ...threeByTwelve,
      steps: [
        { power: 1.1, seconds: 300 },
        { power: 0.5, seconds: 300 },
      ],
      repeats: 4,
    },
  ]);
  // The window is 337 px here, 30 minutes: 20 minutes in, 80 px of the block are on
  // screen, less the 34 px kept clear of "FTP". Too few for the full label.
  expect(drawnIntervals()[0]?.label).toBe("4×");

  const window = screen.getByRole("group", { name: /^Workout graph:/ });
  window.scrollLeft = 300;
  fireEvent.scroll(window);
  expect(drawnIntervals()[0]?.label).toBe("Intervals · 4 rounds");
  // Centred on what is on screen: from 300 px to 34 px before the window's end.
  const label = document.querySelector("g[data-intervals] text");
  expect(Number(label?.getAttribute("x"))).toBeCloseTo(300 + (337 - 34) / 2, 0);
});
