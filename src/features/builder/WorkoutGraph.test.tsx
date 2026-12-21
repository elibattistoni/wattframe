import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Block } from "../../domain/workout";
import { WorkoutGraph } from "./WorkoutGraph";

const steady = (power: number, seconds: number): Block => ({ type: "steady", power, seconds });
const long = [steady(0.6, 600), steady(0.5, 3060)];
const noop = () => undefined;
const stay = () => Promise.resolve();

function graph(blocks: readonly Block[], generation: number) {
  return render(
    <WorkoutGraph
      blocks={blocks}
      ftp={205}
      generation={generation}
      onAdd={noop}
      onList={noop}
      onBlock={noop}
      onMove={stay}
    />,
  );
}

const scroller = () => screen.getByRole("group", { name: /^Workout graph:/ });
const overview = () =>
  screen
    .getByRole("slider", { name: "Part of the workout on screen" })
    .getAttribute("aria-valuetext");

function scrollTo(left: number) {
  scroller().scrollLeft = left;
  fireEvent.scroll(scroller());
}

test("the graph reopens where it was for the same workout, even after its blocks changed", () => {
  const first = graph(long, 101);
  scrollTo(200);
  first.unmount();

  // An Undo or an edit written while the Builder was left: same workout, other blocks.
  graph([...long, steady(0.7, 300)], 101);
  expect(scroller().scrollLeft).toBe(200);
  expect(overview()).toMatch(/^17:48 to/);
});

test("another workout opens at the start, also one put in while the graph is shown", () => {
  const first = graph(long, 201);
  scrollTo(200);
  first.unmount();

  // Edit, Duplicate or a Builder emptied by a save: a new generation.
  const next = graph(long, 202);
  expect(scroller().scrollLeft).toBe(0);
  expect(overview()).toMatch(/^0:00 to 30:00/);

  // An import while the Builder is open.
  scrollTo(150);
  next.rerender(
    <WorkoutGraph
      blocks={[steady(0.6, 600), steady(0.5, 6000)]}
      ftp={205}
      generation={203}
      onAdd={noop}
      onList={noop}
      onBlock={noop}
      onMove={stay}
    />,
  );
  expect(scroller().scrollLeft).toBe(0);
  expect(overview()).toMatch(/^0:00 to 30:00/);
  next.unmount();

  // And that workout, opened again, is where it was left: at the start.
  graph([steady(0.6, 600), steady(0.5, 6000)], 203);
  expect(scroller().scrollLeft).toBe(0);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a place not put back yet is dropped when another workout comes in first", () => {
  const before = graph(long, 301);
  scrollTo(200);
  before.unmount();

  // The graph's width comes late, as on a phone: the place waits for it.
  let measured: ResizeObserverCallback = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        measured = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 348,
  } as DOMRect);
  const view = graph(long, 301);
  expect(scroller().scrollLeft).toBe(0);

  // An import before the width arrives: another workout.
  view.rerender(
    <WorkoutGraph
      blocks={[steady(0.6, 600), steady(0.5, 6000)]}
      ftp={205}
      generation={302}
      onAdd={noop}
      onList={noop}
      onBlock={noop}
      onMove={stay}
    />,
  );
  act(() =>
    measured([{ contentRect: { width: 348 } } as ResizeObserverEntry], {} as ResizeObserver),
  );
  expect(scroller().scrollLeft).toBe(0);
});
