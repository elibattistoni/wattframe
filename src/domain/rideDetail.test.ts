import { expect, test } from "vitest";
import { recordedRide } from "../test/recordedRide";
import { CHART_POINTS, infoWithName, rideBlocks, rideDetail, rideSegments } from "./rideDetail";
import type { Block } from "./workout";

// FTP 200: Z1 to 110 W, Z2 to 150 W, Z3 to 180 W, Z4 to 210 W.
const FTP = 200;

test("the summary counts the seconds ridden only", () => {
  const ride = recordedRide(
    [
      { seconds: 10, watts: 100, heartRate: 110, cadence: 80 },
      // Paused: the trainer still sends, but none of it counts.
      { seconds: 5, watts: 0, state: "paused", heartRate: 180, cadence: 0 },
      { seconds: 10, watts: 200, heartRate: 150, cadence: 90 },
    ],
    { ftp: FTP },
  );
  const detail = rideDetail(ride, 250);
  expect(detail.ftp).toBe(FTP);
  expect(detail.seconds).toBe(20);
  expect(detail.power).toEqual({ average: 150, max: 200 });
  expect(detail.heartRate).toEqual({ average: 130, max: 150 });
  expect(detail.cadence).toEqual({ average: 85 });
  // 10 s × 100 W + 10 s × 200 W = 3,000 J.
  expect(detail.workKj).toBe(3);
});

test("a value never recorded is missing, not zero", () => {
  const ride = recordedRide([{ seconds: 30, watts: null, heartRate: null, cadence: null }], {
    ftp: FTP,
  });
  const detail = rideDetail(ride, FTP);
  expect(detail.power).toBeNull();
  expect(detail.heartRate).toBeNull();
  expect(detail.cadence).toBeNull();
  expect(detail.workKj).toBeNull();
  expect(detail.category).toBeNull();
  expect(detail.zones).toEqual([]);
  expect(detail.series.powerW.every((point) => point === null)).toBe(true);
  // The time ridden is still known.
  expect(detail.seconds).toBe(30);
});

test("a zero that was measured counts as a zero", () => {
  const ride = recordedRide(
    [
      { seconds: 10, watts: 200, cadence: 90 },
      { seconds: 10, watts: 0, cadence: 0 },
    ],
    { ftp: FTP },
  );
  const detail = rideDetail(ride, FTP);
  expect(detail.power?.average).toBe(100);
  expect(detail.cadence?.average).toBe(45);
});

test("time in zones comes from 3-second power and adds up to 100", () => {
  const ride = recordedRide(
    [
      { seconds: 20, watts: 140 },
      { seconds: 10, watts: 170 },
      { seconds: 7, watts: 300 },
    ],
    { ftp: FTP },
  );
  const { zones, category } = rideDetail(ride, FTP);
  expect(zones.map(({ zone }) => zone.id)).toEqual([2, 3, 5, 6]);
  expect(zones.reduce((sum, { seconds }) => sum + seconds, 0)).toBe(37);
  expect(zones.reduce((sum, { percent }) => sum + percent, 0)).toBe(100);
  expect(category).toBe(2);
});

test("a ride without its own FTP uses the rider's", () => {
  const ride = recordedRide([{ seconds: 10, watts: 140 }], { ftp: null });
  expect(rideDetail(ride, 300).ftp).toBe(300);
  expect(rideDetail(ride, 300).zones[0]?.zone.id).toBe(1);
});

