import { expect, test } from "vitest";
import type { RememberedDevice } from "../../platform/engine";
import { connectAs, deviceName, problemText, standing } from "./deviceTexts";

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
});

test("a found device is connected as a trainer first, a heart rate monitor next, never as a cadence sensor", () => {
  const found = (kinds: ("trainer" | "heart_rate" | "cadence")[]) => ({
    id: "x",
    name: null,
    kinds,
  });
  expect(connectAs(found(["cadence", "trainer"]))).toBe("trainer");
  expect(connectAs(found(["heart_rate", "cadence"]))).toBe("heart_rate");
  expect(connectAs(found(["cadence"]))).toBeNull();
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
  expect(problemText("something_new")).toBe("The last connection didn’t work.");
});
