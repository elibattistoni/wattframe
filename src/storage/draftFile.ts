import { isValidFtp } from "../domain/ftp";
import { readBlocks, type Block } from "../domain/workout";
import { cleanWorkoutName } from "../domain/workoutName";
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
  /**
   * The workout's own FTP, set in the Workout FTP sheet; absent while it follows the Profile
   * FTP. Saving the workout saves it with it. Added in version 1 without a new version: a
   * file without it follows the Profile, as before.
   */
  ftp?: number;
  /**
   * The name an imported workout came with: the Save sheet starts with it. Absent for a
   * workout built in the Builder. Added in version 1 without a new version, like `ftp`.
   */
  name?: string;
}

/** Whether a name is one the app would save: trimmed, not empty, at most 60 characters. */
function isDraftName(name: unknown): name is string {
  return typeof name === "string" && cleanWorkoutName(name) === name;
}

export const emptyDraft: Draft = { blocks: [] };

const FILE = "draft.json";
/**
 * Raise it when the shape of the file changes, and convert older files when reading. The
 * blocks look after their own shape: `readBlock` also reads intervals saved before WF-67.
 */
const VERSION = 1;

function parse(text: string): Draft | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { version, editing, ftp, name, ...rest } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  // Only what the app knows is kept: a block read from a file carries nothing else along.
  const blocks = readBlocks(rest.blocks);
  if (blocks === null) return null;
  // An editing id or an FTP the app cannot use costs only that, not the blocks. Without its
  // FTP the Builder follows the Profile FTP, and its FTP row says which one that is.
  return {
    blocks,
    ...(isWorkoutId(editing) ? { editing } : {}),
    ...(isValidFtp(ftp) ? { ftp } : {}),
    ...(isDraftName(name) ? { name } : {}),
  };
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
  const { blocks, editing, ftp, name } = draft;
  const text = JSON.stringify({ version: VERSION, blocks, editing, ftp, name });
  // A draft that could not be read back is refused: written, it would be set aside at the
  // next start and the Builder would open empty.
  // An FTP outside the limits would be dropped on reading, and the watts would change; a
  // name, and the Save sheet would lose it.
  if (
    !isDraft(text) ||
    (ftp !== undefined && !isValidFtp(ftp)) ||
    (name !== undefined && !isDraftName(name))
  ) {
    throw new Error("The draft holds something the app cannot read back");
  }
  await store.write(FILE, text, isDraft);
}
