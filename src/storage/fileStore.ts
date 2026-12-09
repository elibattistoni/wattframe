import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

/** Says whether a text read from a file can be used by the app. */
export type IsValid = (text: string) => boolean;

/**
 * The app's files: small text files in the app's private folder on the phone.
 * Nothing else in the app touches the file system. A store does one thing at a time:
 * a read or write that starts while another is running waits for it.
 */
export interface FileStore {
  /**
   * The text of a file, or null if there is no text the app can use. A file that cannot
   * be used is kept under another name, never lost. Rejects when the storage cannot be
   * read: then nothing is known, and nothing must be written.
   */
  read(name: string, isValid: IsValid): Promise<string | null>;
  /**
   * Replaces the text of a file. The new text is written in full next to the file before
   * it takes the file's place, so a failed or interrupted write leaves a whole text behind.
   * Resolves only when the file holds the new text.
   */
  write(name: string, text: string, isValid: IsValid): Promise<void>;
  /**
   * Removes a file, and a temporary copy a write may have left of it, so that the next read
   * finds none. Resolves when neither is on the disk; nothing to remove is not an error.
   */
  remove(name: string): Promise<void>;
}

/** The few file operations the store is built on: the plugin on the phone, a fake in tests. */
export interface Disk {
  /**
   * The text of a file; null only if the plugin reports that the file does not exist.
   * Rejects otherwise.
   */
  read(name: string): Promise<string | null>;
  /** Creates the file or replaces its text. */
  write(name: string, text: string): Promise<void>;
  /**
   * Renames a file onto another. Not one indivisible step: it can fail with the old file
   * already gone, or with the new one already in place. Used only where a whole copy
   * stays behind in either case.
   */
  rename(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const temporary = (name: string) => `${name}.tmp`;

/** Eight hexadecimal digits that stand for a text (FNV-1a), for file names. */
function markOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function fileStoreOn(disk: Disk): FileStore {
  /** Writes a text and checks that it arrived. */
  async function copyTo(name: string, text: string) {
    await disk.write(name, text);
    if ((await disk.read(name)) !== text) throw new Error(`${name} was not written in full`);
  }

  /**
   * Copies a text the app cannot use to a name of its own, so it is kept and not read
   * again. The name comes from the text: the same text is kept once, however often a
   * later step fails and this one is repeated, and different texts get different names.
   */
  async function keepAside(name: string, text: string) {
    let aside = `${name}.unreadable-${markOf(text)}`;
    for (;;) {
      const kept = await disk.read(aside);
      if (kept === text) return;
      if (kept === null) break;
      aside += "x";
    }
    await copyTo(aside, text);
  }

  /**
   * Brings the file to rest and returns its text, or null if there is none to use.
   * At rest the file is usable or absent, and the temporary file holds nothing that is
   * needed. Every step first makes a copy and only then removes the original, so a
   * failure at any point leaves every whole text on the disk, and the next call repeats it.
   */
  async function settle(name: string, isValid: IsValid): Promise<string | null> {
    const text = await disk.read(name);
    if (text !== null && isValid(text)) return text;

    // The file is missing or unusable. If a write was interrupted, the temporary file
    // holds a whole text: it becomes the file. It is checked first, like any file.
    const written = await disk.read(temporary(name));
    if (text !== null) await keepAside(name, text);
    if (written !== null && isValid(written)) {
      await copyTo(name, written);
      await disk.remove(temporary(name));
      return written;
    }
    if (text !== null) await disk.remove(name);
    if (written !== null) {
      await keepAside(temporary(name), written);
      await disk.remove(temporary(name));
    }
    return null;
  }

  async function replace(name: string, text: string, isValid: IsValid) {
    // The temporary file may hold the only whole text (an earlier write that stopped
    // half-way): it is made the file before its name is used again.
    await settle(name, isValid);
    try {
      await copyTo(temporary(name), text);
      await disk.rename(temporary(name), name);
    } catch (error) {
      // A step can fail after it did its work: the check of the temporary file after the
      // text was written, the rename after it removed the old file or put the new one in
      // place. What is on the disk decides: if the file now holds the new text, it is saved.
      // If that cannot be established either, the save is reported as failed.
      const now = await settle(name, isValid).catch(() => undefined);
      if (now !== text) throw error;
    }
  }

  async function removeAll(name: string) {
    // The temporary copy first: left behind alone, it would become the file at the next read.
    for (const file of [temporary(name), name]) {
      if ((await disk.read(file)) !== null) await disk.remove(file);
    }
  }

  // One operation at a time: two that run together could move files under each other.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
    const run = last.then(work);
    last = run.catch(() => undefined);
    return run;
  }

  return {
    read: (name, isValid) => inTurn(() => settle(name, isValid)),
    write: (name, text, isValid) => inTurn(() => replace(name, text, isValid)),
    remove: (name) => inTurn(() => removeAll(name)),
  };
}

/**
 * How the plugin says that a file does not exist: an error code on Android, a fixed
 * message in a browser. Any other error means the storage could not be read. On Android
 * the plugin asks the system whether the file exists, and the system can also say no for a
 * folder it cannot reach; telling those apart needs native code.
 */
function saysFileIsMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === "OS-PLUG-FILE-0008" || message === "File does not exist.";
}

/**
 * The app's private folder, through Capacitor. On Android these are real files that the
 * native engine can read too; in a browser Capacitor keeps them in the browser's own
 * database, which is enough for development and the browser tests.
 */
export function capacitorDisk(): Disk {
  const directory = Directory.Data;
  const encoding = Encoding.UTF8;
  return {
    async read(name) {
      try {
        const { data } = await Filesystem.readFile({ path: name, directory, encoding });
        if (typeof data !== "string") throw new Error(`${name} was not read as text`);
        return data;
      } catch (error) {
        // Not a folder listing: Android can report a folder it failed to read as empty.
        if (saysFileIsMissing(error)) return null;
        throw error;
      }
    },
    async write(name, text) {
      await Filesystem.writeFile({ path: name, data: text, directory, encoding });
    },
    async rename(from, to) {
      await Filesystem.rename({ from, to, directory });
    },
    async remove(name) {
      await Filesystem.deleteFile({ path: name, directory });
    },
  };
}

export function capacitorFileStore(): FileStore {
  return fileStoreOn(capacitorDisk());
}

/** A disk kept in memory, for tests. Its functions can be replaced to make a step fail. */
export function memoryDisk(files: Record<string, string> = {}): Disk & {
  files: Map<string, string>;
} {
  const map = new Map(Object.entries(files));
  return {
    files: map,
    read: (name) => Promise.resolve(map.get(name) ?? null),
    write: (name, text) => {
      map.set(name, text);
      return Promise.resolve();
    },
    rename: (from, to) => {
      const text = map.get(from);
      if (text === undefined) return Promise.reject(new Error(`${from} does not exist`));
      map.delete(from);
      map.set(to, text);
      return Promise.resolve();
    },
    remove: (name) => {
      map.delete(name);
      return Promise.resolve();
    },
  };
}

/** The real store on a disk in memory, for tests. */
export function memoryFileStore(files: Record<string, string> = {}) {
  const disk = memoryDisk(files);
  return { ...fileStoreOn(disk), disk, files: disk.files };
}
