import { expect, test } from "vitest";
import { categoryOf, categoryOfWorkout } from "./category";
import type { Block } from "./workout";
import type { ZoneId } from "./zones";

const zones = (seconds: Partial<Record<ZoneId, number>>): Record<ZoneId, number> => ({
  1: 0,
  2: 0,
  3: 0,
  4: 0,
  5: 0,
  6: 0,
  ...seconds,
});
const minutes = (count: number) => count * 60;

test("a workout that never leaves Z1 is Recovery", () => {
  expect(categoryOf(zones({ 1: minutes(40) }))).toBe(1);
  expect(categoryOf(zones({}))).toBe(1);
});

test("a ride with less than 5 % of its time above Z1 is Recovery", () => {
  // The ride seen on 17 Dec: Z1 7:18, Z2 0:03 (0.7 %).
  expect(categoryOf(zones({ 1: 438, 2: 3 }))).toBe(1);
  // An easy hour with two minutes of sprints (3.3 %).
  expect(categoryOf(zones({ 1: minutes(58), 6: minutes(2) }))).toBe(1);
});

test("5 % of the ride above Z1 is enough to leave Recovery, a second less is not", () => {
  // An easy hour with three 1-minute sprints: exactly 5 %.
  expect(categoryOf(zones({ 1: minutes(57), 6: minutes(3) }))).toBe(6);
  expect(categoryOf(zones({ 1: minutes(57) + 1, 6: minutes(3) - 1 }))).toBe(1);
  // 5 % of 20 s is 1 s; 5 % of 21 s is more than 1 s.
  expect(categoryOf(zones({ 1: 19, 2: 1 }))).toBe(2);
  expect(categoryOf(zones({ 1: 20, 2: 1 }))).toBe(1);
});

test("time in Z1 does not count: recoveries between efforts do not make a workout easier", () => {
  // 5 × 3 min in Z5 with 3 min in Z1 between them, and 20 min in Z1 around them.
  expect(categoryOf(zones({ 1: minutes(35), 5: minutes(15) }))).toBe(5);
});

test("the category is the highest zone with at least 30 % of the time above Z1", () => {
  // 30/30s: 10 min in Z6 and 15 min in Z2. Z6 holds 40 %.
  expect(categoryOf(zones({ 1: minutes(20), 2: minutes(15), 6: minutes(10) }))).toBe(6);
  // Over-unders: 24 min in Z4 and 8 min in Z5. Z5 holds 25 %, Z4 the rest.
  expect(categoryOf(zones({ 1: minutes(20), 4: minutes(24), 5: minutes(8) }))).toBe(4);
  // Endurance with a few sprints.
  expect(categoryOf(zones({ 2: minutes(80), 6: minutes(2) }))).toBe(2);
});

test("30 % is enough, a second less is not", () => {
  expect(categoryOf(zones({ 2: 700, 5: 300 }))).toBe(5);
  expect(categoryOf(zones({ 2: 701, 5: 299 }))).toBe(2);
  // 30 % of 10 s is 3 s; 30 % of 11 s is more than 3 s.
  expect(categoryOf(zones({ 3: 7, 4: 3 }))).toBe(4);
  expect(categoryOf(zones({ 3: 8, 4: 3 }))).toBe(3);
});

test("when no zone reaches 30 %, the zone with the most time decides, the higher of two equals", () => {
  expect(categoryOf(zones({ 2: 28, 3: 24, 4: 24, 5: 24 }))).toBe(2);
  expect(categoryOf(zones({ 2: 25, 3: 25, 4: 25, 5: 25 }))).toBe(5);
  expect(categoryOf(zones({ 2: 20, 3: 20, 4: 20, 5: 20, 6: 20 }))).toBe(6);
});

test("a planned workout gets its category from the zones of its blocks at the FTP", () => {
  const steady = (watts: number, seconds: number): Block => ({
    type: "steady",
    power: watts / 205,
    seconds,
  });
  // 154 W is the last watt of Z2 at 205 W, 155 W the first of Z3.
  expect(categoryOfWorkout([steady(100, 600), steady(154, 3600)], 205)).toBe(2);
  expect(categoryOfWorkout([steady(100, 600), steady(155, 3600)], 205)).toBe(3);
  expect(categoryOfWorkout([steady(100, 600)], 205)).toBe(1);
  // The Recovery rule applies to planned workouts too: 30 s of 630 s (4.8 %) above Z1 is
  // Recovery, 40 s of 640 s (6.3 %) is not.
  expect(categoryOfWorkout([steady(100, 600), steady(154, 30)], 205)).toBe(1);
  expect(categoryOfWorkout([steady(100, 600), steady(154, 40)], 205)).toBe(2);
});
