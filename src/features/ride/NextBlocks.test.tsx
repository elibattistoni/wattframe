import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextBlocks } from "./NextBlocks";
import type { PlanRow } from "./planProgress";
import { RETURN_AFTER_MS, RETURN_MS } from "./useReturnAfterScroll";

/** Twelve blocks of a minute, from step [first] on. */
function rows(first: number): PlanRow[] {
  return Array.from({ length: 12 - first }, (_, place) => {
    const index = first + place;
    return {
      index,
      block: index,
      startSeconds: index * 60,
      seconds: 60,
      name: `${100 + index} W`,
      round: null,
      zones: { start: 2, end: 2 },
      watts: { start: 100 + index, end: 100 + index },
      ramp: false,
    };
  });
}

/** The row's scrolling element: the one that takes the keyboard's focus. */
const scroller = () =>
  screen.getByRole("list", { name: "Next blocks" }).parentElement as HTMLElement;
const line = () => screen.getByTestId("next-scroll-line");

/** jsdom lays nothing out: the row is 328 px wide and its blocks 1200 px. */
function layOut(element: HTMLElement) {
  Object.defineProperty(element, "clientWidth", { configurable: true, value: 328 });
  Object.defineProperty(element, "scrollWidth", { configurable: true, value: 1200 });
}

function scrollTo(left: number) {
  act(() => {
    scroller().scrollLeft = left;
    fireEvent.scroll(scroller());
  });
}

let animate: ReturnType<typeof vi.fn>;
let reducedMotion = false;

beforeEach(() => {
  vi.useFakeTimers();
  reducedMotion = false;
  // A slide that can be stopped, as the browser's.
  animate = vi.fn(() => ({ cancel: vi.fn(), addEventListener: vi.fn() }));
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("reduced-motion") && reducedMotion,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
});

afterEach(() => {
  vi.useRealTimers();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  delete (window as { matchMedia?: unknown }).matchMedia;
});

test("every block after the current one, under the label Next", () => {
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  expect(screen.getByRole("heading", { name: "Next" })).toBeTruthy();
  const items = screen.getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toHaveLength(9);
  expect(items[0]).toBe("1:00103 W");
  expect(scroller().tabIndex).toBe(0);
});

test("5 s after the last scroll the row goes back to its start, in 400 ms", () => {
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  scrollTo(200);
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS - 1000));
  // Another scroll starts the 5 s again.
  scrollTo(250);
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS - 1));
  expect(scroller().scrollLeft).toBe(250);

  act(() => vi.advanceTimersByTime(1 + RETURN_MS / 2));
  // On its way: ease-out cubic, so past half way at half the time.
  expect(scroller().scrollLeft).toBeGreaterThan(0);
  expect(scroller().scrollLeft).toBeLessThan(125);
  act(() => vi.advanceTimersByTime(RETURN_MS));
  expect(scroller().scrollLeft).toBe(0);
});

test("never while a finger is on the row: the 5 s start when it is lifted", () => {
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  fireEvent.touchStart(scroller(), { changedTouches: [{ identifier: 1 }] });
  scrollTo(200);
  act(() => vi.advanceTimersByTime(3 * RETURN_AFTER_MS));
  expect(scroller().scrollLeft).toBe(200);

  // Lifted away from the row: the end still arrives, on the window.
  fireEvent.touchEnd(window, { changedTouches: [{ identifier: 1 }] });
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS - 1));
  expect(scroller().scrollLeft).toBe(200);
  act(() => vi.advanceTimersByTime(1 + RETURN_MS + 50));
  expect(scroller().scrollLeft).toBe(0);
});

test("another finger elsewhere neither holds the row nor lets it go", () => {
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  fireEvent.touchStart(scroller(), { changedTouches: [{ identifier: 1 }] });
  scrollTo(200);
  // A second finger, on another part of the screen, is lifted: the row's is still down.
  fireEvent.touchEnd(window, { changedTouches: [{ identifier: 2 }] });
  act(() => vi.advanceTimersByTime(2 * RETURN_AFTER_MS));
  expect(scroller().scrollLeft).toBe(200);

  // The row's finger is lifted while the other one stays on the screen: the 5 s start.
  fireEvent.touchEnd(window, { changedTouches: [{ identifier: 1 }] });
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS + RETURN_MS + 50));
  expect(scroller().scrollLeft).toBe(0);
});

