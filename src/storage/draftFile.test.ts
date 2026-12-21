import { expect, test } from "vitest";
import type { Block } from "../domain/workout";
import { emptyDraft, loadDraft, saveDraft } from "./draftFile";
import { memoryFileStore } from "./fileStore";

const blocks: Block[] = [
  { type: "steady", power: 135 / 205, seconds: 600 },
  { type: "steady", power: 1.5, seconds: 30 },
];

test("without a file the Builder starts empty", async () => {
  expect(await loadDraft(memoryFileStore())).toEqual({ blocks: [] });
});

test("a saved draft is read back, block for block", async () => {
  const store = memoryFileStore();
  await saveDraft(store, { blocks });

  expect(await loadDraft(store)).toEqual({ blocks });
  expect(JSON.parse(store.files.get("draft.json") ?? "")).toEqual({ version: 1, blocks });
});

test("an emptied draft is saved as an empty list", async () => {
  const store = memoryFileStore();
  await saveDraft(store, { blocks });
  await saveDraft(store, emptyDraft);

  expect(JSON.parse(store.files.get("draft.json") ?? "")).toEqual({ version: 1, blocks: [] });
  expect(await loadDraft(store)).toEqual(emptyDraft);
});

test("what a file holds beside the known fields of a block is not kept", async () => {
  const store = memoryFileStore({
    "draft.json": '{"version":1,"blocks":[{"type":"steady","power":0.5,"seconds":600,"extra":1}]}',
  });

  expect(await loadDraft(store)).toEqual({
    blocks: [{ type: "steady", power: 0.5, seconds: 600 }],
  });
});

test.each([
  ["damaged text", '{"version":1,"blo'],
  ["a newer version", '{"version":2,"blocks":[]}'],
  ["no list of blocks", '{"version":1}'],
  ["a block it does not know", '{"version":1,"blocks":[{"type":"ramp","seconds":600}]}'],
  [
    "a block with a power above the limit",
    '{"version":1,"blocks":[{"type":"steady","power":2,"seconds":600}]}',
  ],
  ["not an object", "[]"],
])(
  "a file with %s is set aside, not deleted, and the Builder starts empty",
  async (_what, text) => {
    const store = memoryFileStore({ "draft.json": text });

    expect(await loadDraft(store)).toEqual(emptyDraft);
    expect([...store.files.entries()]).toEqual([
      [expect.stringMatching(/^draft\.json\.unreadable-[0-9a-f]{8}$/), text],
    ]);
  },
);

test("a draft that could not be read back is refused, and the saved one stays", async () => {
  const store = memoryFileStore();
  const good: Block[] = [{ type: "steady", power: 0.66, seconds: 600 }];
  await saveDraft(store, { blocks: good });

  for (const bad of [
    { type: "steady", power: 308 / 205, seconds: 600 },
    { type: "steady", power: 0.66, seconds: 45.5 },
    { type: "steady", power: Number.NaN, seconds: 600 },
  ] as Block[]) {
    await expect(saveDraft(store, { blocks: [...good, bad] })).rejects.toThrow();
  }

  expect(await loadDraft(store)).toEqual({ blocks: good });
  expect([...store.files.keys()]).toEqual(["draft.json"]);
});

test("if the storage cannot be read, loading fails and does not pretend the Builder is empty", async () => {
  const store = memoryFileStore({ "draft.json": '{"version":1,"blocks":[]}' });
  store.disk.read = () => Promise.reject(new Error("the disk failed"));

  await expect(loadDraft(store)).rejects.toThrow("the disk failed");
});

test("a draft that edits a planned workout keeps which one, and one without it is a new workout", async () => {
  const store = memoryFileStore();
  const editing = "11111111-1111-4111-8111-111111111111";
  await saveDraft(store, { blocks, editing });

  expect(await loadDraft(store)).toEqual({ blocks, editing });
  expect(JSON.parse(store.files.get("draft.json") ?? "")).toEqual({ version: 1, blocks, editing });

  await saveDraft(store, { blocks });
  expect(await loadDraft(store)).toEqual({ blocks });
  expect(JSON.parse(store.files.get("draft.json") ?? "")).toEqual({ version: 1, blocks });
});

test("an editing id that is not an id is dropped; the blocks stay, as a new workout", async () => {
  const text = JSON.stringify({ version: 1, blocks, editing: "../profile" });
  const store = memoryFileStore({ "draft.json": text });

  expect(await loadDraft(store)).toEqual({ blocks });
});

