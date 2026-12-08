import { characters } from "../domain/characters";
import { isValidFtp } from "../domain/ftp";
import type { FileStore } from "./fileStore";

/** What the app knows about the rider. */
export interface Profile {
  /** Functional threshold power in watts; null until the rider sets it. */
  ftp: number | null;
  /** The rider's name, as typed; null if none was given. */
  name: string | null;
}

export const emptyProfile: Profile = { ftp: null, name: null };

/** A name is kept trimmed and at most this many characters long, as a reader counts them. */
export const NAME_MAX = 40;

/** The first characters of a name, up to the limit. Never half an emoji or half an accented letter. */
export function cutName(typed: string): string {
  return characters(typed).slice(0, NAME_MAX).join("");
}

/** What is saved for a typed name: trimmed and cut to the limit; null when nothing is left. */
export function cleanName(typed: string): string | null {
  const name = cutName(typed.trim()).trim();
  return name === "" ? null : name;
}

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
  const { version, ftp, name = null } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (ftp !== null && !isValidFtp(ftp)) return null;
  // Files written before the name existed have none.
  if (name !== null && (typeof name !== "string" || cleanName(name) !== name)) return null;
  return { ftp, name };
}

const isProfile = (text: string) => parse(text) !== null;

/**
 * Reads the profile. No file means a new rider. A file the app cannot use (damaged, or
 * written by a newer version) is set aside by the store, and the app starts as for a new
 * rider. Rejects if the phone's storage cannot be read at all.
 */
export async function loadProfile(store: FileStore): Promise<Profile> {
  const text = await store.read(FILE, isProfile);
  return (text === null ? null : parse(text)) ?? emptyProfile;
}

export async function saveProfile(store: FileStore, profile: Profile): Promise<void> {
  const { ftp, name } = profile;
  await store.write(FILE, JSON.stringify({ version: VERSION, ftp, name }), isProfile);
}
