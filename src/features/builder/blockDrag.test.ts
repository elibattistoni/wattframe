import { expect, test } from "vitest";
import { moveBlock } from "../../domain/moveBlock";
import { dragLayout, edgeSpeed } from "./blockDrag";

const WORKOUT = [600, 300, 480, 60, 900];
const total = WORKOUT.reduce((sum, each) => sum + each, 0);

test("a block that was not moved lands where it was, and nothing slides", () => {
  WORKOUT.forEach((_, index) => {
    const { place, starts, lifted } = dragLayout(WORKOUT, index, 0);
    expect(place).toBe(index);
    expect(starts).toEqual([0, 600, 900, 1380, 1440]);
    expect(lifted).toBe(starts[index]);
  });
});

test("it lands in the place whose centre is nearest, and the others make room", () => {
  // Block 2 (300 s) from 600: the next place starts at 1080, halfway is 240 s on.
  expect(dragLayout(WORKOUT, 1, 239).place).toBe(1);
  const later = dragLayout(WORKOUT, 1, 241);
  expect(later.place).toBe(2);
  expect(later.starts).toEqual([0, 1080, 600, 1380, 1440]);
  expect(later.lifted).toBe(841);

  const earlier = dragLayout(WORKOUT, 1, -301);
  expect(earlier.place).toBe(0);
  expect(earlier.starts).toEqual([300, 0, 900, 1380, 1440]);
});

test("it stops at the ends of the workout", () => {
  expect(dragLayout(WORKOUT, 2, -99999)).toMatchObject({ place: 0, lifted: 0 });
  expect(dragLayout(WORKOUT, 2, 99999)).toMatchObject({ place: 4, lifted: total - 480 });
});

test("what is drawn is the order the drop writes, from every place to every place", () => {
  WORKOUT.forEach((_, from) => {
    for (let shift = -total; shift <= total; shift += 30) {
      const { place, starts } = dragLayout(WORKOUT, from, shift);
      let start = 0;
      for (const at of moveBlock([0, 1, 2, 3, 4], from, place)) {
        expect(starts[at]).toBe(start);
        start += WORKOUT[at] as number;
      }
    }
  });
});

test("the graph scrolls near its edges, 1 to 6 px a frame, faster nearer the edge", () => {
  expect(edgeSpeed(200, 40, 340)).toBe(0);
  expect(edgeSpeed(304, 40, 340)).toBe(0);
  expect(edgeSpeed(322, 40, 340)).toBe(3.5);
  expect(edgeSpeed(340, 40, 340)).toBe(6);
  expect(edgeSpeed(500, 40, 340)).toBe(6);
  expect(edgeSpeed(76, 40, 340)).toBe(0);
  expect(edgeSpeed(58, 40, 340)).toBe(-3.5);
  expect(edgeSpeed(0, 40, 340)).toBe(-6);
});
