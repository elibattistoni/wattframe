import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

/**
 * The app's files: small text files in the app's private folder on the phone.
 * Nothing else in the app touches the file system.
 */
export interface FileStore {
  /**
   * The text of a file, or null if there is no text the app can use. `isValid` says whether
   * a text can be used. A file that cannot is set aside under another name, never deleted.
   * Rejects when the folder cannot be read at all: then nothing is known, and nothing must
   * be written.
   */
  read(name: string, isValid: (text: string) => boolean): Promise<string | null>;
  /**
   * Replaces the text of a file. The new text is written in full next to the file before
   * it takes the file's place, so a failed or interrupted write leaves a whole text behind.
   */
  write(name: string, text: string): Promise<void>;
}

/** The few file operations the store is built on: the plugin on the phone, a fake in tests. */
export interface Disk {
  /** The names of all files. Rejects if the folder cannot be read. */
  list(): Promise<string[]>;
  read(name: string): Promise<string>;
  /** Creates the file or replaces its text. */
  write(name: string, text: string): Promise<void>;
  /** Renames a file. A file already called `to` is replaced. */
  rename(from: string, to: string): Promise<void>;
}

const temporary = (name: string) => `${name}.tmp`;

export function fileStoreOn(disk: Disk): FileStore {
  /** Renames a file the app cannot use to a name no file has, so it is kept and not read again. */
  async function setAside(name: string, taken: Set<string>) {
    let aside = `${name}.unreadable-${Date.now()}`;
    while (taken.has(aside)) aside += "x";
    taken.add(aside);
    await disk.rename(name, aside);
  }

  return {
    async read(name, isValid) {
      const names = new Set(await disk.list());
      const hasFile = names.has(name);
      const hasTemporary = names.has(temporary(name));

      const text = hasFile ? await disk.read(name) : null;
      if (text !== null && isValid(text)) return text;

      // The file is missing or unusable. If a write was interrupted, the temporary file
      // holds a whole text: it becomes the file. It is checked first, like any file.
      const written = hasTemporary ? await disk.read(temporary(name)) : null;
      const recovered = written !== null && isValid(written);
      if (hasFile) await setAside(name, names);
      if (recovered) {
        await disk.rename(temporary(name), name);
        return written;
      }
      if (hasTemporary) await setAside(temporary(name), names);
      return null;
    },

    async write(name, text) {
      await disk.write(temporary(name), text);
      await disk.rename(temporary(name), name);
    },
  };
}

/**
 * The app's private folder, through Capacitor. On Android these are real files that the
 * native engine can read too; in a browser Capacitor keeps them in the browser's own
 * database, which is enough for development and the browser tests.
 *
 * Capacitor's rename is not one indivisible step: on Android it removes the old file and
 * then renames. If the app stops in between, read() finds the temporary file and uses it.
 */
function capacitorDisk(): Disk {
  const directory = Directory.Data;
  const encoding = Encoding.UTF8;
  return {
    async list() {
      const { files } = await Filesystem.readdir({ path: "", directory });
      return files.map((file) => file.name);
    },
    async read(name) {
      const { data } = await Filesystem.readFile({ path: name, directory, encoding });
      if (typeof data !== "string") throw new Error(`${name} was not read as text`);
      return data;
    },
    async write(name, text) {
      await Filesystem.writeFile({ path: name, data: text, directory, encoding });
    },
    async rename(from, to) {
      await Filesystem.rename({ from, to, directory });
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
    list: () => Promise.resolve([...map.keys()]),
    read: (name) => {
      const text = map.get(name);
      return text === undefined
        ? Promise.reject(new Error(`${name} does not exist`))
        : Promise.resolve(text);
    },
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
  };
}

/** The real store on a disk in memory, for tests. */
export function memoryFileStore(files: Record<string, string> = {}) {
  const disk = memoryDisk(files);
  return { ...fileStoreOn(disk), disk, files: disk.files };
}