test("segments: a ramp, then each zone ridden in, with steady targets of one zone joined", () => {
  const ride = recordedRide(
    [
      {
        seconds: 60,
        watts: 120,
        target: { watts: 92, toWatts: 154, seconds: 60, label: "warm-up" },
      },
      { seconds: 30, watts: 140, heartRate: 130, cadence: 86, target: { watts: 140, label: "Z2" } },
      // +5 W twice: still Endurance.
      { seconds: 30, watts: 145, heartRate: 134, cadence: 90, target: { watts: 145, label: "Z2" } },
      { seconds: 10, watts: 0, state: "paused" },
      { seconds: 30, watts: 150, heartRate: 138, cadence: 88, target: { watts: 150, label: "Z2" } },
      { seconds: 40, watts: 170, target: { watts: 170, label: "Z3" } },
      { seconds: 20, watts: 140, target: { watts: 140, label: "Z2" } },
    ],
    { ftp: FTP },
  );
  const segments = rideSegments(ride, FTP);
  expect(
    segments.map(({ kind, name, seconds, target, zone }) => [kind, name, seconds, target, zone.id]),
  ).toEqual([
    ["ramp", "Warm-up", 60, { from: 92, to: 154 }, 3],
    ["steady", "Endurance", 90, { from: 140, to: 150 }, 2],
    ["steady", "Tempo", 40, { from: 170, to: 170 }, 3],
    ["steady", "Endurance", 20, { from: 140, to: 140 }, 2],
  ]);
  expect(segments[0]?.rising).toBe(true);
  // The paused seconds are left out of the averages and the time.
  expect(segments[1]).toMatchObject({
    averagePower: 145,
    averageHeartRate: 134,
    averageCadence: 88,
  });
  // The segments' times add up to the time ridden.
  expect(segments.reduce((sum, { seconds }) => sum + seconds, 0)).toBe(
    rideDetail(ride, FTP).seconds,
  );
});

test("a segment without heart rate or cadence says so with null", () => {
  const ride = recordedRide([{ seconds: 20, watts: 140, heartRate: null, cadence: null }], {
    ftp: FTP,
  });
  expect(rideSegments(ride, FTP)[0]).toMatchObject({
    averagePower: 140,
    averageHeartRate: null,
    averageCadence: null,
  });
});

test("a row whose step was lost counts at the watts it holds", () => {
  const ride = { ...recordedRide([{ seconds: 20, watts: 170 }], { ftp: FTP }), steps: [] };
  const [segment] = rideSegments(ride, FTP);
  expect(segment).toMatchObject({ kind: "steady", target: { from: 170, to: 170 } });
});

test("a long ride's lines have at most CHART_POINTS points, gaps kept", () => {
  const ride = recordedRide(
    [
      { seconds: 3600, watts: 150 },
      { seconds: 3600, watts: 150, heartRate: null },
    ],
    { ftp: FTP },
  );
  const { series } = rideDetail(ride, FTP);
  expect(series.seconds).toHaveLength(CHART_POINTS);
  expect(series.powerW).toHaveLength(CHART_POINTS);
  expect(series.heartRateBpm[0]).toBe(120);
  expect(series.heartRateBpm[CHART_POINTS - 1]).toBeNull();
  expect(series.totalSeconds).toBe(7200);
  expect(series.seconds[0]).toBeGreaterThanOrEqual(0);
  expect(series.seconds[CHART_POINTS - 1]).toBeLessThanOrEqual(7200);
});

test("the targets are drawn as stretches of the workout clock", () => {
  const ride = recordedRide(
    [
      { seconds: 30, watts: 140, target: { watts: 140, label: "Z2" } },
      { seconds: 10, watts: 0, state: "paused" },
      { seconds: 20, watts: 170, target: { watts: 170, label: "Z3" } },
    ],
    { ftp: FTP },
  );
  const { targets } = rideDetail(ride, FTP).series;
  expect(targets.map(({ from, to, startW, zone }) => [from, to, startW, zone.id])).toEqual([
    [0, 30, 140, 2],
    [30, 50, 170, 3],
  ]);
});

test("a free ramp held at its last power is a ramp, then a steady segment", () => {
  // 60 s from 90 to 150 W, then the engine holds 150 W on the same step for 60 s.
  const ride = recordedRide(
    [
      {
        seconds: 120,
        watts: 140,
        target: { watts: 90, toWatts: 150, seconds: 60, label: "warm-up" },
      },
    ],
    { ftp: FTP },
  );
  expect(
    rideSegments(ride, FTP).map(({ kind, seconds, target }) => [kind, seconds, target]),
  ).toEqual([
    ["ramp", 60, { from: 90, to: 150 }],
    ["steady", 60, { from: 150, to: 150 }],
  ]);
  const { targets } = rideDetail(ride, FTP).series;
  expect(targets.map(({ from, to, startW, endW }) => [from, to, startW, endW])).toEqual([
    [0, 60, 90, 150],
    [60, 120, 150, 150],
  ]);
});

