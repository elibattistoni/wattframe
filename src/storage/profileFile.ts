import { isValidFtp } from "../domain/ftp";
import type { FileStore } from "./fileStore";

/** What the app knows about the rider. */
export interface Profile {
  /** Functional threshold power in watts; null until the rider sets it. */
  ftp: number | null;
}

export const emptyProfile: Profile = { ftp: null };

const FILE = "profile.json";
/** Raise it when the shape of the file changes, and convert older files when reading. */
const VERSION = 1;

function parse(text: string): Profile | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { version, ftp } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (ftp !== null && !isValidFtp(ftp)) return null;
  return { ftp };
}

/**
 * Reads the profile. No file means a new rider. A file the app cannot read (damaged, or
 * written by a newer version) is set aside, not deleted, and the app starts as for a new rider.
 */
export async function loadProfile(store: FileStore): Promise<Profile> {
  const text = await store.read(FILE);
  if (text === null) return emptyProfile;
  const profile = parse(text);
  if (profile) return profile;
  await store.setAside(FILE);
  return emptyProfile;
}

export async function saveProfile(store: FileStore, profile: Profile): Promise<void> {
  await store.write(FILE, JSON.stringify({ version: VERSION, ftp: profile.ftp }));
}
