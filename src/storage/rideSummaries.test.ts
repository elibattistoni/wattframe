import { expect, test } from "vitest";
import type { RideSummary } from "../domain/rideSummary";
import { memoryFileStore } from "./fileStore";
import { loadRideSummaries, saveRideSummaries, SUMMARY_VERSION } from "./rideSummaries";

const summary = (id: string): RideSummary => ({
  id,
  name: "Free ride",
  startedWallMs: 1_796_400_000_000,
  category: 2,
  seconds: 2700,
  shape: [
    { zone: 2, seconds: 1800 },
    { zone: 3, seconds: 900 },
  ],
  damaged: false,
});

test("kept summaries are read back by ride id", async () => {
  const store = memoryFileStore();
  expect((await loadRideSummaries(store)).size).toBe(0);

  await saveRideSummaries(store, [summary("20261204-173000"), summary("20261205-080000")]);
  const kept = await loadRideSummaries(store);
  expect([...kept.keys()]).toEqual(["20261204-173000", "20261205-080000"]);
  expect(kept.get("20261204-173000")).toEqual(summary("20261204-173000"));
});

test("a summary that cannot be used is left out, and the others are kept", async () => {
  const store = memoryFileStore({
    "ride-summaries.json": JSON.stringify({
      version: SUMMARY_VERSION,
      rides: [
        summary("20261204-173000"),
        { ...summary("20261205-080000"), category: 9 },
        { ...summary("20261206-080000"), shape: [{ zone: 2, seconds: -1 }] },
        { ...summary("20261207-080000"), extra: "dropped" },
        // Later than any date JavaScript can show.
        { ...summary("20261208-080000"), startedWallMs: 8.64e15 + 1 },
        "not a summary",
      ],
    }),
  });
  const kept = await loadRideSummaries(store);
  expect([...kept.keys()]).toEqual(["20261204-173000", "20261207-080000"]);
  // Only what the app knows is kept.
  expect(kept.get("20261207-080000")).toEqual(summary("20261207-080000"));
});

test("a file of another version is not used: every summary is worked out again", async () => {
  const text = JSON.stringify({
    version: SUMMARY_VERSION + 1,
    rides: [summary("20261204-173000")],
  });
  const store = memoryFileStore({ "ride-summaries.json": text });
  expect((await loadRideSummaries(store)).size).toBe(0);
});
