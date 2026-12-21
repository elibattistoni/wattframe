import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readBlock, totalSeconds } from "./workout";
import { parseZwo, zwoSizeProblem, ZWO_BYTES_MAX, type ZwoResult } from "./zwo";

const folder = join(process.cwd(), "fixtures", "zwo");
const fixture = (path: string) => readFileSync(join(folder, path), "utf8");

const imported = (path: string) => {
  const result = parseZwo(fixture(`imported/${path}`), path);
  if (!result.ok) throw new Error(`${path} was rejected: ${result.reason}`);
  return result.workout;
};

const reason = (result: ZwoResult) => (result.ok ? null : result.reason);
const rejected = (path: string) => reason(parseZwo(fixture(`rejected/${path}`), path));

/** A file with these blocks inside `<workout>`. */
const file = (blocks: string, head = "") =>
  `<workout_file>${head}<workout>${blocks}</workout></workout_file>`;

test("the canvas's Sweet Spot 3×12 imports as its four kinds of blocks", () => {
  const workout = imported("sweet-spot-3x12.zwo");
  expect(workout.name).toBe("Sweet Spot 3×12");
  expect(workout.blocks).toEqual([
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
    {
      type: "intervals",
      steps: [
        { power: 0.92, seconds: 720 },
        { power: 0.5, seconds: 240 },
      ],
      repeats: 3,
    },
    { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
  ]);
  expect(totalSeconds(workout.blocks)).toBe(66 * 60);
});

test("every block the import reads, with durations kept to the second", () => {
  const workout = imported("every-block.zwo");
  // Spaces and line breaks in the name are one space; the ends are trimmed.
  expect(workout.name).toBe("Every block");
  expect(workout.blocks).toEqual([
    { type: "steady", power: 0.6, seconds: 433 },
    // A warm-up keeps its type even when it goes down, like one built in the Builder.
    { type: "warm-up", from: 0.5, to: 0.4, seconds: 300 },
    { type: "warm-up", from: 0.6, to: 0.9, seconds: 120 },
    { type: "cool-down", from: 0.9, to: 0.6, seconds: 120 },
    { type: "steady", power: 0.7, seconds: 60 },
    {
      type: "intervals",
      steps: [
        { power: 1.5, seconds: 17 },
        { power: 0, seconds: 43 },
      ],
      repeats: 4,
    },
    // A cool-down goes from PowerLow to PowerHigh, even upwards.
    { type: "cool-down", from: 0.4, to: 0.65, seconds: 10800 },
  ]);
  // What the import brings in, the files of the app accept.
  expect(workout.blocks.every(readBlock)).toBe(true);
});

test("a file without a name is named after the file", () => {
  const workout = imported("no-name.zwo");
  expect(workout.name).toBe("no-name");
  expect(workout.blocks).toEqual([{ type: "steady", power: 0.7, seconds: 1200 }]);
  expect(parseZwo(file('<SteadyState Duration="60" Power="0.5"/>'), ".zwo")).toMatchObject({
    ok: true,
    workout: { name: "Imported workout" },
  });
});

test("a long name is cut to 60 characters", () => {
  const long = "Ü".repeat(70);
  const result = parseZwo(
    file('<SteadyState Duration="60" Power="0.5"/>', `<name>${long}</name>`),
    "x.zwo",
  );
  expect(result).toMatchObject({ ok: true, workout: { name: "Ü".repeat(60) } });
});

test.each([
  ["entities.zwo", "It declares a document type or entities, which WattFrame doesn't accept."],
  ["free-ride.zwo", "Block 2 is a free ride block, which has no power target."],
  ["max-effort.zwo", "Block 1 is a max effort block, which has no power target."],
  ["power-too-high.zwo", "Block 1 asks for 170% of FTP; the most is 150%."],
  ["no-power.zwo", "Block 1 has no power target."],
  ["too-short.zwo", "Block 1 lasts 0:20; blocks last 0:30 to 3:00:00."],
  ["part-second.zwo", "Block 1 lasts part of a second."],
  ["ramped-intervals.zwo", "Block 1 has a “PowerOnLow” setting, which WattFrame doesn't support."],
  ["running.zwo", "It isn't a cycling workout."],
  ["distance.zwo", "Its blocks are measured in distance, not time."],
  ["ftp-override.zwo", "It has a “ftpOverride” setting, which WattFrame doesn't support."],
  ["too-long.zwo", "It lasts more than 24 hours."],
  ["broken.zwo", "It isn't a .zwo workout file WattFrame can read."],
  ["no-blocks.zwo", "It holds no blocks."],
  ["not-a-workout.zwo", "It isn't a .zwo workout file."],
])("%s is rejected: %s", (...[path, why]: [string, string]) => {
  expect(rejected(path)).toBe(why);
});

test("blocks and their settings that are not read are rejected, not dropped", () => {
  expect(reason(parseZwo(file('<SolidState Duration="60" Power="0.5"/>'), "x.zwo"))).toBe(
    "Block 1 is a “SolidState” block, which WattFrame doesn't support.",
  );
  expect(
    reason(parseZwo(file('<SteadyState Duration="60" Power="0.5"><gear/></SteadyState>'), "x")),
  ).toBe("Block 1 holds a “gear”, which WattFrame doesn't support.");
  expect(reason(parseZwo(file('<SteadyState Duration="60" Power="-0.5"/>'), "x"))).toBe(
    `Block 1 has Power="-0.5", which WattFrame can't read.`,
  );
  expect(reason(parseZwo(file('<SteadyState Duration="1e3" Power="0.5"/>'), "x"))).toBe(
    `Block 1 has Duration="1e3", which WattFrame can't read.`,
  );
});

test("intervals keep the limits of the Builder", () => {
  const intervals = (repeat: number, on: number, off: number) =>
    reason(
      parseZwo(
        file(
          `<IntervalsT Repeat="${repeat}" OnDuration="${on}" OffDuration="${off}" OnPower="1" OffPower="0.5"/>`,
        ),
        "x",
      ),
    );
  expect(intervals(50, 15, 15)).toBeNull();
  expect(intervals(51, 15, 15)).toBe("Block 1 repeats 51 times; intervals have 1 to 50 rounds.");
  expect(intervals(0, 15, 15)).toBe("Block 1 repeats 0 times; intervals have 1 to 50 rounds.");
  expect(intervals(3, 10, 15)).toBe("Block 1 lasts 0:10; work and recovery last 0:15 to 60:00.");
  expect(intervals(2, 3600, 3600)).toBe(
    "Block 1 lasts more than 3 hours; a block lasts at most 3:00:00.",
  );
});

test("an import holds at most 100 blocks and 2,000 steps", () => {
  const steady = '<SteadyState Duration="30" Power="0.5"/>';
  expect(reason(parseZwo(file(steady.repeat(100)), "x"))).toBeNull();
  expect(reason(parseZwo(file(steady.repeat(101)), "x"))).toBe("It has more than 100 blocks.");
  // 21 blocks of 50 rounds are 2,100 steps, in 21 × 25 minutes.
  const rounds =
    '<IntervalsT Repeat="50" OnDuration="15" OffDuration="15" OnPower="1" OffPower="0.5"/>';
  expect(reason(parseZwo(file(rounds.repeat(20)), "x"))).toBeNull();
  expect(reason(parseZwo(file(rounds.repeat(21)), "x"))).toBe("It has more than 2,000 steps.");
});

test("a file over 1 MB is not read", () => {
  expect(zwoSizeProblem(ZWO_BYTES_MAX)).toBeNull();
  expect(zwoSizeProblem(ZWO_BYTES_MAX + 1)).toBe("The file is larger than 1 MB.");
});

test("elements from another format, and settings on the workout itself, are rejected", () => {
  const steady = '<SteadyState Duration="60" Power="0.5"/>';
  expect(
    reason(
      parseZwo(`<workout_file xmlns="urn:other"><workout>${steady}</workout></workout_file>`, "x"),
    ),
  ).toBe("It has a “workout_file” element from another format.");
  expect(
    reason(parseZwo(file(`<o:SteadyState xmlns:o="urn:other" Duration="60" Power="0.5"/>`), "x")),
  ).toBe("It has a “o:SteadyState” element from another format.");
  expect(
    reason(parseZwo(`<workout_file units="km"><workout>${steady}</workout></workout_file>`, "x")),
  ).toBe("It has a “units” setting, which WattFrame doesn't support.");
  expect(
    reason(parseZwo(`<workout_file><workout scale="2">${steady}</workout></workout_file>`, "x")),
  ).toBe("It has a “scale” setting, which WattFrame doesn't support.");
  expect(reason(parseZwo(file(steady, "<sportType>bike<x/></sportType>"), "x"))).toBe(
    "Its “sportType” setting isn't plain text.",
  );
  expect(reason(parseZwo(file(steady, "<sportType>bike</sportType>"), "x"))).toBeNull();
});

test("a setting given twice in two spellings is rejected", () => {
  expect(reason(parseZwo(file('<SteadyState Duration="60" Power="0.5" power="1.4"/>'), "x"))).toBe(
    "Block 1 gives power twice.",
  );
});

test("durations and rounds are whole as written, not once converted", () => {
  const steady = (duration: string) =>
    reason(parseZwo(file(`<SteadyState Duration="${duration}" Power="0.5"/>`), "x"));
  expect(steady("60.000000000000001")).toBe("Block 1 lasts part of a second.");
  expect(steady("600.000")).toBeNull();
  expect(
    reason(
      parseZwo(
        file(
          '<IntervalsT Repeat="3.0000000000000001" OnDuration="60" OffDuration="60" OnPower="1" OffPower="0.5"/>',
        ),
        "x",
      ),
    ),
  ).toBe("Block 1 repeats part of a round.");
});

test("text from the file is shown and kept short", () => {
  const long = "9".repeat(200_000);
  expect(reason(parseZwo(file(`<SteadyState Duration="60" Power="${long}x"/>`), "x"))).toBe(
    `Block 1 has Power="${"9".repeat(20)}…", which WattFrame can't read.`,
  );
  const name = `<name>${"Ü".repeat(200_000)}</name>`;
  expect(parseZwo(file('<SteadyState Duration="60" Power="0.5"/>', name), "x")).toMatchObject({
    ok: true,
    workout: { name: "Ü".repeat(60) },
  });
});

test("a number too large to hold is unreadable, not Infinity", () => {
  const huge = "9".repeat(400);
  expect(reason(parseZwo(file(`<SteadyState Duration="${huge}" Power="0.5"/>`), "x"))).toBe(
    `Block 1 has Duration="${"9".repeat(20)}…", which WattFrame can't read.`,
  );
  expect(reason(parseZwo(file(`<SteadyState Duration="60" Power="${huge}"/>`), "x"))).toBe(
    `Block 1 has Power="${"9".repeat(20)}…", which WattFrame can't read.`,
  );
});
