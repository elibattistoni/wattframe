import { expect, test } from "vitest";
import { fileStoreOn, memoryDisk } from "./fileStore";

const isNumber = (text: string) => /^\d+$/.test(text);
const failing = () => Promise.reject(new Error("the disk failed"));
const asideNames = (files: Map<string, string>) =>
  [...files.keys()].filter((name) => name.includes(".unreadable-"));

test("a file that was written is read back, and no temporary file is left", async () => {
  const disk = memoryDisk();
  const store = fileStoreOn(disk);

  await store.write("ftp", "205");
  await store.write("ftp", "210");

  expect(await store.read("ftp", isNumber)).toBe("210");
  expect([...disk.files.keys()]).toEqual(["ftp"]);
});

test("no file reads as null", async () => {
  expect(await fileStoreOn(memoryDisk()).read("ftp", isNumber)).toBeNull();
});

test("if the new text cannot be written, the old file is untouched", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  disk.write = failing;

  await expect(store.write("ftp", "210")).rejects.toThrow("the disk failed");

  expect(await store.read("ftp", isNumber)).toBe("205");
});

test("if the new text cannot take the file's place, the old file is untouched", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const rename = disk.rename;
  disk.rename = failing;

  await expect(store.write("ftp", "210")).rejects.toThrow("the disk failed");
  disk.rename = rename;

  // The old text is still the file; the text that was not saved waits in the temporary file
  // and is replaced by the next write.
  expect(await store.read("ftp", isNumber)).toBe("205");
  await store.write("ftp", "220");
  expect(await store.read("ftp", isNumber)).toBe("220");
  expect([...disk.files.keys()]).toEqual(["ftp"]);
});

test("after a stop between removing the old file and renaming, the new text becomes the file", async () => {
  const disk = memoryDisk({ "ftp.tmp": "210" });
  const store = fileStoreOn(disk);

  expect(await store.read("ftp", isNumber)).toBe("210");

  // It was made the file itself, so the next write cannot destroy the only copy.
  expect([...disk.files.entries()]).toEqual([["ftp", "210"]]);
  disk.write = failing;
  await expect(store.write("ftp", "220")).rejects.toThrow();
  expect(await store.read("ftp", isNumber)).toBe("210");
});

test("a half-written file loses to a whole temporary file, and is kept aside", async () => {
  const disk = memoryDisk({ ftp: "2x", "ftp.tmp": "210" });

  expect(await fileStoreOn(disk).read("ftp", isNumber)).toBe("210");

  expect(disk.files.get("ftp")).toBe("210");
  expect(asideNames(disk.files).map((name) => disk.files.get(name))).toEqual(["2x"]);
});

test("a usable file wins over a leftover temporary file", async () => {
  const disk = memoryDisk({ ftp: "205", "ftp.tmp": "210" });

  expect(await fileStoreOn(disk).read("ftp", isNumber)).toBe("205");
});

test("unusable files are set aside under names of their own, never deleted or overwritten", async () => {
  const disk = memoryDisk({ ftp: "bad", "ftp.tmp": "worse" });
  const store = fileStoreOn(disk);

  expect(await store.read("ftp", isNumber)).toBeNull();
  await store.write("ftp", "also bad");
  expect(await store.read("ftp", isNumber)).toBeNull();

  expect(disk.files.has("ftp")).toBe(false);
  expect(disk.files.has("ftp.tmp")).toBe(false);
  const aside = asideNames(disk.files);
  expect(new Set(aside).size).toBe(3);
  expect(aside.map((name) => disk.files.get(name)).sort()).toEqual(["also bad", "bad", "worse"]);
});

test("if the folder cannot be listed, reading fails: that is not the same as no file", async () => {
  const disk = memoryDisk({ ftp: "205" });
  disk.list = failing;

  await expect(fileStoreOn(disk).read("ftp", isNumber)).rejects.toThrow("the disk failed");
});

test("if the file cannot be read, reading fails and nothing is moved", async () => {
  const disk = memoryDisk({ ftp: "205", "ftp.tmp": "210" });
  disk.read = failing;

  await expect(fileStoreOn(disk).read("ftp", isNumber)).rejects.toThrow("the disk failed");

  expect([...disk.files.keys()]).toEqual(["ftp", "ftp.tmp"]);
});
