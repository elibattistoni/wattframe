import { expect, test } from "vitest";
import { powerOf, RAMP_DEFAULT, type Block, type IntervalsBlock } from "./workout";
import { cleanWorkoutName, cutWorkoutName, suggestName, WORKOUT_NAME_MAX } from "./workoutName";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});

const intervals = (
  work: [watts: number, seconds: number],
  recovery: [watts: number, seconds: number],
  repeats: number,
): IntervalsBlock => ({
  type: "intervals",
  steps: [
    { power: powerOf(work[0], 205), seconds: work[1] },
    { power: powerOf(recovery[0], 205), seconds: recovery[1] },
  ],
  repeats,
});
const sweetSpot: Block[] = [
  { type: "warm-up", ...RAMP_DEFAULT["warm-up"], seconds: 600 },
  intervals([189, 720], [103, 240], 3),
  { type: "cool-down", ...RAMP_DEFAULT["cool-down"], seconds: 480 },
];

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

test("the suggested name comes from the intervals block with the most work time", () => {
  expect(suggestName(sweetSpot, 205)).toBe("3×12′ Threshold");
  // 5 × 3:00 = 15 minutes of work beats 8 × 0:45 = 6 minutes, whatever the zones.
  const two = [intervals([300, 45], [100, 75], 8), intervals([230, 180], [100, 180], 5)];
  expect(suggestName(two, 205)).toBe("5×3′ VO2max");
  // An intervals block is the main block even next to a longer steady block.
  expect(suggestName([steady(150, 3600), intervals([300, 45], [100, 75], 8)], 205)).toBe(
    "8×0:45 Anaerobic",
  );
  // As much work twice: the first block names the workout.
  const tie = [intervals([230, 60], [100, 60], 4), intervals([189, 120], [100, 60], 2)];
  expect(suggestName(tie, 205)).toBe("4×1′ VO2max");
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

test("the work of a round is its hardest step, wherever it is", () => {
  const steps = [
    { power: powerOf(135, 205), seconds: 60 },
    { power: powerOf(190, 205), seconds: 120 },
    { power: powerOf(105, 205), seconds: 180 },
  ];
  expect(suggestName([{ type: "intervals", steps, repeats: 4 }], 205)).toBe("4×2′ Threshold");
  // Two steps as hard: the first of them.
  const twice = [...steps, { power: powerOf(190, 205), seconds: 300 }];
  expect(suggestName([{ type: "intervals", steps: twice, repeats: 4 }], 205)).toBe(
    "4×2′ Threshold",
  );
});
