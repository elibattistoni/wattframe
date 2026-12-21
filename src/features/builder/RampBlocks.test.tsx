import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import type { Block, RampBlock } from "../../domain/workout";
import { saveDraft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { saveWorkout, type Workout } from "../../storage/workoutFiles";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const warmUp: RampBlock = { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 };
const coolDown: RampBlock = { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 };

function openBuilder(blocks: Block[] = []) {
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ftp: 205, name: null }} initialDraft={{ blocks }} />);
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
/** The ramps drawn in the graph, by type. */
const ramps = () =>
  Array.from(document.querySelectorAll("[data-ramp]"))
    .filter((shape) => shape.closest("[data-overview]") === null)
    .filter((shape) => shape.tagName === "g")
    .map((shape) => shape.getAttribute("data-ramp"));

function type(input: HTMLInputElement, text: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

test("a new warm-up starts at 45 % → 75 % of the FTP for 10:00, and is drawn as a ramp", async () => {
  const store = openBuilder();

  fireEvent.click(button("Add first block"));
  fireEvent.click(inSheet(/^Warm-up/));
  const sheet = screen.getByRole("dialog", { name: "Warm-up" });
  expect(within(sheet).getByText("New block · first block")).toBeTruthy();
  expect(
    within(sheet).getByRole("img", { name: "Preview: ramp from 92 to 154 watts over 10:00" }),
  ).toBeTruthy();
  expect(field("Start power in watts").value).toBe("92 W");
  expect(field("End power in watts").value).toBe("154 W");
  expect(field("Duration").value).toBe("10:00");
  expect(within(sheet).getByText(/^45% FTP/).textContent).toBe("45% FTP · Z1");
  expect(within(sheet).getByText(/^75% FTP/).textContent).toBe("75% FTP · Z2");

  fireEvent.click(inSheet("Add warm-up"));
  await noSheet();

  // The shares are kept as they were given, not as the watts give them back.
  expect(savedBlocks(store)).toEqual([warmUp]);
  expect(blockNames()).toEqual(["Block 1 of 1: Warm-up, 92 to 154 W, 10:00"]);
  expect(ramps()).toEqual(["warm-up"]);
  expect(screen.getByText("Total 10:00")).toBeTruthy();
});

test("a cool-down is added after the last block and ramps down", async () => {
  const store = openBuilder([steady(170, 1200)]);

  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(inSheet(/^Cool-down/));
  expect(screen.getByRole("dialog", { name: "Cool-down" })).toBeTruthy();
  expect(field("Start power in watts").value).toBe("133 W");
  expect(field("End power in watts").value).toBe("82 W");
  fireEvent.click(inSheet("Add cool-down"));
  await noSheet();

  expect(savedBlocks(store)).toEqual([steady(170, 1200), { ...coolDown, seconds: 600 }]);
  expect(blockNames()[1]).toBe("Block 2 of 2: Cool-down, 133 to 82 W, 10:00");
  expect(ramps()).toEqual(["cool-down"]);
});

test("the powers and the duration of a ramp can be stepped and typed", async () => {
  const store = openBuilder();

  fireEvent.click(button("Add first block"));
  fireEvent.click(inSheet(/^Warm-up/));
  fireEvent.click(inSheet("Increase start power by 5 watts"));
  fireEvent.click(inSheet("Decrease end power by 5 watts"));
  type(field("Duration"), "15");
  expect(field("Start power in watts").value).toBe("97 W");
  expect(field("End power in watts").value).toBe("149 W");
  expect(field("Duration").value).toBe("15:00");
  type(field("End power in watts"), "400");
  // Not above 150 % of the FTP.
  expect(field("End power in watts").value).toBe("307 W");
  fireEvent.click(inSheet("Add warm-up"));
  await noSheet();

  expect(savedBlocks(store)).toEqual([
    { type: "warm-up", from: 97 / 205, to: 307 / 205, seconds: 900 },
  ]);
});

test("an edit of a ramp's duration keeps its powers as they were stored", async () => {
  const store = openBuilder([warmUp, steady(200, 1200), coolDown]);

  fireEvent.click(button(/^Block 3 of 3/));
  const actions = screen.getByRole("dialog");
  expect(within(actions).getByText("Cool-down")).toBeTruthy();
  fireEvent.click(inSheet(/^Edit/));
  const sheet = screen.getByRole("dialog", { name: "Edit cool-down" });
  expect(within(sheet).getByText("Block 3 of 3 · cool-down")).toBeTruthy();
  fireEvent.click(inSheet("Increase duration by 30 seconds"));
  fireEvent.click(inSheet("Save changes"));
  await noSheet();

  expect(savedBlocks(store)?.[2]).toEqual({ ...coolDown, seconds: 510 });
});

test("a ramp that cannot be saved keeps the sheet open and says so", async () => {
  const store = openBuilder();
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));

  fireEvent.click(button("Add first block"));
  fireEvent.click(inSheet(/^Warm-up/));
  fireEvent.click(inSheet("Add warm-up"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The block could not be saved. Try again.",
  );
  expect(screen.getByRole("dialog", { name: "Warm-up" })).toBeTruthy();
  store.write = write;
  fireEvent.click(inSheet("Add warm-up"));
  await noSheet();
  expect(savedBlocks(store)).toEqual([warmUp]);
});

test("a planned workout lists its ramps with both watts and draws them", async () => {
  const workout: Workout = {
    id: "33333333-3333-4333-8333-333333333333",
    name: "20′ Threshold",
    created: "2026-12-01T18:00:00.000Z",
    blocks: [warmUp, steady(200, 1200), coolDown],
    tags: [],
  };
  const store = memoryFileStore();
  await saveWorkout(store, workout, []);
  await saveDraft(store, { blocks: [] });
  render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={{ blocks: [] }}
      initialWorkouts={[workout]}
    />,
  );

  fireEvent.click(button(/^20′ Threshold/));

  // The category leaves the warm-up and the cool-down out: Threshold, not Endurance.
  expect(screen.getByText(/· 38 min · FTP 205 W$/).textContent).toBe(
    "Threshold · 38 min · FTP 205 W",
  );
  const blocks = screen.getByRole("heading", { name: "Blocks" }).nextElementSibling as HTMLElement;
  expect(
    within(blocks)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Warm-up10:00 · 92→154 W", "Z4Threshold20:00 · 200 W", "Cool-down8:00 · 133→82 W"]);
  expect(ramps()).toEqual(["warm-up", "cool-down"]);
});
