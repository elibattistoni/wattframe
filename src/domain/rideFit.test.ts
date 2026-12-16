import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { recordedRide } from "../test/recordedRide";
import { encodeRideFit } from "./rideFit";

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
  // fitdecode verified both the CRC and the decoded data: five records, timer edges at
  // 0/3/7/9 s, 9 s elapsed, 5 s active, 87.5 rpm, 0 W, and missing cadence and HR.
  const bytes = encodeRideFit(realRide());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    "3f678d5e4d7c484f159e101f24c2b2f7a9d0081270802601e437095a7de31317",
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
