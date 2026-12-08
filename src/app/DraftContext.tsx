import { createContext, use, useRef, useState } from "react";
import type { Block } from "../domain/workout";
import { saveDraft, type Draft } from "../storage/draftFile";
import type { FileStore } from "../storage/fileStore";

interface DraftContextValue {
  /** The workout in the Builder. */
  draft: Draft;
  /** Writes the new blocks to the phone, then shows them. Rejects if they could not be written. */
  saveBlocks: (blocks: Block[]) => Promise<void>;
  /**
   * True while a save is running or waiting. What is shown is then about to change, so
   * nothing that builds on it may start.
   */
  saving: boolean;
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
 */
export function DraftProvider({ store, initial, children }: DraftProviderProps) {
  const [draft, setDraft] = useState(initial);
  // Saves run one after another, in the order they were asked for.
  const lastSave = useRef<Promise<unknown>>(Promise.resolve());
  const [pending, setPending] = useState(0);

  function saveBlocks(blocks: Block[]): Promise<void> {
    setPending((count) => count + 1);
    const write = lastSave.current.then(async () => {
      try {
        const next = { blocks };
        await saveDraft(store, next);
        setDraft(next);
      } finally {
        setPending((count) => count - 1);
      }
    });
    // A save that failed does not hold up the next one.
    lastSave.current = write.catch(() => undefined);
    return write;
  }

  return <DraftContext value={{ draft, saveBlocks, saving: pending > 0 }}>{children}</DraftContext>;
}

export function useDraft(): DraftContextValue {
  const value = use(DraftContext);
  if (!value) throw new Error("useDraft needs a DraftProvider above it");
  return value;
}
