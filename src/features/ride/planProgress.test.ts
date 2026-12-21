import { expect, test } from "vitest";
import { expand, type Block } from "../../domain/workout";
import type { RecordedStep } from "../../platform/engine";
import {
  planPlace,
  planRows,
  rowDetail,
  secondsLeft,
  stepProgress,
  workoutLeftMs,
  zoneLabel,
} from "./planProgress";

// The board's workout at 210 W: a warm-up, 3 × (12:00 at 189 W, 4:00 at 103 W), a cool-down.
const FTP = 210;
const BLOCKS: Block[] = [
  { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
  {
    type: "intervals",
    steps: [
      { power: 0.9, seconds: 720 },
      { power: 0.49, seconds: 240 },
    ],
    repeats: 3,
  },
  { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
];

/** The steps as the engine records them, from what the interface sent. */
function recorded(blocks: readonly Block[], ftp: number): RecordedStep[] {
  return expand(blocks, ftp).map((step, index) => ({
    index,
    startMs: step.start * 1000,
    durationMs: step.duration * 1000,
    startW: step.watts,
    endW: step.toWatts ?? step.watts,
    label: String(step.block),
  }));
}

test("every step is a row; the work of a round says which round", () => {
  const rows = planRows(recorded(BLOCKS, FTP), BLOCKS, FTP);
  expect(rows.map((row) => [row.seconds, row.name, row.round])).toEqual([
    [600, "Warm-up", null],
    [720, "189 W", { number: 1, of: 3 }],
    [240, "103 W", null],
    [720, "189 W", { number: 2, of: 3 }],
    [240, "103 W", null],
    [720, "189 W", { number: 3, of: 3 }],
    [240, "103 W", null],
    [480, "Cool-down", null],
  ]);
  // 189 W is 90 % of 210 W: the top of Z3.
  expect(rows[1]?.zones).toEqual({ start: 3, end: 3 });
  // A warm-up from Z1 (95 W) to Z2 (158 W).
  expect(rows[0]?.zones).toEqual({ start: 1, end: 2 });
});

test("without the blocks a ramp is named by its watts", () => {
  const rows = planRows(recorded(BLOCKS, FTP), null, FTP);
  expect(rows[0]?.name).toBe("95→158 W");
  expect(rows[7]?.name).toBe("137→84 W");
});

test("the place counts the Builder's blocks, and the round inside intervals", () => {
  const rows = planRows(recorded(BLOCKS, FTP), BLOCKS, FTP);
  expect(planPlace(rows, 0)).toBe("Block 1 of 3");
  expect(planPlace(rows, 3)).toBe("Block 2 of 3 · round 2 of 3");
  // A recovery belongs to its round.
  expect(planPlace(rows, 4)).toBe("Block 2 of 3 · round 2 of 3");
  expect(planPlace(rows, 7)).toBe("Block 3 of 3");
  expect(planPlace(rows, 8)).toBeNull();
});

test("two steady blocks in a row are two blocks, not a round", () => {
  const blocks: Block[] = [
    { type: "steady", power: 0.5, seconds: 60 },
    { type: "steady", power: 0.5, seconds: 60 },
  ];
  const rows = planRows(recorded(blocks, FTP), blocks, FTP);
  expect(rows.map((row) => row.round)).toEqual([null, null]);
  expect(planPlace(rows, 1)).toBe("Block 2 of 2");
});

test("progress, time left in the step and in the workout", () => {
  expect(stepProgress({ stepElapsedMs: 259_000, stepRemainingMs: 461_000 })).toBeCloseTo(0.36, 2);
  expect(stepProgress({ stepElapsedMs: 0, stepRemainingMs: null })).toBe(0);
  expect(secondsLeft(461_200)).toBe(462);
  expect(secondsLeft(null)).toBeNull();
  expect(workoutLeftMs({ totalMs: 3_960_000, workoutMs: 1_818_000 })).toBe(2_142_000);
  expect(workoutLeftMs({ totalMs: null, workoutMs: 5 })).toBeNull();
});

test("a label that is not a block index is a block of its own, never part of a round", () => {
  const steps = recorded(BLOCKS, FTP).slice(0, 2);
  const odd = [
    { ...(steps[0] as RecordedStep), label: "1" },
    { ...(steps[1] as RecordedStep), label: "Next" },
    { ...(steps[1] as RecordedStep), index: 2, label: "" },
  ];
  const rows = planRows(odd, null, FTP);
  expect(rows.map((row) => row.round)).toEqual([null, null, null]);
  expect(new Set(rows.map((row) => row.block)).size).toBe(3);
});

test("a saved warm-up keeps its name when both ends round to the same watts", () => {
  const blocks: Block[] = [{ type: "warm-up", from: 0.449, to: 0.45, seconds: 600 }];
  const rows = planRows(recorded(blocks, 205), blocks, 205);
  expect(rows[0]?.name).toBe("Warm-up");
});

test("each row knows where it starts, its watts, whether it is a ramp, and its labels", () => {
  const rows = planRows(recorded(BLOCKS, FTP), BLOCKS, FTP);
  expect(
    rows.map((row) => [row.startSeconds, row.watts, row.ramp, rowDetail(row), zoneLabel(row)]),
  ).toEqual([
    [0, { start: 95, end: 158 }, true, "Warm-up", "Z1→Z2"],
    [600, { start: 189, end: 189 }, false, "189 W · 1/3", "Z3"],
    [1320, { start: 103, end: 103 }, false, "103 W", "Z1"],
    [1560, { start: 189, end: 189 }, false, "189 W · 2/3", "Z3"],
    [2280, { start: 103, end: 103 }, false, "103 W", "Z1"],
    [2520, { start: 189, end: 189 }, false, "189 W · 3/3", "Z3"],
    [3240, { start: 103, end: 103 }, false, "103 W", "Z1"],
    [3480, { start: 137, end: 84 }, true, "Cool-down", "Z2→Z1"],
  ]);
});
