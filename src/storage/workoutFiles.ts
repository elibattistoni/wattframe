import { isValidFtp } from "../domain/ftp";
import { readBlocks, type Block } from "../domain/workout";
import { cleanWorkoutName } from "../domain/workoutName";
import type { FileStore } from "./fileStore";

/** A planned workout: a named list of blocks, saved from the Builder. */
export interface Workout {
  /** Made once, when the workout is saved first. It names the workout's file. */
  id: string;
  name: string;
  /** When it was saved first: an instant in ISO form, as `Date.toISOString()` gives it. */
  created: string;
  blocks: Block[];
  /**
   * A custom FTP, only for this workout: its watts come from it, and a change of the Profile
   * FTP leaves them as they are. Absent when the workout follows the Profile FTP. Added in
   * version 1 without a new version: a file without it follows the Profile, as before.
   */
  ftp?: number;
  /** Not used yet. The list is in the file so that tags will not need a new version of it. */
  tags: string[];
}

/** The file that lists the workouts, in the order they were saved. */
const INDEX = "workouts.json";
const fileOf = (id: string) => `workout-${id}.json`;
/**
 * Raise it when the shape of a file changes, and convert older files when reading. The
 * blocks look after their own shape: `readBlock` also reads intervals saved before WF-67.
 */
const VERSION = 1;

/** An id is part of a file name: only the form `newWorkoutId` gives is accepted. */
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const isWorkoutId = (value: unknown): value is string =>
  typeof value === "string" && ID.test(value);

export function newWorkoutId(): string {
  return crypto.randomUUID();
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(text);
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The ids an index lists, in order. An entry that is not an id, or that repeats one, is
 * skipped and the others are kept: one bad line must not hide every workout. An index of
 * another shape or version cannot be used at all, nor one whose entries are all bad: the
 * app never writes that, and the store may then still hold a whole index to use instead.
 */
function parseIndex(text: string): string[] | null {
  const data = parseJson(text);
  if (data?.version !== VERSION || !Array.isArray(data.ids)) return null;
  const ids = (data.ids as unknown[]).filter(isWorkoutId);
  if (ids.length === 0 && data.ids.length > 0) return null;
  return [...new Set(ids)];
}

const isInstant = (value: unknown): value is string =>
  typeof value === "string" &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString() === value;

function parseWorkout(text: string, id: string): Workout | null {
  const data = parseJson(text);
  if (data?.version !== VERSION || data.id !== id) return null;
  const { name, created, ftp, tags = [] } = data;
  if (typeof name !== "string" || cleanWorkoutName(name) !== name) return null;
  if (!isInstant(created)) return null;
  // Only what the app knows is kept: a workout read from a file carries nothing else along.
  const blocks = readBlocks(data.blocks);
  if (blocks === null || blocks.length === 0) return null;
  // An FTP that is not one cannot be dropped: the workout would quietly get other watts.
  if (ftp !== undefined && !isValidFtp(ftp)) return null;
  if (!Array.isArray(tags) || !tags.every((tag): tag is string => typeof tag === "string")) {
    return null;
  }
  return {
    id,
    name,
    created,
    blocks,
    ...(ftp === undefined ? {} : { ftp }),
    tags,
  };
}

const isIndex = (text: string) => parseIndex(text) !== null;
const isWorkout = (id: string) => (text: string) => parseWorkout(text, id) !== null;

/**
 * Reads the planned workouts, in the order they were saved. The list comes from the index
 * file, never from listing the folder: Android can report a folder it failed to read as
 * empty. A workout whose file is missing or cannot be used is left out, and the others
 * are still there (the store keeps an unusable file aside). Rejects if the phone's storage
 * cannot be read.
 */
export async function loadWorkouts(store: FileStore): Promise<Workout[]> {
  const index = await store.read(INDEX, isIndex);
  const ids = (index === null ? null : parseIndex(index)) ?? [];
  const workouts: Workout[] = [];
  for (const id of ids) {
    const text = await store.read(fileOf(id), isWorkout(id));
    const workout = text === null ? null : parseWorkout(text, id);
    if (workout) workouts.push(workout);
  }
  return workouts;
}

/**
 * Saves a workout beside the ones that are known. A new workout: its own file first, then
 * the index that makes it part of the list, at the end. If the second write fails the file
 * is there but not listed, so the list on the phone is still the list on the screen; saving
 * again with the same id writes both again. A workout that is listed already: only its file
 * is replaced. The index would not change, and a failed write of it would report a failure
 * for a workout that is saved.
 */
export async function saveWorkout(
  store: FileStore,
  workout: Workout,
  known: readonly Workout[],
): Promise<void> {
  const { id, name, created, blocks, ftp, tags } = workout;
  const text = JSON.stringify({ version: VERSION, id, name, created, blocks, ftp, tags });
  // A workout that could not be read back is refused, not written and then lost.
  if (!isWorkoutId(id) || !isWorkout(id)(text)) {
    throw new Error("The workout holds something the app cannot read back");
  }
  await store.write(fileOf(id), text, isWorkout(id));
  const ids = known.map((item) => item.id);
  if (ids.includes(id)) return;
  ids.push(id);
  await store.write(INDEX, JSON.stringify({ version: VERSION, ids }), isIndex);
}

/**
 * Deletes a workout: first the index without it, which takes it out of the list, then its
 * file. If the index cannot be written nothing changed. If the file cannot be removed the
 * workout is deleted all the same: a file the index does not list is never read.
 */
export async function deleteWorkout(
  store: FileStore,
  id: string,
  known: readonly Workout[],
): Promise<void> {
  const ids = known.map((item) => item.id).filter((other) => other !== id);
  await store.write(INDEX, JSON.stringify({ version: VERSION, ids }), isIndex);
  await store.remove(fileOf(id)).catch(() => undefined);
}