test("the 3 s ramp of a zone change counts as the zone it goes to", () => {
  const ride = recordedRide(
    [
      { seconds: 30, watts: 170, target: { watts: 170, label: "Z3" } },
      { seconds: 30, watts: 200, target: { watts: 170, toWatts: 200, seconds: 3, label: "Z4" } },
      { seconds: 30, watts: 205, target: { watts: 205, label: "Z4" } },
    ],
    { ftp: FTP },
  );
  expect(
    rideSegments(ride, FTP).map(({ kind, zone, seconds, target }) => [
      kind,
      zone.id,
      seconds,
      target,
    ]),
  ).toEqual([
    ["steady", 3, 30, { from: 170, to: 170 }],
    ["steady", 4, 60, { from: 200, to: 205 }],
  ]);
});

test("a ramp left early reached only the power of its last second", () => {
  const ride = recordedRide(
    [
      { seconds: 30, watts: 110, target: { watts: 90, toWatts: 150, seconds: 60 } },
      { seconds: 20, watts: 170, target: { watts: 170, label: "Z3" } },
    ],
    { ftp: FTP },
  );
  const [ramp] = rideSegments(ride, FTP);
  expect(ramp).toMatchObject({ kind: "ramp", seconds: 30, target: { from: 90, to: 120 } });
  const { targets } = rideDetail(ride, FTP).series;
  expect(targets[0]).toMatchObject({ from: 0, to: 30, startW: 90, endW: 120 });
});

test("the highest value of a very long ride is found", () => {
  // More seconds than a function call takes arguments.
  const ride = recordedRide([{ seconds: 200_000, watts: 150 }], { ftp: FTP });
  expect(rideDetail(ride, FTP).power).toEqual({ average: 150, max: 150 });
});

test("a new name keeps the rest of the ride's info", () => {
  const info = JSON.stringify({ version: 1, name: "Free ride", workout: { blocks: [1] } });
  expect(JSON.parse(infoWithName(info, "Hills") ?? "")).toEqual({
    version: 1,
    name: "Hills",
    workout: { blocks: [1] },
  });
  for (const damaged of [null, "", "not json", "[1]", "5"]) {
    expect(JSON.parse(infoWithName(damaged, "Hills") ?? "")).toEqual({ version: 1, name: "Hills" });
  }
  expect(infoWithName(JSON.stringify({ pad: "x".repeat(64 * 1024) }), "Hills")).toBeNull();
});

test("a planned ride's blocks: one row a step, intervals counted in rounds", () => {
  // Warm-up, 2 rounds of 60 s at 200 W and 30 s at 100 W, then 60 s at 160 W: block
  // indexes as labels, as the Ride ready view starts a plan.
  const ride = recordedRide(
    [
      { seconds: 60, watts: 120, target: { watts: 90, toWatts: 150, seconds: 60, label: "0" } },
      { seconds: 60, watts: 198, heartRate: 150, target: { watts: 200, label: "1" } },
      { seconds: 30, watts: 101, target: { watts: 100, label: "1" } },
      { seconds: 10, watts: 0, state: "paused" },
      { seconds: 60, watts: 202, target: { watts: 200, label: "1" } },
      { seconds: 30, watts: 99, target: { watts: 100, label: "1" } },
      { seconds: 60, watts: 160, cadence: null, target: { watts: 160, label: "2" } },
    ],
    { ftp: FTP, mode: "plan" },
  );
  const kept: Block[] = [
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 60 },
    {
      type: "intervals",
      steps: [
        { power: 1, seconds: 60 },
        { power: 0.5, seconds: 30 },
      ],
      repeats: 2,
    },
    { type: "steady", power: 0.8, seconds: 60 },
  ];
  const rows = rideBlocks(ride, kept, FTP);
  expect(
    rows.map(({ kind, name, round, seconds, target, averagePower }) => [
      kind,
      name,
      round ? `${round.number} of ${round.of}` : null,
      seconds,
      `${target.from}-${target.to}`,
      averagePower,
    ]),
  ).toEqual([
    ["ramp", "Warm-up", null, 60, "90-150", 120],
    ["steady", "Threshold", "1 of 2", 60, "200-200", 198],
    ["steady", "Recovery", "1 of 2", 30, "100-100", 101],
    // The paused seconds are not ridden: they count in no row.
    ["steady", "Threshold", "2 of 2", 60, "200-200", 202],
    ["steady", "Recovery", "2 of 2", 30, "100-100", 99],
    ["steady", "Tempo", null, 60, "160-160", 160],
  ]);
  expect(rows[1]?.averageHeartRate).toBe(150);
  expect(rows[5]?.averageCadence).toBeNull();
});

