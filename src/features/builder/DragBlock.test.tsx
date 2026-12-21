import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import type { Block } from "../../domain/workout";
import { memoryFileStore } from "../../storage/fileStore";

// The gesture itself, with real touches and a real scroller, is in e2e/drag-block.spec.ts.
// These are the cases around it that a browser cannot be asked for.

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
  fireEvent.click(screen.getByRole("button", { name: "Builder" }));
  return store;
}

const saved = (store: ReturnType<typeof memoryFileStore>) =>
  (JSON.parse(store.files.get("draft.json") ?? "{}") as { blocks?: Block[] }).blocks;
const block = (number: number) =>
  screen.getByRole("button", { name: new RegExp(`^Block ${number} of`) });
const names = () =>
  screen.getAllByRole("button", { name: /^Block \d+ of/ }).map((each) => each.ariaLabel);
const chip = () => document.querySelector("[data-drag-chip]")?.textContent ?? null;
const touch = (x: number) => ({ touches: [{ clientX: x, clientY: 100 }] });

/** Holds a block until the 400 ms are over. */
async function hold(number: number) {
  fireEvent.touchStart(block(number), touch(100));
  await act(() => new Promise((resolve) => setTimeout(resolve, 430)));
}
/** In jsdom the graph is 381 px wide: a minute is 11.2 px, so 200 px are about 18 minutes. */
const slide = (number: number, by: number) => fireEvent.touchMove(block(number), touch(100 + by));
/** A few frames. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const letGo = (number: number) => fireEvent.touchEnd(block(number), { touches: [] });

test("a move that cannot be written keeps the old order and can be tried again", async () => {
  const store = openBuilder([A, B, C]);
  const before = names();
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  await hold(1);
  slide(1, 200);
  expect(chip()).toBe("Place 3 of 3 · starts at 13:00");
  letGo(1);

  const again = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByText("The block could not be moved")).toBeTruthy();
  expect(names()).toEqual(before);
  expect(chip()).toBeNull();

  // It says so until it worked.
  fireEvent.click(again);
  await waitFor(() => expect(again.hasAttribute("disabled")).toBe(false));
  expect(screen.getByText("The block could not be moved")).toBeTruthy();

  store.write = write;
  fireEvent.click(again);
  await screen.findByRole("button", { name: "Undo" });
  expect(saved(store)).toEqual([B, C, A]);
  expect(screen.queryByText("The block could not be moved")).toBeNull();
  expect(screen.getByText("to place 3 of 3")).toBeTruthy();
});

test("until the new order is written the blocks stay where they were dropped, and none is lifted", async () => {
  const store = openBuilder([A, B, C]);
  const write = store.write;
  let finish = () => {};
  const waiting = new Promise<void>((resolve) => (finish = resolve));
  store.write = (...file) => waiting.then(() => write(...file));
  await hold(1);
  slide(1, 200);
  letGo(1);
  // The first block, drawn 13 minutes further on; the others in the room it left.
  const drawn = [...document.querySelectorAll<SVGGElement>("section svg g[style*=translateX]")];
  expect(drawn.map((each) => Math.sign(parseFloat(each.style.transform.slice(11))))).toEqual([
    1, -1, -1,
  ]);
  await hold(2);
  expect(chip()).toBeNull();
  letGo(2);

  finish();
  await screen.findByText("Block moved");
  expect(saved(store)).toEqual([B, C, A]);
  expect(document.querySelector("section svg g[style*=translateX]")).toBeNull();
});

test("a workout that changes under the finger is not written over", async () => {
  const store = openBuilder([A, B, C]);
  await hold(1);
  slide(1, 200);
  letGo(1);
  const undo = await screen.findByRole("button", { name: "Undo" });
  await hold(1);
  slide(1, 200);
  expect(chip()).toMatch(/^Place 3 of 3/);
  // Undo cannot be reached with the finger down, but a keyboard can.
  fireEvent.click(undo);
  await waitFor(() => expect(chip()).toBeNull());
  letGo(1);
  await settle();
  expect(saved(store)).toEqual([A, B, C]);
});

test("a sheet that opens during a drag puts the block back", async () => {
  const store = openBuilder([A, B, C]);
  await hold(1);
  slide(1, 200);
  // With a keyboard: the sheet is about the second block, and stays about it.
  fireEvent.click(block(2));
  await waitFor(() => expect(chip()).toBeNull());
  fireEvent.touchEnd(document.querySelector("[data-block='0']") as Element, { touches: [] });
  await settle();
  expect(saved(store)).toBeUndefined();
  expect(screen.getByRole("dialog", { name: "Block 2 of 3" })).toBeTruthy();
});

test("a second finger anywhere on the screen puts the block back", async () => {
  const store = openBuilder([A, B, C]);
  await hold(1);
  slide(1, 200);
  const [first, second] = [touch(300).touches, touch(20).touches];
  fireEvent.touchStart(document.body, { touches: [...first, ...second] });
  expect(chip()).toBeNull();
  // The first finger goes up before the second: nothing comes back, nothing is written.
  fireEvent.touchEnd(block(1), { touches: second });
  fireEvent.touchEnd(document.body, { touches: [] });
  await settle();
  expect(chip()).toBeNull();
  expect(saved(store)).toBeUndefined();
});

test("a touch elsewhere during a drag with the mouse puts the block back", async () => {
  const store = openBuilder([A, B, C]);
  fireEvent.mouseDown(block(1), { clientX: 100, clientY: 100 });
  await act(() => new Promise((resolve) => setTimeout(resolve, 430)));
  fireEvent.mouseMove(document, { clientX: 300, clientY: 100 });
  expect(chip()).toMatch(/^Place 3 of 3/);
  fireEvent.touchStart(document.body, touch(20));
  expect(chip()).toBeNull();
  fireEvent.touchEnd(document.body, { touches: [] });
  fireEvent.mouseUp(document);
  await settle();
  expect(chip()).toBeNull();
  expect(saved(store)).toBeUndefined();
});

test("a graph that scrolls under a still finger shows where the block would land", async () => {
  const store = openBuilder([A, B, C]);
  await hold(1);
  expect(chip()).toBe("Block 1 of 3 · drag to move");
  // By itself, as after an add, or with a mouse wheel.
  const graph = screen.getByRole("group", { name: /^Workout graph:/ });
  Object.defineProperty(graph, "scrollWidth", { value: 1000 });
  graph.scrollLeft = 200;
  await settle();
  expect(chip()).toBe("Place 3 of 3 · starts at 13:00");
  letGo(1);
  await screen.findByText("Block moved");
  expect(saved(store)).toEqual([B, C, A]);
});

test("what was said about a drag does not come back after another move and its Undo", async () => {
  const store = openBuilder([A, B, C]);
  const moveLater = async () => {
    fireEvent.click(block(1));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Move later/ }));
    await screen.findByRole("button", { name: "Undo", hidden: true });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: /Close|Cancel/ }),
    );
  };
  const takeBack = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
  };
  const drag = async () => {
    await hold(1);
    slide(1, 200);
    letGo(1);
  };

  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  await drag();
  await screen.findByText("The block could not be moved");
  store.write = write;
  await moveLater();
  await takeBack();
  expect(screen.queryByText("The block could not be moved")).toBeNull();

  await drag();
  await screen.findByText("to place 3 of 3");
  await takeBack();
  await moveLater();
  expect(screen.getByText("Block moved")).toBeTruthy();
  expect(screen.queryByText("to place 3 of 3")).toBeNull();
});

test("lifted intervals keep every step of their rounds, in its own colour", async () => {
  const step = (watts: number, seconds: number) => ({ power: watts / 205, seconds });
  const intervals: Block = {
    type: "intervals",
    repeats: 2,
    steps: [step(230, 60), step(190, 60), step(100, 60)],
  };
  const store = openBuilder([intervals, B]);
  const zones = (within: string) =>
    [...document.querySelectorAll(`${within} rect[data-zone]`)].map((each) =>
      each.getAttribute("data-zone"),
    );
  await hold(1);
  const colours = zones("[data-lifted]");
  expect(colours).toHaveLength(6);
  expect(new Set(colours).size).toBe(3);
  expect(colours.slice(3)).toEqual(colours.slice(0, 3));
  slide(1, 200);
  letGo(1);
  await screen.findByText("Block moved");
  expect(saved(store)).toEqual([B, intervals]);
});

test("a workout's only block has nowhere to go: it is not lifted", async () => {
  openBuilder([A]);
  await hold(1);
  expect(chip()).toBeNull();
  letGo(1);
});

test("a hold that slips 8 px or less still lifts; more than that is a scroll", async () => {
  openBuilder([A, B]);
  fireEvent.touchStart(block(1), touch(100));
  slide(1, 8);
  await act(() => new Promise((resolve) => setTimeout(resolve, 430)));
  expect(chip()).toBe("Block 1 of 2 · drag to move");
  fireEvent.touchCancel(block(1), { touches: [] });
  expect(chip()).toBeNull();

  fireEvent.touchStart(block(1), touch(100));
  slide(1, 9);
  await act(() => new Promise((resolve) => setTimeout(resolve, 430)));
  expect(chip()).toBeNull();
});
