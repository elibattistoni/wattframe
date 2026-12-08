import { expect, test } from "vitest";
import type { Block } from "./workout";
import { cleanWorkoutName, cutWorkoutName, suggestName, WORKOUT_NAME_MAX } from "./workoutName";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});

test("the suggested name is the longest block of the category's zone", () => {
  expect(suggestName([steady(100, 600), steady(135, 3600), steady(100, 300)], 205)).toBe(
    "60′ Endurance",
  );
  expect(suggestName([steady(100, 2400)], 205)).toBe("40′ Recovery");
  // Two blocks in Z4: the longer one names the workout.
  expect(
    suggestName([steady(200, 600), steady(100, 300), steady(200, 1200), steady(100, 300)], 205),
  ).toBe("20′ Threshold");
});

test("a main block with seconds is written as minutes and seconds", () => {
  expect(suggestName([steady(170, 450)], 205)).toBe("7:30 Tempo");
  expect(suggestName([steady(260, 30)], 205)).toBe("0:30 Anaerobic");
  expect(suggestName([steady(135, 5400)], 205)).toBe("90′ Endurance");
});

test("a typed name is trimmed; nothing but spaces is no name", () => {
  expect(cleanWorkoutName("  Sunday long ride ")).toBe("Sunday long ride");
  expect(cleanWorkoutName("   ")).toBeNull();
  expect(cleanWorkoutName("")).toBeNull();
});

test("a name is cut at 60 characters as a reader counts them, never inside an emoji", () => {
  const long = "a".repeat(WORKOUT_NAME_MAX - 1) + "🚴‍♀️" + "tail";
  expect(cutWorkoutName(long)).toBe("a".repeat(WORKOUT_NAME_MAX - 1) + "🚴‍♀️");
  // Cut first, then trimmed again: a space that ends up last is not kept.
  expect(cleanWorkoutName("a".repeat(WORKOUT_NAME_MAX - 1) + " b")).toBe(
    "a".repeat(WORKOUT_NAME_MAX - 1),
  );
});
