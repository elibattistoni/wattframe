import { expect, test } from "vitest";
import { memoryFileStore } from "./fileStore";
import { cleanName, cutName, emptyProfile, loadProfile, saveProfile } from "./profileFile";

test("a new rider has no FTP", async () => {
  expect(await loadProfile(memoryFileStore())).toEqual({ ftp: null, name: null });
});

test("a saved profile is read back", async () => {
  const store = memoryFileStore();
  await saveProfile(store, { ftp: 205, name: "Elisa" });

  expect(await loadProfile(store)).toEqual({ ftp: 205, name: "Elisa" });
  expect(JSON.parse(store.files.get("profile.json") ?? "")).toEqual({
    version: 1,
    ftp: 205,
    name: "Elisa",
  });
});

test("a file written before the name existed is read, with no name", async () => {
  const store = memoryFileStore({ "profile.json": '{"version":1,"ftp":205}' });

  expect(await loadProfile(store)).toEqual({ ftp: 205, name: null });
});

test("a typed name is trimmed and cut to 40 characters; nothing left means no name", () => {
  expect(cleanName("  Elisa  ")).toBe("Elisa");
  expect(cleanName("   ")).toBeNull();
  expect(cleanName("x".repeat(60))).toBe("x".repeat(40));
  expect(cleanName(`${"x".repeat(39)} yz`)).toBe("x".repeat(39));
});

test("the limit counts characters as a reader sees them and never cuts one in half", async () => {
  // 40 characters, the last one an emoji that takes two units in a JavaScript string.
  const full = `${"x".repeat(39)}🚴`;
  expect(cleanName(full)).toBe(full);
  expect(cleanName(`${full}y`)).toBe(full);
  expect(cleanName(`${"x".repeat(40)}🚴`)).toBe("x".repeat(40));
  // A family emoji is one character made of five.
  expect(cleanName(`${"x".repeat(39)}👩‍👩‍👧z`)).toBe(`${"x".repeat(39)}👩‍👩‍👧`);
  expect(cutName("é".repeat(41))).toBe("é".repeat(40));

  const store = memoryFileStore();
  await saveProfile(store, { ftp: null, name: full });
  expect(await loadProfile(store)).toEqual({ ftp: null, name: full });
});

test.each([
  ["damaged text", '{"version":1,"ft'],
  ["a newer version", '{"version":2,"ftp":205}'],
  ["no version", '{"ftp":205}'],
  ["an FTP outside the limits", '{"version":1,"ftp":5000}'],
  ["an FTP that is not a number", '{"version":1,"ftp":"205"}'],
  ["not an object", "205"],
  ["a name that is not text", '{"version":1,"ftp":205,"name":7}'],
  ["a name that is too long", `{"version":1,"ftp":205,"name":"${"x".repeat(41)}"}`],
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
