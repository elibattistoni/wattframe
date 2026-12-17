import type { RideSummary } from "../domain/rideSummary";
import { ZONES, type ZoneId } from "../domain/zones";
import type { FileStore } from "./fileStore";
import { isWorkoutId } from "./workoutFiles";

/**
 * What the Completed list shows of each ride, kept so it is not worked out again from the
 * whole recording every time the list opens (an hour of riding is 3,600 rows).
 *
 * It is only a copy: the rides are the engine's recordings, and everything here can be
 * worked out from them again. A summary that is missing or cannot be used is worked out
 * again; a ride that no longer exists is dropped at the next write.
 */
const FILE = "ride-summaries.json";

/**
 * Raise it when what a summary holds, or how it is worked out, changes (the category rule,
 * the thumbnail): every summary is then worked out again. 2: the planned workout's id
 * (`workoutId`), for the done count on the Planned side. 3: a ride with less than 5 % of
 * its time above Z1 is Recovery.
 */
export const SUMMARY_VERSION = 3;

const ZONE_IDS = new Set<number>(ZONES.map((zone) => zone.id));
const isZone = (value: unknown): value is ZoneId =>
  typeof value === "number" && ZONE_IDS.has(value);
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
/** The latest time a JavaScript date can hold: a later one cannot be shown as a day. */
const MAX_DATE_MS = 8.64e15;
const isTime = (value: unknown): value is number => isCount(value) && value <= MAX_DATE_MS;

/** Whether a value is a summary the list can show, and this file can keep. */
export function isSummary(value: unknown): value is RideSummary {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.id === "string" &&
    typeof s.name === "string" &&
    isTime(s.startedWallMs) &&
    isZone(s.category) &&
    isCount(s.seconds) &&
    typeof s.damaged === "boolean" &&
    (s.workoutId === null || isWorkoutId(s.workoutId)) &&
    Array.isArray(s.shape) &&
    s.shape.every(
      (part: unknown) =>
        typeof part === "object" &&
        part !== null &&
        isZone((part as Record<string, unknown>).zone) &&
        isCount((part as Record<string, unknown>).seconds),
    )
  );
}

function parse(text: string): RideSummary[] | null {
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== "object" || data === null) return null;
    const { version, rides } = data as Record<string, unknown>;
    if (version !== SUMMARY_VERSION || !Array.isArray(rides)) return null;
    // One summary that cannot be used is worked out again; the others are kept.
    return rides
      .filter(isSummary)
      .map(({ id, name, startedWallMs, category, seconds, shape, damaged, workoutId }) => ({
        id,
        name,
        startedWallMs,
        category,
        seconds,
        shape: shape.map(({ zone, seconds: partSeconds }) => ({ zone, seconds: partSeconds })),
        damaged,
        workoutId,
      }));
  } catch {
    return null;
  }
}

const isFile = (text: string) => parse(text) !== null;

/**
 * The summaries kept, by ride id. None if there is no file, or it is of another version.
 * Rejects if the storage cannot be read.
 */
export async function loadRideSummaries(store: FileStore): Promise<Map<string, RideSummary>> {
  const text = await store.read(FILE, isFile);
  const summaries = (text === null ? null : parse(text)) ?? [];
  return new Map(summaries.map((summary) => [summary.id, summary]));
}

/** Keeps [summaries], and only them. Rejects if they could not be written. */
export async function saveRideSummaries(
  store: FileStore,
  summaries: readonly RideSummary[],
): Promise<void> {
  const text = JSON.stringify({ version: SUMMARY_VERSION, rides: summaries });
  await store.write(FILE, text, isFile);
}

/**
 * Gives the kept summary of a ride its new name; nothing if none is kept. Rejects if the
 * summaries could not be read or written: the Completed rides provider then puts the new
 * name in at each read, until one saves it.
 */
export async function renameRideSummary(store: FileStore, id: string, name: string): Promise<void> {
  const kept = await loadRideSummaries(store);
  const summary = kept.get(id);
  if (!summary || summary.name === name) return;
  kept.set(id, { ...summary, name });
  await saveRideSummaries(store, [...kept.values()]);
}
