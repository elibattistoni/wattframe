import { expect, test } from "vitest";
import { recordedRide } from "../test/recordedRide";
import {
  rideName,
  rideSecondsInZones,
  rideShape,
  SHAPE_PARTS,
  summarizeRide,
  threeSecondPower,
} from "./rideSummary";

// At an FTP of 250 the zones end at 138, 188, 225, 263 and 300 W.

test("3-second power averages each ridden second with the two before it", () => {
  const ride = recordedRide([
    { seconds: 1, watts: 100 },
    { seconds: 1, watts: 200 },
    { seconds: 2, watts: 300 },
  ]);
  expect(threeSecondPower(ride.rows)).toEqual([100, 150, 200, 800 / 3]);
});

test("paused, held and unmeasured seconds are left out, not counted as 0", () => {
  const ride = recordedRide([
    { seconds: 2, watts: 200 },
    { seconds: 3, watts: 0, state: "paused" },
    { seconds: 2, watts: null, state: "hold" },
    { seconds: 1, watts: null },
    { seconds: 1, watts: 230 },
  ]);
  // The 230 W second follows the two 200 W seconds: the gap does not pull it down.
  expect(threeSecondPower(ride.rows)).toEqual([200, 200, 210]);
});

test("seconds in zones count each second of 3-second power, at the ride's FTP", () => {
  expect(rideSecondsInZones([100, 138, 139, 188.4, 188.6, 400], 250)).toEqual({
    1: 2,
    2: 2,
    3: 1,
    4: 0,
    5: 0,
    6: 1,
  });
});

test("the thumbnail has at most 28 stretches of equal time, in the zone of their power", () => {
  const power = [...Array<number>(60).fill(160), ...Array<number>(60).fill(250)];
  const shape = rideShape(power, 250);
  expect(shape).toHaveLength(SHAPE_PARTS);
  expect(shape.reduce((sum, part) => sum + part.seconds, 0)).toBe(120);
  expect(shape[0]?.zone).toBe(2);
  expect(shape[SHAPE_PARTS - 1]?.zone).toBe(4);
  // A short ride has one stretch per second, and an empty one none.
  expect(rideShape([100, 300], 250)).toEqual([
    { zone: 1, seconds: 1 },
    { zone: 5, seconds: 1 },
  ]);
  expect(rideShape([], 250)).toEqual([]);
});

test("the name is the one stored with the ride, or the ride's kind", () => {
  expect(rideName({ mode: "free", info: JSON.stringify({ version: 1, name: " Spin " }) })).toBe(
    "Spin",
  );
  expect(rideName({ mode: "free", info: null })).toBe("Free ride");
  expect(rideName({ mode: "plan", info: null })).toBe("Planned workout");
  for (const info of ["not json", "null", "[]", '{"name":""}', '{"name":5}']) {
    expect(rideName({ mode: "free", info })).toBe("Free ride");
  }
  expect(rideName({ mode: "free", info: JSON.stringify({ name: "x".repeat(300) }) })).toHaveLength(
    100,
  );
});

test("a ride's summary: category from its own FTP, time ridden, damage", () => {
  const ride = recordedRide(
    [
      { seconds: 600, watts: 160 },
      { seconds: 60, watts: 0, state: "paused" },
      { seconds: 1200, watts: 240 },
      { seconds: 300, watts: 120 },
    ],
    { ftp: 250, name: "Tempo" },
  );
  const summary = summarizeRide(ride, 400, null);
  expect(summary).toMatchObject({
    id: ride.id,
    name: "Tempo",
    startedWallMs: ride.startedWallMs,
    // 1,200 s in Z4 of 1,800 s above Z1: Threshold.
    category: 4,
    // The pause does not count.
    seconds: 2100,
    damaged: false,
    workoutId: null,
  });
  // At the rider's FTP now (400 W) the same ride would be Endurance: it keeps its own. Only
  // a ride recorded without an FTP uses the rider's.
  expect(summarizeRide({ ...ride, ftp: null }, 400, null).category).toBe(2);

  expect(summarizeRide({ ...ride, droppedLines: 1 }, 250, null).damaged).toBe(true);
  expect(summarizeRide({ ...ride, unreadableFiles: ["rows.csv"] }, 250, null).damaged).toBe(true);
});
