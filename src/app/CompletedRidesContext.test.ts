import { expect, test, vi } from "vitest";
import type { RecordedRide } from "../platform/engine";
import { memoryFileStore } from "../storage/fileStore";
import { loadRideSummaries, saveRideSummaries } from "../storage/rideSummaries";
import { entryOf, recordedRide } from "../test/recordedRide";
import { loadCompleted, type RideSource } from "./CompletedRidesContext";

const DAY = 24 * 60 * 60 * 1000;

function ride(
  day: number,
  name: string,
  options: Partial<Parameters<typeof recordedRide>[1]> = {},
) {
  return recordedRide([{ seconds: 120, watts: 160 }], {
    startedWallMs: Date.UTC(2026, 11, 1, 17) + day * DAY,
    name,
    ...options,
  });
}

/** The engine with these rides, newest first as it lists them. */
function sourceOf(rides: RecordedRide[], unreadable: string[] = []) {
  const listed = [...rides].sort((a, b) => b.startedWallMs - a.startedWallMs);
  const source = {
    listRides: vi.fn(() => Promise.resolve({ rides: listed.map(entryOf) })),
    readRide: vi.fn(({ id }: { id: string }) =>
      unreadable.includes(id)
        ? Promise.reject(new Error("ENGINE_ERROR"))
        : Promise.resolve({ ride: rides.find((item) => item.id === id) ?? null }),
    ),
  } satisfies RideSource;
  return source;
}

test("rides are listed newest first, each read once and then kept", async () => {
  const store = memoryFileStore();
  const rides = [ride(0, "Monday"), ride(2, "Wednesday"), ride(1, "Tuesday")];
  const source = sourceOf(rides);

  const first = await loadCompleted(store, source, 250);
  expect(first.map((item) => item.name)).toEqual(["Wednesday", "Tuesday", "Monday"]);
  expect(source.readRide).toHaveBeenCalledTimes(3);
  expect((await loadRideSummaries(store)).size).toBe(3);

  // The next time, nothing is read again.
  const again = await loadCompleted(store, source, 250);
  expect(again).toEqual(first);
  expect(source.readRide).toHaveBeenCalledTimes(3);
});

test("a new ride is read, and the summary of a ride that is gone is dropped", async () => {
  const store = memoryFileStore();
  const [monday, tuesday, wednesday] = [ride(0, "Monday"), ride(1, "Tuesday"), ride(2, "Wed")];
  await loadCompleted(store, sourceOf([monday, tuesday]), 250);

  const source = sourceOf([tuesday, wednesday]);
  const now = await loadCompleted(store, source, 250);
  expect(now.map((item) => item.name)).toEqual(["Wed", "Tuesday"]);
  expect(source.readRide.mock.calls.map(([request]) => request.id)).toEqual([wednesday.id]);
  expect([...(await loadRideSummaries(store)).keys()].sort()).toEqual(
    [tuesday.id, wednesday.id].sort(),
  );
});

test("a ride that cannot be read is left out, and read again next time", async () => {
  const store = memoryFileStore();
  const [monday, tuesday] = [ride(0, "Monday"), ride(1, "Tuesday")];
  const failing = sourceOf([monday, tuesday], [tuesday.id]);
  expect((await loadCompleted(store, failing, 250)).map((item) => item.name)).toEqual(["Monday"]);

  const working = sourceOf([monday, tuesday]);
  expect((await loadCompleted(store, working, 250)).map((item) => item.name)).toEqual([
    "Tuesday",
    "Monday",
  ]);
  expect(working.readRide).toHaveBeenCalledTimes(1);
});

test("a ride without its own FTP follows the rider's FTP, so it is never kept", async () => {
  const store = memoryFileStore();
  const noFtp = ride(0, "Old", { ftp: null });
  const source = sourceOf([noFtp]);
  expect((await loadCompleted(store, source, 250))[0]?.category).toBe(2);
  expect((await loadCompleted(store, source, 400))[0]?.category).toBe(1);
  expect(source.readRide).toHaveBeenCalledTimes(2);
  expect((await loadRideSummaries(store)).size).toBe(0);
});

