import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  sameBlocks,
  stepCount,
  stepDown,
  stepUp,
  samePlan,
  withFtp,
  clampDuration,
  clampWatts,
  expand,
  formatDuration,
  readBlock,
  maxWatts,
  parseDuration,
  percentOfFtp,
  powerOf,
  totalSeconds,
  wattsOf,
  zoneOfWatts,
  zoneStartWatts,
  type Block,
  type Step,
} from "./workout";

/** Whether a value read from a file is a block the app can use. */
const isBlock = (value: unknown) => readBlock(value) !== null;

interface Fixture {
  description: string;
  blocks: unknown[];
  expanded: { ftp: number; steps: Step[] }[];
}

// The tests run from the project folder.
const folder = join(process.cwd(), "fixtures", "workouts");
const fixtures = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .map((name) => [name, JSON.parse(readFileSync(join(folder, name), "utf8")) as Fixture] as const);

test("there are fixtures to check", () => {
  expect(fixtures.length).toBeGreaterThan(1);
});

test.each(fixtures)(
  "fixture %s: its blocks are valid and expand to its steps",
  (_name, fixture) => {
    expect(fixture.blocks.every(isBlock)).toBe(true);
    expect(fixture.expanded.length).toBeGreaterThan(0);
    for (const { ftp, steps } of fixture.expanded) {
      expect(expand(fixture.blocks as Block[], ftp)).toEqual(steps);
    }
  },
);

test("watts typed at an FTP come back as the same watts at that FTP", () => {
  for (const ftp of [50, 163, 205, 333, 600]) {
    for (let watts = 0; watts <= maxWatts(ftp); watts += 1) {
      expect(wattsOf(powerOf(watts, ftp), ftp)).toBe(watts);
    }
  }
});

test("the highest target is 150% of the FTP, in whole watts, and it is a valid block", () => {
  expect(maxWatts(205)).toBe(307);
  expect(maxWatts(200)).toBe(300);
  expect(isBlock({ type: "steady", power: powerOf(maxWatts(205), 205), seconds: 30 })).toBe(true);
  expect(clampWatts(999, 205)).toBe(307);
  expect(clampWatts(-5, 205)).toBe(0);
});

test("the zone follows the watts, with the limits of the zone list", () => {
  expect(zoneOfWatts(0, 205).id).toBe(1);
  expect(zoneOfWatts(113, 205).id).toBe(1);
  expect(zoneOfWatts(114, 205).id).toBe(2);
  expect(zoneOfWatts(154, 205).id).toBe(2);
  expect(zoneOfWatts(155, 205).id).toBe(3);
  expect(zoneOfWatts(246, 205).id).toBe(5);
  expect(zoneOfWatts(247, 205).id).toBe(6);
  expect(zoneOfWatts(307, 205).id).toBe(6);
  expect(percentOfFtp(155, 205)).toBe(76);
});

test("a new block starts inside its zone, on a multiple of 5 W where there is one", () => {
  expect([1, 2, 3, 4, 5, 6].map((zone) => zoneStartWatts(zone as 1, 205))).toEqual([
    105, 135, 170, 200, 230, 265,
  ]);
  for (const ftp of [50, 51, 163, 205, 600]) {
    for (const zone of [1, 2, 3, 4, 5, 6] as const) {
      const watts = zoneStartWatts(zone, ftp);
      expect(zoneOfWatts(watts, ftp).id).toBe(zone);
      expect(watts).toBeLessThanOrEqual(maxWatts(ftp));
    }
  }
});

test("durations are written as minutes and seconds, with hours from 60 minutes on", () => {
  expect(formatDuration(30)).toBe("0:30");
  expect(formatDuration(600)).toBe("10:00");
  expect(formatDuration(3570)).toBe("59:30");
  expect(formatDuration(3900)).toBe("1:05:00");
  expect(formatDuration(10800)).toBe("3:00:00");
});

test("a typed duration is read as minutes, minutes and seconds, or hours", () => {
  expect(parseDuration("45")).toBe(2700);
  expect(parseDuration(" 7:30 ")).toBe(450);
  expect(parseDuration("7.30")).toBe(450);
  expect(parseDuration("7,30")).toBe(450);
  expect(parseDuration("1:05:00")).toBe(3900);
  expect(parseDuration("0:30")).toBe(30);
  for (const text of ["", "abc", "7:75", "1:2:3:4", "-5", "7:", "1e3", "1:99:00"]) {
    expect(parseDuration(text)).toBeNull();
  }
});

