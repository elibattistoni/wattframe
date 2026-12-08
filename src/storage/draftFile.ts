import { isBlock, type Block } from "../domain/workout";
import type { FileStore } from "./fileStore";

/** The workout being built, kept so that leaving the Builder or the app loses nothing. */
export interface Draft {
  blocks: Block[];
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
  const { version, blocks } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (!Array.isArray(blocks) || !blocks.every(isBlock)) return null;
  // Only what the app knows is kept: a block read from a file carries nothing else along.
  return { blocks: blocks.map(({ type, power, seconds }) => ({ type, power, seconds })) };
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
  await store.write(FILE, JSON.stringify({ version: VERSION, blocks: draft.blocks }), isDraft);
}
