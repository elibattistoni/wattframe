import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { recordedRide } from "../test/recordedRide";
import { encodeRideFit, flatRoadSpeed } from "./rideFit";

function realRide() {
  const ride = recordedRide([
    { seconds: 3, watts: 201, cadence: 87.5 },
    { seconds: 4, watts: null, state: "paused" },
    { seconds: 2, watts: 0, cadence: null, heartRate: null },
  ]);
  ride.source = "ftms";
  ride.events.push({
    wallMs: ride.startedWallMs + 3000,
    sessionMs: 3000,
    workoutMs: 3000,
    type: "pause",
    detail: "",
  });
  return ride;
}

test("matches the independently decoded indoor cycling activity", () => {
  // Garmin's FIT SDK verified both the CRC and the decoded data: five records, timer edges at
  // 0/3/7/9 s, 9 s elapsed, 5 s active, 87.5 rpm, 0 W, missing cadence and HR, 28.95 m.
  const bytes = encodeRideFit(realRide());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    "f22c85947be1038add6d07fc714a83b604a701d9788ec3f35ecac6c47792a644",
  );
});

test("a hold and a waiting resume only restart the timer when riding actually resumes", () => {
  const ride = realRide();
  const expected = encodeRideFit(ride);
  ride.events = ride.events.map((event) => ({ ...event, type: "hold" }));
  ride.events.push({
    wallMs: ride.startedWallMs + 5000,
    sessionMs: 5000,
    workoutMs: 3000,
    type: "resume",
    detail: "",
  });
  expect(encodeRideFit(ride)).toEqual(expected);
});

test("a phone clock corrected during the ride does not change the file", () => {
  const ride = realRide();
  const expected = encodeRideFit(ride);
  // Three seconds back, from the second sample on: the end and the pause are after it.
  const shifted = ride.rows.wallMs.map((wall, i) => (i === 0 ? wall + 3000 : wall));
  expect(encodeRideFit({ ...ride, rows: { ...ride.rows, wallMs: shifted } })).toEqual(expected);
});

test("a reading FIT cannot hold is written as missing", () => {
  const withReadings = (power: number | null, cadence: number | null, heart: number | null) => {
    const ride = realRide();
    ride.rows.powerW[1] = power;
    ride.rows.cadenceRpm[1] = cadence;
    ride.rows.heartRateBpm[1] = heart;
    return encodeRideFit(ride);
  };
  expect(withReadings(-1, 300, 255)).toEqual(withReadings(null, null, null));
});

test("refuses simulated, unreadable and empty rides", () => {
  const ride = realRide();
  for (const changes of [
    { source: "simulated" },
    { unreadableFiles: ["events.csv"] },
    { droppedLines: 1 },
    { end: null },
    { rows: { ...ride.rows, wallMs: [] } },
  ]) {
    expect(() => encodeRideFit({ ...ride, ...changes })).toThrow();
  }
});

test("speed is estimated from power for a flat road", () => {
  expect(flatRoadSpeed(0)).toBeCloseTo(0, 3);
  expect(flatRoadSpeed(90)).toBeCloseTo(7.11, 2); // 25.6 km/h
  expect(flatRoadSpeed(65534)).toBeLessThanOrEqual(40);
});
