import { expect, test } from "vitest";
import { fileStoreOn, memoryDisk } from "./fileStore";

const isNumber = (text: string) => /^\d+$/.test(text);
const failure = new Error("the disk failed");
const failing = () => Promise.reject(failure);
const asideTexts = (files: Map<string, string>) =>
  [...files.entries()].filter(([name]) => name.includes(".unreadable-")).map(([, text]) => text);

test("a file that was written is read back, and no temporary file is left", async () => {
  const disk = memoryDisk();
  const store = fileStoreOn(disk);

  await store.write("ftp", "205", isNumber);
  await store.write("ftp", "210", isNumber);

  expect(await store.read("ftp", isNumber)).toBe("210");
  expect([...disk.files.keys()]).toEqual(["ftp"]);
});

test("no file reads as null", async () => {
  expect(await fileStoreOn(memoryDisk()).read("ftp", isNumber)).toBeNull();
});

test("if the storage cannot be read, reading fails: that is not the same as no file", async () => {
  const disk = memoryDisk({ ftp: "205", "ftp.tmp": "210" });
  disk.read = failing;

  await expect(fileStoreOn(disk).read("ftp", isNumber)).rejects.toThrow("the disk failed");

  expect([...disk.files.entries()]).toEqual([
    ["ftp", "205"],
    ["ftp.tmp", "210"],
  ]);
});

// Saving

test("if the new text cannot be written, the old file is untouched", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const write = disk.write;
  disk.write = failing;

  await expect(store.write("ftp", "210", isNumber)).rejects.toThrow("the disk failed");
  disk.write = write;

  expect(await store.read("ftp", isNumber)).toBe("205");
});

test("if the rename fails and changes nothing, the save fails and the old file stays", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const rename = disk.rename;
  disk.rename = failing;

  await expect(store.write("ftp", "210", isNumber)).rejects.toThrow("the disk failed");
  disk.rename = rename;

  // The text that was not saved waits in the temporary file and is replaced by the next write.
  expect(await store.read("ftp", isNumber)).toBe("205");
  await store.write("ftp", "220", isNumber);
  expect(await store.read("ftp", isNumber)).toBe("220");
  expect([...disk.files.keys()]).toEqual(["ftp"]);
});

test("if the rename fails after removing the old file (Android), the new text is made the file", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  disk.rename = (_from, to) => {
    disk.files.delete(to);
    return failing();
  };

  // The new text is what is left, and it is saved: the store says so.
  await store.write("ftp", "210", isNumber);

  expect([...disk.files.entries()]).toEqual([["ftp", "210"]]);
});

test("if the rename fails after putting the new text in place (browser), the save succeeded", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const rename = disk.rename;
  disk.rename = async (from, to) => {
    await rename(from, to);
    return failing();
  };

  await store.write("ftp", "210", isNumber);

  expect(await store.read("ftp", isNumber)).toBe("210");
});

test("if the rename removes both files (browser), the save fails and says so", async () => {
  const disk = memoryDisk();
  const store = fileStoreOn(disk);
  disk.rename = (from) => {
    disk.files.delete(from);
    return failing();
  };

  await expect(store.write("ftp", "210", isNumber)).rejects.toThrow("the disk failed");
});

test("a retry after a failed save never overwrites the only whole text", async () => {
  // Android: the rename removed the old file and failed, and the disk kept failing,
  // so only the temporary file is left, with 210.
  const disk = memoryDisk({ "ftp.tmp": "210" });
  const store = fileStoreOn(disk);
  const write = disk.write;
  // The retry fails while it writes the temporary file, and leaves a part of the text.
  disk.write = async (name, text) => {
    if (name !== "ftp.tmp") return write(name, text);
    await write(name, text.slice(0, 1));
    return failing();
  };

  await expect(store.write("ftp", "220", isNumber)).rejects.toThrow();
  disk.write = write;

  expect(await store.read("ftp", isNumber)).toBe("210");
});

// Recovery when reading

test("after a stop between removing the old file and renaming, the new text becomes the file", async () => {
  const disk = memoryDisk({ "ftp.tmp": "210" });

  expect(await fileStoreOn(disk).read("ftp", isNumber)).toBe("210");

  expect([...disk.files.entries()]).toEqual([["ftp", "210"]]);
});

test("a half-written file loses to a whole temporary file, and is kept aside", async () => {
  const disk = memoryDisk({ ftp: "2x", "ftp.tmp": "210" });

  expect(await fileStoreOn(disk).read("ftp", isNumber)).toBe("210");

  expect(disk.files.get("ftp")).toBe("210");
  expect(disk.files.has("ftp.tmp")).toBe(false);
  expect(asideTexts(disk.files)).toEqual(["2x"]);
});

