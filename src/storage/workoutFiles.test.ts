import { expect, test } from "vitest";
import type { Block } from "../domain/workout";
import { memoryFileStore } from "./fileStore";
import {
  deleteWorkout,
  loadWorkouts,
  newWorkoutId,
  saveWorkout,
  type Workout,
} from "./workoutFiles";

const blocks: Block[] = [
  { type: "steady", power: 100 / 205, seconds: 600 },
  { type: "steady", power: 135 / 205, seconds: 3600 },
];
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const workout = (id: string, name: string, created = "2026-12-05T10:00:00.000Z"): Workout => ({
  id,
  name,
  created,
  blocks,
  tags: [],
});
const fileOf = (id: string) => `workout-${id}.json`;

test("without files there are no workouts", async () => {
  expect(await loadWorkouts(memoryFileStore())).toEqual([]);
});

test("a saved workout has a file of its own and a line in the index, and is read back", async () => {
  const store = memoryFileStore();
  const first = workout(A, "60′ Endurance");
  await saveWorkout(store, first, []);

  expect([...store.files.keys()].sort()).toEqual([fileOf(A), "workouts.json"]);
  expect(JSON.parse(store.files.get("workouts.json") ?? "")).toEqual({ version: 1, ids: [A] });
  expect(JSON.parse(store.files.get(fileOf(A)) ?? "")).toEqual({ version: 1, ...first });
  expect(await loadWorkouts(store)).toEqual([first]);
});

test("workouts are read in the order they were saved", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  const second = workout(B, "Second", "2026-12-06T10:00:00.000Z");
  await saveWorkout(store, first, []);
  await saveWorkout(store, second, [first]);

  expect(await loadWorkouts(store)).toEqual([first, second]);
});

test("a new id is one the files accept, and no two are the same", async () => {
  const ids = Array.from({ length: 20 }, newWorkoutId);
  expect(new Set(ids).size).toBe(20);

  const store = memoryFileStore();
  await saveWorkout(store, workout(ids[0] ?? "", "Named"), []);
  expect(await loadWorkouts(store)).toHaveLength(1);
});

test("a workout whose file is gone or cannot be used is left out; the others are still there", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  const second = workout(B, "Second");
  await saveWorkout(store, first, []);
  await saveWorkout(store, second, [first]);

  store.files.set(fileOf(A), "{ not json");
  expect(await loadWorkouts(store)).toEqual([second]);
  // The store keeps what it could not use, under another name.
  expect([...store.files.keys()].some((name) => name.startsWith(`${fileOf(A)}.unreadable-`))).toBe(
    true,
  );

  store.files.delete(fileOf(B));
  expect(await loadWorkouts(store)).toEqual([]);
});

test("the next save drops a workout that could not be read from the index", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  await saveWorkout(store, first, []);
  store.files.set(fileOf(A), "{ not json");
  const known = await loadWorkouts(store);

  const second = workout(B, "Second");
  await saveWorkout(store, second, known);

  expect(JSON.parse(store.files.get("workouts.json") ?? "")).toEqual({ version: 1, ids: [B] });
  expect(await loadWorkouts(store)).toEqual([second]);
});

test("an index that cannot be used is set aside, and the list starts empty", async () => {
  for (const text of [
    "nonsense",
    JSON.stringify({ version: 2, ids: [] }),
    JSON.stringify({ version: 1, ids: "none" }),
    JSON.stringify({ version: 1 }),
    JSON.stringify({ version: 1, ids: [42, "../profile"] }),
  ]) {
    const store = memoryFileStore({ "workouts.json": text });
    expect(await loadWorkouts(store)).toEqual([]);
    expect(store.files.has("workouts.json")).toBe(false);
    expect([...store.files.values()]).toEqual([text]);
  }
});

test("an index whose lines are all bad gives way to a whole index a write left behind", async () => {
  const first = workout(A, "First");
  const store = memoryFileStore({
    "workouts.json": JSON.stringify({ version: 1, ids: [42] }),
    "workouts.json.tmp": JSON.stringify({ version: 1, ids: [A] }),
    [fileOf(A)]: JSON.stringify({ version: 1, ...first }),
  });

  const known = await loadWorkouts(store);
  expect(known).toEqual([first]);

  await saveWorkout(store, workout(B, "Second"), known);
  expect(JSON.parse(store.files.get("workouts.json") ?? "")).toEqual({ version: 1, ids: [A, B] });
});

test("an empty index is a list without workouts, not a damaged file", async () => {
  const text = JSON.stringify({ version: 1, ids: [] });
  const store = memoryFileStore({ "workouts.json": text });
  expect(await loadWorkouts(store)).toEqual([]);
  expect(store.files.get("workouts.json")).toBe(text);
});

