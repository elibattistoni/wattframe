import { expect, test } from "vitest";
import { memoryFileStore } from "./fileStore";
import { emptyProfile, loadProfile, saveProfile } from "./profileFile";

test("a new rider has no FTP", async () => {
  expect(await loadProfile(memoryFileStore())).toEqual({ ftp: null });
});

test("a saved profile is read back", async () => {
  const store = memoryFileStore();
  await saveProfile(store, { ftp: 205 });

  expect(await loadProfile(store)).toEqual({ ftp: 205 });
  expect(JSON.parse(store.files.get("profile.json") ?? "")).toEqual({ version: 1, ftp: 205 });
});

test.each([
  ["damaged text", '{"version":1,"ft'],
  ["a newer version", '{"version":2,"ftp":205}'],
  ["no version", '{"ftp":205}'],
  ["an FTP outside the limits", '{"version":1,"ftp":5000}'],
  ["an FTP that is not a number", '{"version":1,"ftp":"205"}'],
  ["not an object", "205"],
])("a file with %s is set aside, not deleted, and the rider starts new", async (_what, text) => {
  const store = memoryFileStore({ "profile.json": text });

  expect(await loadProfile(store)).toEqual(emptyProfile);
  expect([...store.files.entries()]).toEqual([
    [expect.stringMatching(/^profile\.json\.unreadable-[0-9a-f]{8}$/), text],
  ]);
});

test("if the storage cannot be read, loading fails and does not pretend the rider is new", async () => {
  const store = memoryFileStore({ "profile.json": '{"version":1,"ftp":205}' });
  store.disk.read = () => Promise.reject(new Error("the disk failed"));

  await expect(loadProfile(store)).rejects.toThrow("the disk failed");
});