test("a draft with a warm-up and a cool-down is read back, ramps and all", async () => {
  const store = memoryFileStore();
  const ramps: Block[] = [
    { type: "warm-up", from: 0.45, to: 0.75, seconds: 600 },
    blocks[0] as Block,
    { type: "cool-down", from: 0.65, to: 0.4, seconds: 480 },
  ];
  await saveDraft(store, { blocks: ramps });
  expect(await loadDraft(store)).toEqual({ blocks: ramps });
});

test("a draft written before ramps existed still loads", async () => {
  const store = memoryFileStore({
    "draft.json": JSON.stringify({
      version: 1,
      blocks: [{ type: "steady", power: 0.5, seconds: 600 }],
    }),
  });
  expect(await loadDraft(store)).toEqual({
    blocks: [{ type: "steady", power: 0.5, seconds: 600 }],
  });
});

test("a draft with its own FTP keeps it; without one it follows the Profile", async () => {
  const store = memoryFileStore();
  await saveDraft(store, { blocks, ftp: 220 });
  expect(await loadDraft(store)).toEqual({ blocks, ftp: 220 });
  expect(JSON.parse(store.files.get("draft.json") ?? "")).toEqual({ version: 1, blocks, ftp: 220 });

  await saveDraft(store, { blocks });
  expect(await loadDraft(store)).toEqual({ blocks });
  expect(JSON.parse(store.files.get("draft.json") ?? "")).not.toHaveProperty("ftp");
});

test("an FTP that is not one is dropped; the blocks stay, following the Profile", async () => {
  for (const ftp of [40, 601, 220.5, "220", null]) {
    const store = memoryFileStore({ "draft.json": JSON.stringify({ version: 1, blocks, ftp }) });
    expect(await loadDraft(store), JSON.stringify(ftp)).toEqual({ blocks });
  }
});

test("a draft with an FTP out of the limits is refused, and the saved one stays", async () => {
  const store = memoryFileStore();
  await saveDraft(store, { blocks, ftp: 220 });
  await expect(saveDraft(store, { blocks, ftp: 700 })).rejects.toThrow("cannot read back");
  expect(await loadDraft(store)).toEqual({ blocks, ftp: 220 });
});

test("a draft with intervals is read back, every round's part and all", async () => {
  const store = memoryFileStore();
  const withIntervals: Block[] = [
    blocks[0] as Block,
    {
      type: "intervals",
      steps: [
        { power: 189 / 205, seconds: 705 },
        { power: 103 / 205, seconds: 45 },
      ],
      repeats: 3,
    },
  ];
  await saveDraft(store, { blocks: withIntervals });
  expect(await loadDraft(store)).toEqual({ blocks: withIntervals });
});

test("a draft whose intervals have a work and a recovery opens with two steps", async () => {
  const work = { power: 189 / 205, seconds: 705 };
  const recovery = { power: 103 / 205, seconds: 45 };
  const store = memoryFileStore({
    "draft.json": JSON.stringify({
      version: 1,
      blocks: [{ type: "intervals", work, recovery, repeats: 3 }],
      ftp: 220,
    }),
  });
  const draft = await loadDraft(store);
  expect(draft).toEqual({
    blocks: [{ type: "intervals", steps: [work, recovery], repeats: 3 }],
    ftp: 220,
  });
  // Saved again it has the new shape, and still opens.
  await saveDraft(store, draft);
  expect(await loadDraft(store)).toEqual(draft);
});

test("a draft with intervals outside the limits is not used", async () => {
  const store = memoryFileStore({
    "draft.json": JSON.stringify({
      version: 1,
      blocks: [
        {
          type: "intervals",
          steps: [
            { power: 0.9, seconds: 14 },
            { power: 0.5, seconds: 60 },
          ],
          repeats: 3,
        },
      ],
    }),
  });
  expect(await loadDraft(store)).toEqual({ blocks: [] });
});

test("an imported workout's name is kept with the draft; a name the app would not save is dropped", async () => {
  const store = memoryFileStore();
  const blocks: Block[] = [{ type: "steady", power: 0.66, seconds: 433 }];
  await saveDraft(store, { blocks, name: "Sweet Spot 3×12" });
  expect(await loadDraft(store)).toEqual({ blocks, name: "Sweet Spot 3×12" });

  // Refused rather than written: it would be dropped on reading.
  await expect(saveDraft(store, { blocks, name: " padded " })).rejects.toThrow();
  await expect(saveDraft(store, { blocks, name: "x".repeat(61) })).rejects.toThrow();

  // A file written by hand keeps its blocks without the name.
  const handWritten = memoryFileStore({
    "draft.json": JSON.stringify({ version: 1, blocks, name: "" }),
  });
  expect(await loadDraft(handWritten)).toEqual({ blocks });
});