test("a finger held through a block change still lets the row go when it is lifted", () => {
  const { rerender } = render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  fireEvent.touchStart(scroller(), { changedTouches: [{ identifier: 1 }] });
  rerender(<NextBlocks rows={rows(4)} stepIndex={3} />);
  scrollTo(150);
  fireEvent.touchEnd(window, { changedTouches: [{ identifier: 1 }] });
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS + RETURN_MS + 50));
  expect(scroller().scrollLeft).toBe(0);
});

test("with remove animations the row jumps back", () => {
  reducedMotion = true;
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  scrollTo(200);
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS));
  expect(scroller().scrollLeft).toBe(0);
});

test("a block change brings the row back at once, and the blocks slide one place left", () => {
  const { rerender } = render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  scrollTo(200);
  rerender(<NextBlocks rows={rows(4)} stepIndex={3} />);

  expect(scroller().scrollLeft).toBe(0);
  expect(animate).toHaveBeenCalledTimes(1);
  const [frames, timing] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
  // jsdom gives the block no width: the move is the gap alone here.
  expect(frames).toEqual([{ transform: "translateX(8px)" }, { transform: "none" }]);
  expect(timing).toEqual({ duration: RETURN_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
  // A second change stops the first slide before it starts its own.
  const first = animate.mock.results[0]?.value as { cancel: ReturnType<typeof vi.fn> };
  rerender(<NextBlocks rows={rows(5)} stepIndex={4} />);
  expect(first.cancel).toHaveBeenCalledTimes(1);
  expect(animate).toHaveBeenCalledTimes(2);
  // The 5 s of the earlier scroll no longer run.
  act(() => vi.advanceTimersByTime(RETURN_AFTER_MS + RETURN_MS));
  expect(scroller().scrollLeft).toBe(0);
});

test("with remove animations a block change does not slide", () => {
  reducedMotion = true;
  const { rerender } = render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  rerender(<NextBlocks rows={rows(4)} stepIndex={3} />);
  expect(animate).not.toHaveBeenCalled();
});

test("the scroll line and the cut-off edges follow the scroll", () => {
  render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  // Everything fits: no line (its room stays), no faded edge.
  expect(line().hasAttribute("data-shown")).toBe(false);
  expect(scroller().hasAttribute("data-right")).toBe(false);

  layOut(scroller());
  scrollTo(0);
  expect(line().hasAttribute("data-shown")).toBe(true);
  expect(scroller().hasAttribute("data-right")).toBe(true);
  expect(scroller().hasAttribute("data-left")).toBe(false);
  const bar = line().firstElementChild as HTMLElement;
  expect(bar.style.width).toBe("27.3%");
  expect(bar.style.left).toBe("0%");

  // At the far end: the bar at the end, only the left edge cut.
  scrollTo(1200 - 328);
  expect(scroller().hasAttribute("data-right")).toBe(false);
  expect(scroller().hasAttribute("data-left")).toBe(true);
  expect(bar.style.left).toBe("72.7%");
});

test("a skipped step stops the slide and measures the edges again, without a new slide", () => {
  const { rerender } = render(<NextBlocks rows={rows(3)} stepIndex={2} />);
  rerender(<NextBlocks rows={rows(4)} stepIndex={3} />);
  const first = animate.mock.results[0]?.value as { cancel: ReturnType<typeof vi.fn> };
  // Until the slide stops the row measures as nothing; stopping it lays the row out, so only a
  // measure after the stop sees the edges.
  first.cancel.mockImplementation(() => layOut(scroller()));
  expect(line().hasAttribute("data-shown")).toBe(false);
  // Two steps on at once: no slide, the first one stopped, the edges as they are now.
  rerender(<NextBlocks rows={rows(6)} stepIndex={5} />);
  expect(first.cancel).toHaveBeenCalledTimes(1);
  expect(animate).toHaveBeenCalledTimes(1);
  expect(line().hasAttribute("data-shown")).toBe(true);
  expect(scroller().hasAttribute("data-right")).toBe(true);
});
