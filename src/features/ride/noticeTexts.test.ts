import { expect, test } from "vitest";
import { expand, type Block } from "../../domain/workout";
import { planTexts, targetTexts } from "./noticeTexts";
import { choiceTarget } from "./rideChoices";
import { freeTarget } from "./freeStart";

const FTP = 205;

const blocks: Block[] = [
  { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
  { type: "steady", power: 0.83, seconds: 480 },
  {
    type: "intervals",
    repeats: 2,
    steps: [
      { power: 0.92, seconds: 720 },
      { power: 0.5, seconds: 240 },
    ],
  },
  { type: "cool-down", from: 0.6, to: 0.4, seconds: 300 },
];

test("a plan's lines name the block, the round, the zone and the watts, as board 15 does", () => {
  const texts = planTexts("Sweet Spot 3×12", expand(blocks, FTP), blocks, FTP);
  expect(texts.title).toBe("Sweet Spot 3×12");
  expect(texts.steps.map((step) => step.line)).toEqual([
    "Block 1 of 4 · Warm-up · 92→154 W",
    "Block 2 of 4 · Tempo · 170 W",
    "Block 3 of 4 · round 1 of 2 · Threshold · 189 W",
    "Block 3 of 4 · round 1 of 2 · Recovery · 103 W",
    "Block 3 of 4 · round 2 of 2 · Threshold · 189 W",
    "Block 3 of 4 · round 2 of 2 · Recovery · 103 W",
    "Block 4 of 4 · Cool-down · 123→82 W",
  ]);
});

test("the warning names what comes, how long and at what power", () => {
  const { steps } = planTexts("Sweet Spot", expand(blocks, FTP), blocks, FTP);
  expect(steps[3]).toMatchObject({
    alertTitle: "Recovery in 5 s",
    alertText: "Next block: 4:00 at 103 W",
  });
  expect(steps[6]).toMatchObject({
    alertTitle: "Cool-down in 5 s",
    alertText: "Next block: 5:00 at 123→82 W",
  });
});

test("a free ride's line is the zone and the watts it goes to", () => {
  expect(targetTexts({ watts: 170, label: "Z3" }, FTP)).toEqual({ line: "Tempo · 170 W" });
  const change = choiceTarget(4, 120, FTP).target;
  expect(change.toWatts).toBeGreaterThan(change.watts);
  expect(targetTexts(change, FTP)).toEqual({ line: `Threshold · ${change.toWatts} W` });
});

test("a free ride's ramps have their name, and say what they hold once they ended", () => {
  expect(targetTexts(freeTarget("warm-up", FTP), FTP)).toEqual({
    line: "Warm-up · 92→154 W",
    held: "Warm-up done · holding 154 W",
  });
  expect(targetTexts(choiceTarget("cool-down", 120, FTP).target, FTP)).toEqual({
    line: "Cool-down · 120→82 W",
    held: "Cool-down done · holding 82 W",
  });
  // Already at the cool-down's end: no ramp, so nothing to name one by.
  expect(targetTexts({ watts: 80, label: "cool-down" }, FTP)).toEqual({ line: "Recovery · 80 W" });
});
