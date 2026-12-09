import { createContext, use, useCallback, useRef, useState } from "react";
import { sameBlocks, type Block } from "../domain/workout";
import { emptyDraft, saveDraft, type Draft } from "../storage/draftFile";
import type { FileStore } from "../storage/fileStore";
import { newWorkoutId } from "../storage/workoutFiles";

/** A block that was deleted, so that it can be put back. */
export interface Deleted {
  /** The workout as it was before. */
  before: Block[];
  /** Where the block was. */
  index: number;
}

/** The offer to put the last deleted block back, and how far that is. */
export interface Undo {
  deleted: Deleted;
  state: "ready" | "running" | "failed";
}

interface DraftContextValue {
  /** The workout in the Builder. */
  draft: Draft;
  /**
   * Writes the new blocks to the phone, then shows them. Rejects if they could not be
   * written. A change that deletes a block says so, and the block can then be put back;
   * any other change ends that offer. A draft that edits a planned workout still does.
   */
  saveBlocks: (blocks: Block[], change?: { deleted?: Deleted }) => Promise<void>;
  /**
   * Puts another workout in the Builder: a planned workout to edit, a copy of one, or
   * nothing. Like `saveBlocks`, it shows once it is written, and rejects if it is not.
   */
  replaceDraft: (draft: Draft) => Promise<void>;
  /**
   * True while a save is running or waiting. What is shown is then about to change, so
   * nothing that builds on it may start.
   */
  saving: boolean;
  undo: Undo | null;
  /** Puts the deleted block back. Resolves to whether it is back; if not, `undo` says "failed". */
  putBack: () => Promise<boolean>;
  /** Ends an offer the rider did not take. One that is running or has failed stays. */
  forgetUndo: () => void;
  /**
   * Empties the Builder once its workout is saved. Resolves to whether it is empty; if
   * not, `notEmptied` says so.
   */
  emptyAfterSave: () => Promise<boolean>;
  /**
   * True when the Builder's workout was saved but the Builder could not be emptied: the
   * blocks still shown are saved already. Any change that is written ends it, so trying
   * again never empties blocks the rider changed since. A write that leaves the same
   * blocks is not a change.
   */
  notEmptied: boolean;
  /**
   * Starts saving the Builder's blocks as a planned workout under a name, and gives the id
   * and the first-save time to write it with. Both stay the same as long as the blocks do:
   * saving them again (after an error that may have hidden a save that worked, or when the
   * Builder could not be emptied) writes the same workout again instead of a copy of it.
   */
  beginSave: (name: string) => SaveAttempt;
  /** The name the Builder's blocks were last saved under, while they are the same blocks. */
  savedName: string | null;
}

export interface SaveAttempt {
  id: string;
  created: string;
}

/** A save of some blocks that was asked for: what saving the same blocks again reuses. */
interface Attempt extends SaveAttempt {
  blocks: Block[];
  name: string;
}

const DraftContext = createContext<DraftContextValue | null>(null);

interface DraftProviderProps {
  store: FileStore;
  /** The draft read from the phone before the app is shown. */
  initial: Draft;
  children: React.ReactNode;
}

/**
 * Holds the Builder's workout above the views, so it is still there after a change of tab.
 * Like the profile, what is shown is always what is saved: a change shows once it is written.
 *
 * The undo is kept here too: a write can end after the Builder was left, and what it
 * ended with must still be there when the rider comes back.
 */
export function DraftProvider({ store, initial, children }: DraftProviderProps) {
  const [draft, setDraft] = useState(initial);
  // Saves run one after another, in the order they were asked for.
  const lastSave = useRef<Promise<unknown>>(Promise.resolve());
  const [pending, setPending] = useState(0);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [notEmptied, setNotEmptied] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  /** The draft as the last write left it, for the write after it. */
  const written = useRef(initial);

  /** Writes the draft `make` builds from the one before it, after the writes asked for before. */
  function write(
    make: (before: Draft) => Draft,
    change: { deleted?: Deleted; replace?: boolean } = {},
  ) {
    setPending((count) => count + 1);
    const run = lastSave.current.then(async () => {
      try {
        const before = written.current;
        const next = make(before);
        await saveDraft(store, next);
        const changed = !sameBlocks(before.blocks, next.blocks) || before.editing !== next.editing;
        written.current = next;
        setDraft(next);
        setUndo(change.deleted ? { deleted: change.deleted, state: "ready" } : null);
        // Other blocks, or blocks put in from elsewhere (Edit, Duplicate, Cancel edit), even
        // the same ones: a save of the ones before is over. The same blocks built again later,
        // or a duplicate of a saved workout, are a new workout, not the one saved before.
        if (changed || change.replace) {
          setNotEmptied(false);
          setAttempt(null);
        }
      } finally {
        setPending((count) => count - 1);
      }
    });
    // A save that failed does not hold up the next one.
    lastSave.current = run.catch(() => undefined);
    return run;
  }

  const saveBlocks = (blocks: Block[], change: { deleted?: Deleted } = {}) =>
    write((before) => ({ ...before, blocks }), change);

  const replaceDraft = (next: Draft) => write(() => next, { replace: true });

  async function putBack(): Promise<boolean> {
    if (undo === null || pending > 0) return false;
    const { deleted } = undo;
    setUndo({ deleted, state: "running" });
    try {
      await saveBlocks(deleted.before);
      return true;
    } catch {
      setUndo({ deleted, state: "failed" });
      return false;
    }
  }

  const forgetUndo = useCallback(() => setUndo((now) => (now?.state === "ready" ? null : now)), []);

  async function emptyAfterSave(): Promise<boolean> {
    // The blocks are saved: a block deleted before that is no longer offered back.
    setUndo(null);
    try {
      // Empty, and no longer an edit: the edit is saved too.
      await write(() => emptyDraft);
      return true;
    } catch {
      setNotEmptied(true);
      return false;
    }
  }

  /** The save that was asked for these blocks, if any. */
  const same = attempt !== null && sameBlocks(attempt.blocks, draft.blocks) ? attempt : null;

  function beginSave(name: string): SaveAttempt {
    const { id, created } = same ?? { id: newWorkoutId(), created: new Date().toISOString() };
    setAttempt({ blocks: draft.blocks, id, created, name });
    return { id, created };
  }

  return (
    <DraftContext
      value={{
        draft,
        saveBlocks,
        replaceDraft,
        saving: pending > 0,
        undo,
        putBack,
        forgetUndo,
        emptyAfterSave,
        notEmptied,
        beginSave,
        savedName: same?.name ?? null,
      }}
    >
      {children}
    </DraftContext>
  );
}

export function useDraft(): DraftContextValue {
  const value = use(DraftContext);
  if (!value) throw new Error("useDraft needs a DraftProvider above it");
  return value;
}
