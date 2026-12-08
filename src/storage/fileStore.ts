import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

/**
 * The app's files: small text files in the app's private folder on the phone.
 * Nothing else in the app touches the file system.
 */
export interface FileStore {
  /** The text of a file, or null if there is none. */
  read(name: string): Promise<string | null>;
  /** Replaces the text of a file. After a crash the file is whole: the old text or the new. */
  write(name: string, text: string): Promise<void>;
  /** Renames a file the app cannot read, so it is kept but not read again. */
  setAside(name: string): Promise<void>;
}

const directory = Directory.Data;
const encoding = Encoding.UTF8;
const temporary = (name: string) => `${name}.tmp`;

async function exists(path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory });
    return true;
  } catch {
    return false;
  }
}

async function readText(path: string): Promise<string> {
  const { data } = await Filesystem.readFile({ path, directory, encoding });
  if (typeof data !== "string") throw new Error(`${path} was not read as text`);
  return data;
}

async function replace(from: string, to: string): Promise<void> {
  // A rename onto an existing file replaces it on Android. Where it does not, the old
  // file is removed first; read() covers a crash between the two steps.
  try {
    await Filesystem.rename({ from, to, directory });
  } catch {
    await Filesystem.deleteFile({ path: to, directory });
    await Filesystem.rename({ from, to, directory });
  }
}

/**
 * Files in the app's private folder, through Capacitor. On Android they are real files that
 * the native engine can read too; in a browser Capacitor keeps them in the browser's own
 * database, which is enough for development and the browser tests.
 */
export function capacitorFileStore(): FileStore {
  return {
    async read(name) {
      if (await exists(name)) return readText(name);
      // Only the temporary file is there: the app stopped between writing and renaming.
      if (await exists(temporary(name))) return readText(temporary(name));
      return null;
    },
    async write(name, text) {
      await Filesystem.writeFile({ path: temporary(name), data: text, directory, encoding });
      await replace(temporary(name), name);
    },
    async setAside(name) {
      await replace(name, `${name}.unreadable`);
    },
  };
}

/** Files kept in memory, for tests. */
export function memoryFileStore(files: Record<string, string> = {}): FileStore & {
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
    setAside: (name) => {
      const text = map.get(name);
      if (text !== undefined) map.set(`${name}.unreadable`, text);
      map.delete(name);
      return Promise.resolve();
    },
  };
}
