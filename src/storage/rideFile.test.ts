import { expect, test } from "vitest";
import { memoryFileStore } from "./fileStore";
import { defaultRideSettings, loadRideSettings, saveRideSettings } from "./rideFile";

test("without a file the Ride ready view opens on Planned workout", async () => {
  expect(await loadRideSettings(memoryFileStore())).toEqual(defaultRideSettings);
});

test("the mode chosen last is read back", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { ...defaultRideSettings, mode: "plan" });

  expect(await loadRideSettings(store)).toEqual({
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
    planMetrics: ["heartRate", "cadence", "elapsed", "workoutLeft"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toEqual({
    version: 1,
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
    planMetrics: ["heartRate", "cadence", "elapsed", "workoutLeft"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
});

test("the metrics chosen are read back, in the order of the sheet", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, {
    mode: "free",
    metrics: ["energy", "heartRate"],
    planMetrics: ["timeInBlock", "energy"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });

  const file = JSON.parse(store.files.get("ride.json") ?? "");
  expect(file.metrics).toEqual(["heartRate", "energy"]);
  expect(file.planMetrics).toEqual(["energy", "timeInBlock"]);
  expect(await loadRideSettings(store)).toEqual({
    mode: "free",
    metrics: ["heartRate", "energy"],
    planMetrics: ["energy", "timeInBlock"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
});

test("none chosen is a choice: nothing but the power is shown", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, {
    mode: "free",
    metrics: [],
    planMetrics: [],
    blockAlerts: true,
    rideAlertsAsked: false,
  });

  expect(await loadRideSettings(store)).toEqual({
    mode: "free",
    metrics: [],
    planMetrics: [],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
});

test("a file from before the metrics existed keeps its tab and gets the default metrics", async () => {
  const store = memoryFileStore({ "ride.json": '{"version":1,"mode":"plan"}' });

  expect(await loadRideSettings(store)).toEqual({
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
    planMetrics: ["heartRate", "cadence", "elapsed", "workoutLeft"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
  expect(store.files.has("ride.json")).toBe(true);
});

test.each([
  ["a list with an id this version does not know", ["energy", "timeLeft"], ["energy"]],
  ["an id twice", ["cadence", "cadence"], ["cadence"]],
  [
    "more than four",
    ["energy", "avgPowerInZone", "elapsed", "cadence", "heartRate"],
    ["heartRate", "cadence", "elapsed", "avgPowerInZone"],
  ],
  ["something that is not a list", "energy", ["heartRate", "cadence", "elapsed"]],
])("%s is cleaned, and the tab chosen is kept", async (_what, metrics, expected) => {
  const store = memoryFileStore({
    "ride.json": JSON.stringify({ version: 1, mode: "plan", metrics }),
  });

  expect(await loadRideSettings(store)).toEqual({
    mode: "plan",
    metrics: expected,
    planMetrics: ["heartRate", "cadence", "elapsed", "workoutLeft"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
});

test.each([
  ["a free-ride value", ["avgPowerInZone", "energy"], ["energy"]],
  ["an id this version does not know", ["timeLeftInBlock", "timeInBlock"], ["timeInBlock"]],
  [
    "more than four",
    ["timeInBlock", "workoutLeft", "energy", "elapsed", "heartRate"],
    ["heartRate", "elapsed", "energy", "workoutLeft"],
  ],
  ["something that is not a list", "energy", ["heartRate", "cadence", "elapsed", "workoutLeft"]],
])(
  "a planned ride's list with %s is cleaned, and the rest is kept",
  async (_what, planMetrics, expected) => {
    const store = memoryFileStore({
      "ride.json": JSON.stringify({ version: 1, mode: "free", metrics: ["cadence"], planMetrics }),
    });

    expect(await loadRideSettings(store)).toEqual({
      mode: "free",
      metrics: ["cadence"],
      planMetrics: expected,
      blockAlerts: true,
      rideAlertsAsked: false,
    });
  },
);

test("a planned ride's values in a free ride's list are dropped", async () => {
  const store = memoryFileStore({
    "ride.json": JSON.stringify({ version: 1, mode: "free", metrics: ["workoutLeft", "energy"] }),
  });

  expect((await loadRideSettings(store)).metrics).toEqual(["energy"]);
});

test("block change alerts turned off are read back off", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { ...defaultRideSettings, blockAlerts: false });

  expect(JSON.parse(store.files.get("ride.json") ?? "").blockAlerts).toBe(false);
  expect((await loadRideSettings(store)).blockAlerts).toBe(false);
});

test.each([
  ["a file from before the alerts existed", undefined],
  ["something that is not true or false", "off"],
])("%s leaves block change alerts on, and keeps the rest", async (_what, blockAlerts) => {
  const store = memoryFileStore({
    "ride.json": JSON.stringify({ version: 1, mode: "free", metrics: ["energy"], blockAlerts }),
  });

  expect(await loadRideSettings(store)).toEqual({
    mode: "free",
    metrics: ["energy"],
    planMetrics: ["heartRate", "cadence", "elapsed", "workoutLeft"],
    blockAlerts: true,
    rideAlertsAsked: false,
  });
});

test.each([
  ["damaged text", '{"version":1,"mo'],
  ["a newer version", '{"version":2,"mode":"plan"}'],
  ["an unknown mode", '{"version":1,"mode":"race"}'],
  ["not an object", '"plan"'],
])("a file with %s is set aside and the defaults apply", async (_what, text) => {
  const store = memoryFileStore({ "ride.json": text });

  expect(await loadRideSettings(store)).toEqual(defaultRideSettings);
  expect(store.files.has("ride.json")).toBe(false);
  expect([...store.files.values()]).toContain(text);
});

test("the Ride alerts sheet that had its turn is read back, and only true counts", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { ...defaultRideSettings, rideAlertsAsked: true });
  expect(JSON.parse(store.files.get("ride.json") ?? "").rideAlertsAsked).toBe(true);
  expect((await loadRideSettings(store)).rideAlertsAsked).toBe(true);

  for (const rideAlertsAsked of [undefined, "yes", 1]) {
    const old = memoryFileStore({
      "ride.json": JSON.stringify({ version: 1, mode: "plan", rideAlertsAsked }),
    });
    expect((await loadRideSettings(old)).rideAlertsAsked).toBe(false);
  }
});
