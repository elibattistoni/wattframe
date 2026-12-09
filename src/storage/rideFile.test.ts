import { expect, test } from "vitest";
import { memoryFileStore } from "./fileStore";
import { defaultRideSettings, loadRideSettings, saveRideSettings } from "./rideFile";

test("without a file the Ride ready view opens on Planned workout", async () => {
  expect(await loadRideSettings(memoryFileStore())).toEqual(defaultRideSettings);
});

test("the mode chosen last is read back", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { mode: "plan", metrics: defaultRideSettings.metrics });

  expect(await loadRideSettings(store)).toEqual({
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
  });
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toEqual({
    version: 1,
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
  });
});

test("the metrics chosen are read back, in the order of the sheet", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { mode: "free", metrics: ["energy", "heartRate"] });

  expect(JSON.parse(store.files.get("ride.json") ?? "").metrics).toEqual(["heartRate", "energy"]);
  expect(await loadRideSettings(store)).toEqual({ mode: "free", metrics: ["heartRate", "energy"] });
});

test("none chosen is a choice: nothing but the power is shown", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { mode: "free", metrics: [] });

  expect(await loadRideSettings(store)).toEqual({ mode: "free", metrics: [] });
});

test("a file from before the metrics existed keeps its tab and gets the default metrics", async () => {
  const store = memoryFileStore({ "ride.json": '{"version":1,"mode":"plan"}' });

  expect(await loadRideSettings(store)).toEqual({
    mode: "plan",
    metrics: ["heartRate", "cadence", "elapsed"],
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

  expect(await loadRideSettings(store)).toEqual({ mode: "plan", metrics: expected });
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
