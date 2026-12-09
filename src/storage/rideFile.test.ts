import { expect, test } from "vitest";
import { memoryFileStore } from "./fileStore";
import { loadRideSettings, saveRideSettings } from "./rideFile";

test("without a file the Ride ready view opens on Planned workout", async () => {
  expect(await loadRideSettings(memoryFileStore())).toEqual({ mode: "plan" });
});

test("the mode chosen last is read back", async () => {
  const store = memoryFileStore();
  await saveRideSettings(store, { mode: "free" });

  expect(await loadRideSettings(store)).toEqual({ mode: "free" });
  expect(JSON.parse(store.files.get("ride.json") ?? "")).toEqual({ version: 1, mode: "free" });
});

test.each([
  ["damaged text", '{"version":1,"mo'],
  ["a newer version", '{"version":2,"mode":"plan"}'],
  ["an unknown mode", '{"version":1,"mode":"race"}'],
  ["not an object", '"plan"'],
])("a file with %s is set aside and the defaults apply", async (_what, text) => {
  const store = memoryFileStore({ "ride.json": text });

  expect(await loadRideSettings(store)).toEqual({ mode: "plan" });
  expect(store.files.has("ride.json")).toBe(false);
  expect([...store.files.values()]).toContain(text);
});
