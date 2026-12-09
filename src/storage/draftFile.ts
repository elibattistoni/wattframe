import { isBlock, type Block } from "../domain/workout";
import type { FileStore } from "./fileStore";
import { isWorkoutId } from "./workoutFiles";

/** The workout being built, kept so that leaving the Builder or the app loses nothing. */
export interface Draft {
  blocks: Block[];
  /**
   * The planned workout these blocks are an edit of, by id; absent for a new workout.
   * Added in version 1 without a new version: a file without it is a new workout, as before.
   */
  editing?: string;
}

export const emptyDraft: Draft = { blocks: [] };

const FILE = "draft.json";
/** Raise it when the shape of the file changes, and convert older files when reading. */
const VERSION = 1;

function parse(text: string): Draft | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { version, blocks, editing } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (!Array.isArray(blocks) || !blocks.every(isBlock)) return null;
  // Only what the app knows is kept: a block read from a file carries nothing else along.
  const kept = blocks.map(({ type, power, seconds }) => ({ type, power, seconds }));
  // An editing id the app cannot use costs only the link to the workout, not the blocks.
  return isWorkoutId(editing) ? { blocks: kept, editing } : { blocks: kept };
}

const isDraft = (text: string) => parse(text) !== null;

/**
 * Reads the draft. No file means an empty Builder. A file the app cannot use is set aside
 * by the store, and the Builder starts empty. Rejects if the phone's storage cannot be read.
 */
export async function loadDraft(store: FileStore): Promise<Draft> {
  const text = await store.read(FILE, isDraft);
  return (text === null ? null : parse(text)) ?? emptyDraft;
}

/** An empty draft is written as an empty list, not removed: the file then says "empty". */
export async function saveDraft(store: FileStore, draft: Draft): Promise<void> {
  const text = JSON.stringify({ version: VERSION, blocks: draft.blocks, editing: draft.editing });
  // A draft that could not be read back is refused: written, it would be set aside at the
  // next start and the Builder would open empty.
  if (!isDraft(text)) throw new Error("The draft holds a block the app cannot read back");
  await store.write(FILE, text, isDraft);
}