test("a bad or repeated line in the index is skipped; the other workouts stay, also after the next save", async () => {
  const C = "33333333-3333-4333-8333-333333333333";
  const first = workout(A, "First");
  const second = workout(B, "Second");
  const store = memoryFileStore({
    "workouts.json": JSON.stringify({ version: 1, ids: [A, "../profile", A, 5, B] }),
    [fileOf(A)]: JSON.stringify({ version: 1, ...first }),
    [fileOf(B)]: JSON.stringify({ version: 1, ...second }),
  });

  const known = await loadWorkouts(store);
  expect(known).toEqual([first, second]);
  // The index is used as it is: nothing is set aside.
  expect([...store.files.keys()].some((name) => name.includes("unreadable"))).toBe(false);

  const third = workout(C, "Third");
  await saveWorkout(store, third, known);
  expect(JSON.parse(store.files.get("workouts.json") ?? "")).toEqual({
    version: 1,
    ids: [A, B, C],
  });
  expect(await loadWorkouts(store)).toEqual([first, second, third]);
});

test("a file is only a workout if everything in it is one", async () => {
  const good = { version: 1, ...workout(A, "Good") };
  for (const changed of [
    { version: 2 },
    { id: B },
    { name: "" },
    { name: " padded " },
    { name: "x".repeat(61) },
    { name: 5 },
    { created: "yesterday" },
    { created: "2026-12-05" },
    { blocks: [] },
    { blocks: [{ type: "steady", power: 2, seconds: 600 }] },
    { blocks: "none" },
    { tags: [1] },
    { ftp: 49 },
    { ftp: 601 },
    { ftp: 220.5 },
    { ftp: "220" },
    { ftp: null },
  ]) {
    const store = memoryFileStore({
      "workouts.json": JSON.stringify({ version: 1, ids: [A] }),
      [fileOf(A)]: JSON.stringify({ ...good, ...changed }),
    });
    expect(await loadWorkouts(store), JSON.stringify(changed)).toEqual([]);
  }
});

test("what a file holds beside the known fields is not kept, and a file without tags has none", async () => {
  const { id, name, created } = workout(A, "Plain");
  const withoutTags = { id, name, created };
  const store = memoryFileStore({
    "workouts.json": JSON.stringify({ version: 1, ids: [A] }),
    [fileOf(A)]: JSON.stringify({
      version: 1,
      ...withoutTags,
      colour: "red",
      blocks: blocks.map((block) => ({ ...block, note: "easy" })),
    }),
  });

  expect(await loadWorkouts(store)).toEqual([workout(A, "Plain")]);
});

test("a workout that could not be read back is refused, and nothing is written", async () => {
  const store = memoryFileStore();
  for (const bad of [
    workout("not-an-id", "Named"),
    workout("../profile", "Named"),
    workout(A, ""),
    workout(A, " padded "),
    workout(A, "Named", "2026-12-05"),
    { ...workout(A, "Named"), blocks: [] },
    { ...workout(A, "Named"), blocks: [{ type: "steady", power: 1.6, seconds: 600 } as Block] },
  ]) {
    await expect(saveWorkout(store, bad, [])).rejects.toThrow();
  }
  expect(store.files.size).toBe(0);
});

test("if the index cannot be written the workout is not listed, and saving again with the same id lists it once", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  await saveWorkout(store, first, []);

  const second = workout(B, "Second");
  const write = store.write;
  store.write = (name, ...rest) =>
    name === "workouts.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);
  await expect(saveWorkout(store, second, [first])).rejects.toThrow("disk full");
  // Its file is there, but the list on the phone is what it was.
  expect(store.files.has(fileOf(B))).toBe(true);
  expect(await loadWorkouts(store)).toEqual([first]);

  store.write = write;
  await saveWorkout(store, second, [first]);
  expect(JSON.parse(store.files.get("workouts.json") ?? "")).toEqual({ version: 1, ids: [A, B] });
  expect(await loadWorkouts(store)).toEqual([first, second]);
});

test("if the storage cannot be read, loading fails and does not pretend there are no workouts", async () => {
  const store = memoryFileStore();
  await saveWorkout(store, workout(A, "First"), []);

  store.disk.read = () => Promise.reject(new Error("storage is not ready"));
  await expect(loadWorkouts(store)).rejects.toThrow("storage is not ready");

  // Also when only a workout's own file cannot be read: the list is not shown shorter.
  const read = store.files.get.bind(store.files);
  store.disk.read = (name) =>
    name === fileOf(A)
      ? Promise.reject(new Error("storage is not ready"))
      : Promise.resolve(read(name) ?? null);
  await expect(loadWorkouts(store)).rejects.toThrow("storage is not ready");
});

test("saving a listed workout again replaces its file and keeps its place in the list", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  const second = workout(B, "Second");
  await saveWorkout(store, first, []);
  await saveWorkout(store, second, [first]);

  const renamed = { ...first, name: "Renamed", blocks: [blocks[1] as Block] };
  await saveWorkout(store, renamed, [first, second]);

  expect(await loadWorkouts(store)).toEqual([renamed, second]);
  expect([...store.files.keys()].filter((name) => name.startsWith("workout-"))).toHaveLength(2);
});

