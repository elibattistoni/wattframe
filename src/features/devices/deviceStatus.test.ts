import { expect, test } from "vitest";
import type { EngineState } from "../../platform/engine";
import {
  aSensor,
  aStrap,
  aTrainer,
  noRideWith,
  realDevices,
  simulatedDevices,
} from "../../test/devices";
import { markOf, pillLabel, shownKinds } from "./deviceStatus";

const ride: Partial<EngineState> = { rideId: "20261215-070000", state: "running", mode: "free" };
const gone = { state: "idle", phase: "idle" } as const;
const trying = { state: "reconnecting", phase: "waiting", problem: "lost" } as const;

test("the label says Bluetooth, then each device, then what a tap does", () => {
  expect(pillLabel(noRideWith(realDevices()), "on")).toBe(
    "Bluetooth on. Trainer connected. Heart rate monitor not connected. Open devices",
  );
  expect(pillLabel(noRideWith(simulatedDevices), "off")).toBe(
    "Bluetooth off. Trainer not connected. Heart rate monitor not connected. Open devices",
  );
  // Before Bluetooth is read nothing is claimed about it.
  expect(pillLabel(noRideWith(realDevices({ heartRate: aStrap() })), null)).toBe(
    "Trainer connected. Heart rate monitor connected. Open devices",
  );
});

test("a cadence sensor is on the pill only once one was added, connected or not", () => {
  expect(shownKinds(noRideWith(realDevices()))).toEqual(["trainer", "heart_rate"]);
  const added = noRideWith(realDevices({ cadence: aSensor(gone) }));
  expect(shownKinds(added)).toEqual(["trainer", "heart_rate", "cadence"]);
  expect(pillLabel(added, "on")).toContain("Cadence sensor not connected.");
});

test("outside a ride nothing is ever lost: a device that went is not connected", () => {
  const state = noRideWith(
    realDevices({
      trainer: aTrainer({ ...gone, problem: "lost" }),
      heartRate: aStrap({ ...gone, problem: "lost" }),
    }),
  );
  expect(markOf(state, "trainer", "on")).toBe("off");
  expect(markOf(state, "heart_rate", "on")).toBe("off");
});

test("the rider's Connect shows as connecting, not as connected", () => {
  const state = noRideWith(
    realDevices({ trainer: aTrainer({ state: "reconnecting", phase: "connecting" }) }),
  );
  expect(markOf(state, "trainer", "on")).toBe("connecting");
  expect(pillLabel(state, "on")).toContain("Trainer connecting.");
});

test("with Bluetooth off nothing is connected, whatever the engine last heard", () => {
  const state = noRideWith(realDevices({ heartRate: aStrap() }));
  expect(markOf(state, "trainer", "off")).toBe("off");
  expect(markOf(state, "heart_rate", "unavailable")).toBe("off");
});

test("during a ride a trainer that is not connected is lost, while tried again and after", () => {
  const lost = (trainer: typeof gone | typeof trying) =>
    noRideWith(realDevices({ trainer: aTrainer(trainer) }), { ...ride, state: "hold" });
  expect(markOf(lost(trying), "trainer", "on")).toBe("lost");
  expect(markOf(lost(gone), "trainer", "on")).toBe("lost");
  expect(pillLabel(lost(trying), "on")).toContain("Trainer connection lost.");
  // Bluetooth went off mid-ride, before the engine heard of the trainer.
  expect(markOf(noRideWith(realDevices(), ride), "trainer", "off")).toBe("lost");
});

test("during a ride a strap is lost only if it was connected: one that never was is not", () => {
  const withStrap = (changes: Parameters<typeof aStrap>[0]) =>
    noRideWith(realDevices({ heartRate: aStrap(changes) }), ride);
  expect(markOf(withStrap(trying), "heart_rate", "on")).toBe("lost");
  expect(markOf(withStrap(gone), "heart_rate", "on")).toBe("off");
  // The rider connects it during the ride for the first time.
  expect(markOf(withStrap({ state: "reconnecting" }), "heart_rate", "on")).toBe("connecting");
});

test("a ride on the simulated trainer never shows a lost trainer", () => {
  expect(markOf(noRideWith(simulatedDevices, ride), "trainer", "on")).toBe("off");
});