test("a duration is kept on steps of 30 s, from 30 s to 3 hours", () => {
  expect(clampDuration(0)).toBe(30);
  expect(clampDuration(44)).toBe(30);
  expect(clampDuration(45)).toBe(60);
  expect(clampDuration(600)).toBe(600);
  expect(clampDuration(99999)).toBe(10800);
});

test("the total is the sum of the blocks", () => {
  expect(totalSeconds([])).toBe(0);
  expect(
    totalSeconds([
      { type: "steady", power: 0.5, seconds: 600 },
      { type: "steady", power: 1, seconds: 90 },
    ]),
  ).toBe(690);
});

test.each([
  ["nothing", null],
  ["another type", { type: "ramp", power: 0.5, seconds: 600 }],
  ["no power", { type: "steady", seconds: 600 }],
  ["a power above the limit", { type: "steady", power: 1.51, seconds: 600 }],
  ["a negative power", { type: "steady", power: -0.1, seconds: 600 }],
  ["a power that is not a number", { type: "steady", power: Number.NaN, seconds: 600 }],
  ["a duration in part of a second", { type: "steady", power: 0.5, seconds: 45.5 }],
  ["a duration that is too short", { type: "steady", power: 0.5, seconds: 29 }],
  ["no duration", { type: "steady", power: 0.5, seconds: 0 }],
  ["a duration that is too long", { type: "steady", power: 0.5, seconds: 10830 }],
])("a block with %s is not valid", (_what, value) => {
  expect(isBlock(value)).toBe(false);
});

test("two lists hold the same blocks only if every block and the order match", () => {
  const a = { type: "steady", power: 0.5, seconds: 600 } as const;
  const b = { type: "steady", power: 0.75, seconds: 600 } as const;
  expect(sameBlocks([a, b], [{ ...a }, { ...b }])).toBe(true);
  expect(sameBlocks([], [])).toBe(true);
  expect(sameBlocks([a, b], [b, a])).toBe(false);
  expect(sameBlocks([a], [a, b])).toBe(false);
  expect(sameBlocks([a], [{ ...a, seconds: 630 }])).toBe(false);
});

test("the same workout to ride is the same blocks at the same FTP", () => {
  const blocks: Block[] = [{ type: "steady", power: 0.5, seconds: 600 }];
  const copy: Block[] = [{ type: "steady", power: 0.5, seconds: 600 }];
  expect(samePlan({ blocks }, { blocks: copy })).toBe(true);
  expect(samePlan({ blocks, ftp: 220 }, { blocks: copy, ftp: 220 })).toBe(true);
  // A custom FTP equal to the Profile's is still not following the Profile.
  expect(samePlan({ blocks, ftp: 205 }, { blocks: copy })).toBe(false);
  expect(samePlan({ blocks, ftp: 220 }, { blocks: copy, ftp: 221 })).toBe(false);
  expect(samePlan({ blocks }, { blocks: [] })).toBe(false);
});

test("withFtp gives a copy its own FTP, or takes it away", () => {
  const plan = { blocks: [], ftp: 220, name: "kept" };
  expect(withFtp(plan, 230)).toEqual({ blocks: [], ftp: 230, name: "kept" });
  const following = withFtp(plan, undefined);
  expect(following).toEqual({ blocks: [], name: "kept" });
  expect(following).not.toHaveProperty("ftp");
  expect(plan.ftp).toBe(220);
});

test("a stepper moves an imported duration to the next multiple of its step", () => {
  // 7:13 goes down to 7:00 and up to 7:30; a duration on a step moves a whole step.
  expect(stepDown(433, 30)).toBe(420);
  expect(stepUp(433, 30)).toBe(450);
  expect(stepDown(420, 30)).toBe(390);
  expect(stepUp(420, 30)).toBe(450);
  // Inside intervals: 0:17 goes to 0:15 or 0:30.
  expect(stepDown(17, 15)).toBe(15);
  expect(stepUp(17, 15)).toBe(30);
  // The limits are on the steps, so a step never leaves them: 0:31 down is 0:30.
  expect(stepDown(31, 30)).toBe(30);
  expect(stepUp(10790, 30)).toBe(10800);
});

test("a round of two steps gives two steps, any other block one", () => {
  expect(stepCount({ type: "steady", power: 0.5, seconds: 60 })).toBe(1);
  expect(stepCount({ type: "warm-up", from: 0.4, to: 0.7, seconds: 60 })).toBe(1);
  expect(
    stepCount({
      type: "intervals",
      steps: [
        { power: 1, seconds: 60 },
        { power: 0.5, seconds: 60 },
      ],
      repeats: 5,
    }),
  ).toBe(10);
});