test("a usable file wins over a leftover temporary file", async () => {
  const disk = memoryDisk({ ftp: "205", "ftp.tmp": "210" });

  expect(await fileStoreOn(disk).read("ftp", isNumber)).toBe("205");
});

test("unusable files are kept aside under names of their own, never lost or overwritten", async () => {
  const disk = memoryDisk({ ftp: "bad", "ftp.tmp": "worse" });
  const store = fileStoreOn(disk);

  expect(await store.read("ftp", isNumber)).toBeNull();
  disk.files.set("ftp", "also bad");
  expect(await store.read("ftp", isNumber)).toBeNull();

  expect(disk.files.has("ftp")).toBe(false);
  expect(disk.files.has("ftp.tmp")).toBe(false);
  expect(asideTexts(disk.files).sort()).toEqual(["also bad", "bad", "worse"]);
});

test("recovery copies before it removes: a failure at any step loses nothing", async () => {
  // Every disk operation of a recovery fails in turn; then the recovery is run again.
  const starts: Record<string, string>[] = [{ "ftp.tmp": "210" }, { ftp: "2x", "ftp.tmp": "210" }];
  for (const start of starts) {
    for (let failAt = 1; failAt <= 12; failAt += 1) {
      const disk = memoryDisk(start);
      const store = fileStoreOn(disk);
      const real = { write: disk.write, remove: disk.remove, rename: disk.rename };
      let calls = 0;
      const sometimes =
        <Args extends unknown[]>(work: (...args: Args) => Promise<void>) =>
        (...args: Args) => {
          calls += 1;
          return calls === failAt ? failing() : work(...args);
        };
      disk.write = sometimes(real.write);
      disk.remove = sometimes(real.remove);
      disk.rename = sometimes(real.rename);

      await store.read("ftp", isNumber).catch(() => undefined);
      Object.assign(disk, real);

      expect(await store.read("ftp", isNumber), `failure at step ${failAt}`).toBe("210");
    }
  }
});

test("an unusable file is still on the disk if keeping it aside fails", async () => {
  const disk = memoryDisk({ ftp: "bad" });
  const store = fileStoreOn(disk);
  const write = disk.write;
  disk.write = failing;

  await expect(store.read("ftp", isNumber)).rejects.toThrow("the disk failed");
  expect(disk.files.get("ftp")).toBe("bad");

  disk.write = write;
  expect(await store.read("ftp", isNumber)).toBeNull();
  expect(asideTexts(disk.files)).toEqual(["bad"]);
});

// One at a time

test("a second read waits for the first, and both get the text", async () => {
  const disk = memoryDisk({ "ftp.tmp": "210" });
  const store = fileStoreOn(disk);

  const both = await Promise.all([store.read("ftp", isNumber), store.read("ftp", isNumber)]);

  expect(both).toEqual(["210", "210"]);
});

test("a read that hangs half-way cannot set aside what a later save wrote", async () => {
  const disk = memoryDisk({ ftp: "from a newer version" });
  const store = fileStoreOn(disk);
  const write = disk.write;
  let release: () => void = () => undefined;
  // The first read stops just before it copies the unusable file aside.
  disk.write = (name, text) => {
    disk.write = write;
    return new Promise<void>((resolve) => (release = resolve)).then(() => write(name, text));
  };

  const first = store.read("ftp", isNumber);
  const second = store.read("ftp", isNumber);
  const save = store.write("ftp", "220", isNumber);
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();

  expect(await first).toBeNull();
  expect(await second).toBeNull();
  await save;
  expect(await store.read("ftp", isNumber)).toBe("220");
  expect(asideTexts(disk.files)).toEqual(["from a newer version"]);
});

test("a failed operation does not hold up the next one", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const read = disk.read;
  disk.read = failing;
  await expect(store.read("ftp", isNumber)).rejects.toThrow();
  disk.read = read;

  expect(await store.read("ftp", isNumber)).toBe("205");
});

test("a text that is cut short without an error is not put in the file's place", async () => {
  const disk = memoryDisk({ ftp: "205" });
  const store = fileStoreOn(disk);
  const write = disk.write;
  disk.write = (name, text) => write(name, text.slice(0, 1));

  await expect(store.write("ftp", "210", isNumber)).rejects.toThrow("not written in full");
  disk.write = write;

  expect(await store.read("ftp", isNumber)).toBe("205");
});