test("a round of three steps: a row for each, named by its zone, counted in rounds", () => {
  const round = [
    { seconds: 10, watts: 220, target: { watts: 220, label: "0" } },
    { seconds: 20, watts: 190, target: { watts: 190, label: "0" } },
    { seconds: 20, watts: 100, target: { watts: 100, label: "0" } },
  ];
  const ride = recordedRide([...round, ...round], { ftp: 200, mode: "plan" });
  const kept: Block[] = [
    {
      type: "intervals",
      steps: [
        { power: 1.1, seconds: 10 },
        { power: 0.95, seconds: 20 },
        { power: 0.5, seconds: 20 },
      ],
      repeats: 2,
    },
  ];
  const named = (blocks: Block[] | null) =>
    rideBlocks(ride, blocks, 200).map(({ name, round: place }) => [
      name,
      `${place?.number} of ${place?.of}`,
    ]);
  const expected = [
    ["VO2max", "1 of 2"],
    ["Threshold", "1 of 2"],
    ["Recovery", "1 of 2"],
    ["VO2max", "2 of 2"],
    ["Threshold", "2 of 2"],
    ["Recovery", "2 of 2"],
  ];
  expect(named(kept)).toEqual(expected);
  // The workout was not kept with the ride: the steps that repeat say it.
  expect(named(null)).toEqual(expected);
});

test("a planned ride ended early shows the blocks it reached; a ramp without its block is a Ramp", () => {
  const ride = recordedRide(
    [{ seconds: 30, watts: 100, target: { watts: 90, toWatts: 150, seconds: 600, label: "0" } }],
    { ftp: FTP, mode: "plan" },
  );
  // The engine writes every step of the plan when it starts.
  ride.steps.push({
    index: 1,
    startMs: 600_000,
    durationMs: 600_000,
    startW: 170,
    endW: 170,
    label: "1",
  });
  const rows = rideBlocks(ride, null, FTP);
  expect(rows.map(({ name, seconds, rising }) => [name, seconds, rising])).toEqual([
    ["Ramp", 30, true],
  ]);
});

test("a damaged ride whose rows run past its recorded end: Blocks stop at the end", () => {
  const ride = recordedRide(
    [
      { seconds: 30, watts: 150, target: { watts: 150, toWatts: 150, seconds: 30, label: "0" } },
      { seconds: 30, watts: 170, target: { watts: 170, toWatts: 170, seconds: 30, label: "1" } },
    ],
    { ftp: FTP, mode: "plan" },
  );
  if (!ride.end) throw new Error("a recorded ride has an end");
  ride.end.workoutMs = 29_000;
  expect(rideBlocks(ride, null, FTP).map(({ seconds }) => seconds)).toEqual([29]);
  // Without a usable end, the last row ends it.
  ride.end.workoutMs = Number.NaN;
  expect(rideBlocks(ride, null, FTP).map(({ seconds }) => seconds)).toEqual([30, 30]);
});

test("a damaged end of the clock: the time ridden comes from the last row", () => {
  const ride = recordedRide([{ seconds: 60, watts: 150 }], { ftp: FTP });
  if (!ride.end) throw new Error("a recorded ride has an end");
  for (const endMs of [-5_000_000, Number.NaN, Number.NEGATIVE_INFINITY]) {
    ride.end.workoutMs = endMs;
    const detail = rideDetail(ride, FTP);
    expect(detail.seconds).toBe(60);
    expect(detail.series.totalSeconds).toBe(60);
  }
});

test("a negative clock in the last row and no usable end: no time ridden, not less", () => {
  const ride = recordedRide([{ seconds: 10, watts: 150 }], { ftp: FTP });
  if (!ride.end) throw new Error("a recorded ride has an end");
  ride.end.workoutMs = Number.NaN;
  ride.rows.workoutMs[ride.rows.workoutMs.length - 1] = -1e15;
  expect(rideDetail(ride, FTP).seconds).toBe(0);
});
