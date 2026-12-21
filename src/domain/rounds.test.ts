import { expect, test } from "vitest";
import type { RecordedStep } from "../platform/engine";
import { stepPlaces } from "./rounds";
import { expand, type Block } from "./workout";

/** The steps as the engine records them, from what the interface sent. */
const recorded = (blocks: readonly Block[]): RecordedStep[] =>
  expand(blocks, 200).map((step, index) => ({
    index,
    startMs: step.start * 1000,
    durationMs: step.duration * 1000,
    startW: step.watts,
    endW: step.toWatts ?? step.watts,
    label: String(step.block),
  }));

const rounds = (steps: readonly RecordedStep[], blocks: readonly Block[] | null) =>
  stepPlaces(steps, blocks).map(({ round, first }) =>
    round ? `${round.number}/${round.of}${first ? " first" : ""}` : null,
  );

const step = (power: number, seconds: number) => ({ power, seconds });
const workout: Block[] = [
  { type: "steady", power: 0.5, seconds: 600 },
  {
    type: "intervals",
    steps: [step(1.1, 60), step(0.95, 120), step(0.5, 120)],
    repeats: 4,
  },
  { type: "steady", power: 0.5, seconds: 300 },
];

test("steps in rounds of three, with and without the kept workout", () => {
  const steps = recorded(workout);
  const expected = [
    null,
    ...[1, 2, 3, 4].flatMap((round) => [`${round}/4 first`, `${round}/4`, `${round}/4`]),
    null,
  ];
  expect(rounds(steps, workout)).toEqual(expected);
  expect(rounds(steps, null)).toEqual(expected);
  expect(stepPlaces(steps, null).map(({ block }) => block)).toEqual([
    0,
    ...Array.from({ length: 12 }, () => 1),
    2,
  ]);
});

test("a damaged recording that lost steps keeps the others in their rounds", () => {
  const steps = recorded(workout);
  // Without the first round's second step, the next round still starts where it did.
  expect(
    rounds(
      steps.filter(({ index }) => index !== 2),
      workout,
    ).slice(1, 5),
  ).toEqual(["1/4 first", "1/4", "2/4 first", "2/4"]);
  // The last round lost: there were still four.
  expect(rounds(steps.slice(0, 10), workout).at(-1)).toBe("3/4");
  // One step left of the block.
  expect(rounds(steps.slice(5, 6), workout)).toEqual(["2/4"]);
});

test("a step whose damaged index is outside its block is in no round", () => {
  const steps = recorded(workout);
  // The block's steps are 1 to 12 in the workout.
  const last = (index: number) =>
    rounds([...steps.slice(1, 12), { ...(steps[12] as RecordedStep), index }], workout).slice(-2);
  expect(last(12)).toEqual(["4/4", "4/4"]);
  expect(last(13)).toEqual(["4/4", null]);
  expect(last(0)).toEqual(["4/4", null]);
});

test("without the kept workout there are never more than 50 rounds", () => {
  const pair = [step(1.1, 15), step(0.5, 15)];
  const blocks: Block[] = [{ type: "intervals", steps: [...pair, ...pair, ...pair], repeats: 50 }];
  // 300 steps that repeat every two: rounds of two would be 150, rounds of six are 50.
  expect(rounds(recorded(blocks), null).at(-1)).toBe("50/50");
});
