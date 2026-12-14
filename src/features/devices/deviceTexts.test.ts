import { expect, test } from "vitest";
import type { Devices, RememberedDevice } from "../../platform/engine";
import { connectAs, deviceName, problemText, sensorUse, standing } from "./deviceTexts";

const device = (changes: Partial<RememberedDevice>): RememberedDevice => ({
  id: "C4:7C:8D:6A:4F:2A",
  name: "KICKR CORE",
  state: "idle",
  phase: "idle",
  problem: null,
  sendsCadence: null,
  targetPower: null,
  ...changes,
});

test("a device is named by its own name, or by its kind and the end of its address", () => {
  expect(deviceName("trainer", { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE" })).toBe("KICKR CORE");
  expect(deviceName("trainer", { id: "C4:7C:8D:6A:4F:2A", name: null })).toBe("Trainer 4F2A");
  expect(deviceName("heart_rate", { id: "E1:22:33:44:91:C0", name: "  " })).toBe("HR monitor 91C0");
  expect(deviceName("cadence", { id: "D0:11:22:33:77:D1", name: null })).toBe("Cadence 77D1");
});

test("a found device is connected as a trainer first, a heart rate monitor next, a cadence sensor last", () => {
  const found = (kinds: ("trainer" | "heart_rate" | "cadence")[]) => ({
    id: "x",
    name: null,
    kinds,
  });
  expect(connectAs(found(["cadence", "trainer"]))).toBe("trainer");
  expect(connectAs(found(["heart_rate", "cadence"]))).toBe("heart_rate");
  expect(connectAs(found(["cadence"]))).toBe("cadence");
  expect(connectAs(found([]))).toBeNull();
});

test("a trainer trying again between attempts reads as connecting, an idle one as not connected", () => {
  expect(standing(device({ state: "ready", phase: "ready" }))).toBe("connected");
  expect(standing(device({ state: "reconnecting", phase: "connecting" }))).toBe("connecting");
  expect(standing(device({ state: "reconnecting", phase: "waiting" }))).toBe("connecting");
  expect(standing(device({ state: "idle", phase: "idle" }))).toBe("not_connected");
  // A heart rate monitor has no phase.
  expect(standing(device({ state: "idle", phase: null }))).toBe("not_connected");
});

test("the trainer's and the strap's reasons for a failure are both told", () => {
  expect(problemText(null)).toBeNull();
  expect(problemText("cannot_connect")).toBe(problemText("cannot_start"));
  expect(problemText("no_answer")).toBe(problemText("timeout"));
  expect(problemText("not_a_trainer")).toBe("It answered, but not as a smart trainer.");
  expect(problemText("no_cadence")).toBe(
    "It answered, but measures no cadence: it may be a speed sensor.",
  );
  expect(problemText("something_new")).toBe("The last connection didn’t work.");
});

test("a sensor's cadence is used only with a real trainer that sends none", () => {
  const devices = (changes: Partial<Devices>): Devices => ({
    available: true,
    simulated: false,
    trainer: null,
    heartRate: null,
    cadence: null,
    ...changes,
  });
  expect(sensorUse(devices({ simulated: true }))).toBe("No: the simulated trainer sends its own");
  expect(sensorUse(devices({ trainer: device({ sendsCadence: null }) }))).toBe(
    "Known once the trainer is connected",
  );
  expect(sensorUse(devices({ trainer: device({ sendsCadence: true }) }))).toBe(
    "No: your trainer sends its own",
  );
  const noCadence = device({ sendsCadence: false });
  expect(sensorUse(devices({ trainer: noCadence, cadence: device({ state: "ready" }) }))).toBe(
    "Yes: your trainer sends none",
  );
  // Not connected: the ride's cadence would be missing, not the sensor's.
  expect(sensorUse(devices({ trainer: noCadence, cadence: device({ state: "idle" }) }))).toBe(
    "Yes, once connected: your trainer sends none",
  );
});
