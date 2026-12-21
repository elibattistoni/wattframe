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

test("a workout that is replaced under the finger is not written over", async () => {
  const store = openBuilder([A, B, C]);
  await hold(1);
  slide(1, 200);
  expect(chip()).toMatch(/^Place 3 of 3/);
  // Clear cannot be reached with the finger down, but a keyboard can.
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear" }));
  await waitFor(() => expect(screen.queryAllByRole("button", { name: /^Block \d/ })).toEqual([]));
  expect(chip()).toBeNull();
  fireEvent.touchEnd(screen.getByRole("group", { name: "Empty workout graph" }), { touches: [] });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(saved(store)).toEqual([]);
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