test("kept summaries that cannot be read or written cost only time", async () => {
  const store = memoryFileStore();
  store.disk.read = () => Promise.reject(new Error("storage"));
  store.disk.write = () => Promise.reject(new Error("storage"));
  const rides = await loadCompleted(store, sourceOf([ride(0, "Monday")]), 250);
  expect(rides.map((item) => item.name)).toEqual(["Monday"]);
});

test("the list fails when the engine cannot list the rides", async () => {
  const source = sourceOf([]);
  source.listRides.mockRejectedValue(new Error("ENGINE_ERROR"));
  await expect(loadCompleted(memoryFileStore(), source, 250)).rejects.toThrow("ENGINE_ERROR");
});

test("a kept summary of another ride under the same id is worked out again", async () => {
  const store = memoryFileStore();
  const old = ride(0, "Deleted");
  await loadCompleted(store, sourceOf([old]), 250);

  // Another ride got the same id: it started in the same second, a few ms later.
  const replacement = recordedRide([{ seconds: 300, watts: 250 }], {
    id: old.id,
    startedWallMs: old.startedWallMs + 400,
    name: "New",
  });
  const source = sourceOf([replacement]);
  const rides = await loadCompleted(store, source, 250);
  expect(rides.map((item) => [item.name, item.category])).toEqual([["New", 4]]);
  expect(source.readRide).toHaveBeenCalledTimes(1);
  expect((await loadRideSummaries(store)).get(old.id)?.name).toBe("New");
});

test("a ride whose recording cannot be summed up hides only itself", async () => {
  const intact = ride(0, "Intact");
  const farFuture = recordedRide([{ seconds: 60, watts: 150 }], {
    startedWallMs: 8.64e15 + 1000,
    id: "20261203-080000",
    name: "Far future",
  });
  const badPower = recordedRide([{ seconds: 60, watts: 150 }], {
    startedWallMs: intact.startedWallMs + 3_600_000,
    name: "Bad power",
  });
  (badPower.rows.powerW as unknown[])[10] = "lots";
  const broken = recordedRide([{ seconds: 60, watts: 150 }], {
    startedWallMs: intact.startedWallMs + 7_200_000,
    name: "Broken rows",
  });
  (broken.rows as unknown as Record<string, unknown>).powerW = null;

  const store = memoryFileStore();
  const rides = await loadCompleted(store, sourceOf([intact, farFuture, badPower, broken]), 250);
  expect(rides.map((item) => item.name)).toEqual(["Intact"]);
  expect([...(await loadRideSummaries(store)).keys()]).toEqual([intact.id]);
});

test("a planned ride's summary keeps its workout's id, also once kept and read back", async () => {
  const store = memoryFileStore();
  const workoutId = "0b5c1a5e-1f6e-4c1e-9a43-6d2f0e3b7a11";
  const info = (id?: string) => JSON.stringify({ version: 1, name: "Sweet Spot", workoutId: id });
  const rides = [
    ride(0, "", { mode: "plan", info: info(workoutId) }),
    // Recorded before rides kept the id.
    ride(1, "", { mode: "plan", info: info() }),
    // A free ride's info never names a planned workout, whatever it holds.
    ride(2, "", { mode: "free", info: info(workoutId) }),
  ];
  const source = sourceOf(rides);

  const first = await loadCompleted(store, source, 250);
  expect(first.map((item) => item.workoutId)).toEqual([null, null, workoutId]);
  const again = await loadCompleted(store, source, 250);
  expect(again).toEqual(first);
  expect(source.readRide).toHaveBeenCalledTimes(3);
});

test("a kept summary that gives a free ride a workout is worked out again", async () => {
  const store = memoryFileStore();
  const free = ride(0, "Spin", { mode: "free" });
  const source = sourceOf([free]);
  const first = await loadCompleted(store, source, 250);
  expect(first.map((item) => item.workoutId)).toEqual([null]);
  // A damaged or edited file: the free ride's summary names a planned workout.
  const workoutId = "0b5c1a5e-1f6e-4c1e-9a43-6d2f0e3b7a11";
  await saveRideSummaries(
    store,
    first.map((item) => ({ ...item, workoutId })),
  );

  const [again] = await loadCompleted(store, source, 250);
  expect(again?.workoutId).toBeNull();
  expect(source.readRide).toHaveBeenCalledTimes(2);
});