test("saving a listed workout again writes only its file: an index that cannot be written does not matter", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  const second = workout(B, "Second");
  await saveWorkout(store, first, []);
  await saveWorkout(store, second, [first]);

  const write = store.write;
  store.write = (name, ...rest) =>
    name === "workouts.json" ? Promise.reject(new Error("disk full")) : write(name, ...rest);
  const renamed = { ...first, name: "Renamed" };
  await saveWorkout(store, renamed, [first, second]);

  expect(await loadWorkouts(store)).toEqual([renamed, second]);
});

test("a deleted workout leaves the index first, then its file goes", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  const second = workout(B, "Second");
  await saveWorkout(store, first, []);
  await saveWorkout(store, second, [first]);

  await deleteWorkout(store, A, [first, second]);

  expect(await loadWorkouts(store)).toEqual([second]);
  expect(store.files.has(fileOf(A))).toBe(false);
});

test("if the index cannot be written, a delete changes nothing", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  await saveWorkout(store, first, []);
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));

  await expect(deleteWorkout(store, A, [first])).rejects.toThrow("disk full");

  store.write = write;
  expect(await loadWorkouts(store)).toEqual([first]);
});

test("if the file cannot be removed, the workout is deleted all the same", async () => {
  const store = memoryFileStore();
  const first = workout(A, "First");
  await saveWorkout(store, first, []);
  store.disk.remove = () => Promise.reject(new Error("busy"));

  await deleteWorkout(store, A, [first]);

  expect(await loadWorkouts(store)).toEqual([]);
  // Left on the phone, but no list names it.
  expect(store.files.has(fileOf(A))).toBe(true);
});

test("a workout with a custom FTP keeps it; one without follows the Profile and writes none", async () => {
  const store = memoryFileStore();
  const own = { ...workout(A, "Own FTP"), ftp: 220 };
  const plain = workout(B, "Follows");
  await saveWorkout(store, own, []);
  await saveWorkout(store, plain, [own]);

  expect(JSON.parse(store.files.get(fileOf(A)) ?? "")).toEqual({ version: 1, ...own });
  expect(JSON.parse(store.files.get(fileOf(B)) ?? "")).not.toHaveProperty("ftp");
  const [readOwn, readPlain] = await loadWorkouts(store);
  expect(readOwn).toEqual(own);
  expect(readPlain).toEqual(plain);
  expect(readPlain).not.toHaveProperty("ftp");
});

test("a workout file written before workouts had an FTP still loads, and follows the Profile", async () => {
  const { id, name, created, tags } = workout(A, "Old");
  const store = memoryFileStore({
    "workouts.json": JSON.stringify({ version: 1, ids: [A] }),
    [fileOf(A)]: JSON.stringify({ version: 1, id, name, created, blocks, tags }),
  });

  const [read] = await loadWorkouts(store);
  expect(read).toEqual(workout(A, "Old"));
  expect(read).not.toHaveProperty("ftp");
});

test("a workout with an FTP out of the limits is refused, and nothing is written", async () => {
  const store = memoryFileStore();
  await expect(saveWorkout(store, { ...workout(A, "Too low"), ftp: 40 }, [])).rejects.toThrow(
    "cannot read back",
  );
  expect(store.files.size).toBe(0);
});

test("a workout with intervals is saved and read back, rounds and all", async () => {
  const store = memoryFileStore();
  const sweetSpot: Workout = {
    ...workout(A, "Sweet Spot 3×12"),
    blocks: [
      { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
      {
        type: "intervals",
        steps: [
          { power: 189 / 205, seconds: 720 },
          { power: 103 / 205, seconds: 240 },
        ],
        repeats: 3,
      },
      { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
    ],
  };
  await saveWorkout(store, sweetSpot, []);
  expect(await loadWorkouts(store)).toEqual([sweetSpot]);
});

test("a workout saved with a work and a recovery opens unchanged, as two steps", async () => {
  const id = "33333333-3333-4333-8333-333333333333";
  const work = { power: 189 / 205, seconds: 720 };
  const recovery = { power: 103 / 205, seconds: 240 };
  const saved = {
    id,
    name: "Sweet Spot 3×12",
    created: "2026-12-05T10:00:00.000Z",
    blocks: [
      { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
      { type: "intervals", work, recovery, repeats: 3 },
    ],
    ftp: 220,
    tags: [],
  };
  const store = memoryFileStore({
    "workouts.json": JSON.stringify({ version: 1, ids: [id] }),
    [`workout-${id}.json`]: JSON.stringify({ version: 1, ...saved }),
  });
  expect(await loadWorkouts(store)).toEqual([
    {
      ...saved,
      blocks: [saved.blocks[0], { type: "intervals", steps: [work, recovery], repeats: 3 }],
    },
  ]);
});
