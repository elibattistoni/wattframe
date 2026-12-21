import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDraft, type Undoable } from "../../app/DraftContext";
import { useProfile } from "../../app/ProfileContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import { workoutFtp } from "../../domain/ftp";
import {
  DURATION_DEFAULT,
  formatDuration,
  isIntervals,
  isRamp,
  isSteady,
  newIntervals,
  RAMP_DEFAULT,
  rampName,
  samePlan,
  totalSeconds,
  wattsOf,
  withFtp,
  zoneStartWatts,
  type Block,
  type RampType,
} from "../../domain/workout";
import { moveBlock } from "../../domain/moveBlock";
import { suggestName } from "../../domain/workoutName";
import { parseZwo, zwoSizeProblem, type ImportedWorkout, type ZwoResult } from "../../domain/zwo";
import { formatRange, zoneRanges, type ZoneId } from "../../domain/zones";
import { emptyDraft } from "../../storage/draftFile";
import { PrimaryButton, SmallButton } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { ImportIcon, PencilIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { OptionRow } from "../../ui/OptionRow";
import { Message } from "../../ui/Message";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { AddBlockSheet } from "./AddBlockSheet";
import { BlockActionsSheet } from "./BlockActionsSheet";
import { BlockSheet } from "./BlockSheet";
import styles from "./BuilderView.module.css";
import { ClearSheet } from "./ClearSheet";
import { ImportFailedSheet } from "./ImportFailedSheet";
import { IntervalsSheet } from "./IntervalsSheet";
import { RampSheet } from "./RampSheet";
import { SaveChangesSheet } from "./SaveChangesSheet";
import { SaveWorkoutSheet } from "./SaveWorkoutSheet";
import { WorkoutFtpSheet } from "./WorkoutFtpSheet";
import { describeBlock, WorkoutGraph } from "./WorkoutGraph";

/** The sheet that is open over the Builder, if any. `at` is where a new block goes. */
type Open =
  | { sheet: "ftp"; thenAddAt: number | null; focusAfter?: string }
  | { sheet: "workoutFtp" }
  | { sheet: "add"; at: number }
  | { sheet: "new"; at: number; zone: ZoneId }
  | { sheet: "newRamp"; at: number; type: RampType }
  | { sheet: "newIntervals"; at: number }
  | { sheet: "edit"; index: number }
  | { sheet: "blocks" }
  | { sheet: "actions"; index: number }
  | { sheet: "clear" }
  | { sheet: "save" }
  | { sheet: "discard" }
  /** A workout read from a file, waiting for "Replace your blocks?". */
  | { sheet: "replace"; read: number; file: string; imported: ImportedWorkout }
  | { sheet: "importFailed"; file: string; reason: string };

/** "The 4 blocks", "The block": what "Replace your blocks?" would lose. */
function replacedBlocks(count: number): string {
  return count === 1 ? "The block" : `The ${count} blocks`;
}

/** Reads a chosen file as a workout: never rejects, a problem comes back as the reason. */
async function readWorkoutFile(file: File) {
  const tooBig = zwoSizeProblem(file.size);
  if (tooBig !== null) return { ok: false, reason: tooBig } as const;
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, reason: "The phone could not read the file." } as const;
  }
  return parseZwo(text, file.name);
}

/** What the message says while a change can be undone. */
const UNDO_TEXT: Record<Undoable["kind"], string> = {
  deleted: "Block deleted",
  moved: "Block moved",
};

type FocusTarget = string | { fallback: string };

interface BuilderViewProps {
  /** The workout was saved as a planned workout, under this id. */
  onSaved: (id: string) => void;
  /** Opens a planned workout's view: after its edit is saved or given up. */
  onOpenWorkout: (id: string) => void;
}

/**
 * The Builder: a workout as blocks in a graph. A block is added in the dashed slot or
 * beside another block, and a tap on a block opens what can be done with it. The workout
 * is kept on the phone after every change, so leaving the Builder or the app loses nothing.
 */
export function BuilderView({ onSaved, onOpenWorkout }: BuilderViewProps) {
  const { profile, saveFtp } = useProfile();
  const { workouts, saveWorkout, confirmed } = useWorkouts();
  const {
    draft,
    saveBlocks,
    saveFtp: saveWorkoutFtp,
    saving,
    undo,
    putBack,
    forgetUndo,
    emptyAfterSave,
    notEmptied,
    beginSave,
    savedName,
    replaceDraft,
    generation,
  } = useDraft();
  const [open, setOpen] = useState<Open | null>(null);
  /** "Cancel edit" without a sheet could not empty the Builder. */
  const [cancelFailed, setCancelFailed] = useState(false);
  /** The last block that was dragged to another place, and whether that could not be written. */
  const [dragged, setDragged] = useState<{
    /** The workout it was dragged in. */
    before: Block[];
    from: number;
    to: number;
    failed: boolean;
  } | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  /** The block the graph is to bring on screen: a new object for each add, move or Undo. */
  const [bring, setBring] = useState<{ index: number; end?: boolean } | null>(null);
  /** What gets the focus once the sheets are closed, when what had it is gone. */
  const focusNext = useRef<FocusTarget | null>(null);
  /** True from the moment the FTP sheet saved until it closed. */
  const ftpSaved = useRef(false);
  /** The phone's file picker: a file field the Import button opens. */
  const fileInput = useRef<HTMLInputElement>(null);
  /** Counts the files chosen: a read that ends after a newer one, or after the Builder was left, is dropped. */
  const lastRead = useRef(0);
  // Counted when the Builder leaves the screen, not later: React removes it first and runs
  // passive cleanups afterwards, and a read ending in between must not reach the draft.
  useLayoutEffect(() => () => void (lastRead.current += 1), []);
  /**
   * A file that was read and waits for the Builder to be free: no sheet open, nothing being
   * written. It is then decided on the blocks the Builder holds at that moment.
   */
  const [readFile, setReadFile] = useState<{
    read: number;
    file: string;
    result: ZwoResult;
  } | null>(null);

  const profileFtp = profile.ftp;
  // The FTP the watts come from: the workout's own, or the Profile's. Without a Profile FTP
  // there is none: the workout's own can only be set once the Profile has one.
  const ftp = profileFtp === null ? null : workoutFtp(draft.ftp, profileFtp);
  const { blocks } = draft;
  const total = totalSeconds(blocks);
  // The planned workout these blocks are an edit of, by its name now. If it was deleted
  // meanwhile, the blocks are a new workout.
  const original = workouts.find((workout) => workout.id === draft.editing);

  // A change can remove the control the focus would return to (the first slot, a block,
  // "Clear", "Undo"). The focus then goes to what took its place, in the same step as the
  // change on the screen, after the closing sheet has given the focus back.
  useLayoutEffect(() => {
    if (open !== null || focusNext.current === null) return;
    const next = focusNext.current;
    focusNext.current = null;
    // Keep the dialog's normal return to Blocks or the original graph button.
    if (typeof next !== "string" && document.activeElement !== document.body) return;
    const name = typeof next === "string" ? next : next.fallback;
    const target = viewRef.current?.querySelector<HTMLElement>(`[data-focus="${name}"]`);
    target?.focus({ preventScroll: true });
  });

  // The offer to undo ends when the Builder is left. An undo that was asked for does not:
  // if it fails while the rider is elsewhere, the message is here on return.
  useEffect(() => forgetUndo, [forgetUndo]);

  /**
   * Moves a block to another place, both counted from 0, and offers "Block moved · Undo".
   * Rejects if it could not be written: the old order then stays.
   */
  async function moveTo(from: number, to: number) {
    await change(moveBlock(blocks, from, to), {
      undoable: { kind: "moved", before: blocks, index: from },
      focus: `block-${to}`,
    });
    setBring({ index: to });
  }

  /**
   * A block was dragged to another place. There is no sheet to say that it could not be
   * written, so a message does; `again` when that message asked for it.
   */
  async function drop(from: number, to: number, again = false) {
    const moving = moveTo(from, to);
    // After `change`, which has forgotten the drag before this one.
    setDragged({ before: blocks, from, to, failed: again });
    try {
      await moving;
      setDragged({ before: blocks, from, to, failed: false });
    } catch {
      setDragged({ before: blocks, from, to, failed: true });
    }
  }

  /** Writes the workout. Only a deletion or a move can be undone afterwards. */
  async function change(next: Block[], after: { focus?: FocusTarget; undoable?: Undoable } = {}) {
    // An Undo of this change brings back the very blocks of an earlier drag.
    setDragged(null);
    await saveBlocks(next, { undoable: after.undoable });
    // A block moved from its sheet keeps the focus it is owed, whatever the sheets do next.
    focusNext.current = after.focus ?? focusNext.current;
  }

  /** Adds a block, then has the graph bring it on screen. */
  async function add(at: number, block: Block) {
    await change([...blocks.slice(0, at), block, ...blocks.slice(at)], {
      // The first slot is replaced by the small one after the block.
      focus: blocks.length === 0 ? "slot" : undefined,
    });
    setBring({ index: at, end: at === blocks.length });
  }

  // The Blocks button can disappear if the edited block now fits the graph.
  function saveEdit(at: number, block: Block) {
    return change(
      blocks.map((item, index) => (index === at ? block : item)),
      {
        focus: focusNext.current ?? { fallback: `block-${at}` },
      },
    );
  }

  /**
   * Opens a sheet from the view. Not while the workout is being written (an Undo, or a
   * save that began before the Builder was left and came back to): the sheet would be
   * about blocks that are about to change.
   */
  function show(sheet: Open) {
    if (!saving) setOpen(sheet);
  }

  // Without an FTP there are no watts to build with: the FTP comes first.
  const adding = (at: number): Open =>
    ftp === null ? { sheet: "ftp", thenAddAt: at } : { sheet: "add", at };

  async function restore() {
    if (undo === null) return;
    const { index } = undo.change;
    if (await putBack()) {
      focusNext.current = `block-${index}`;
      setBring({ index });
    }
  }

  /** Gives up the edit: the Builder empties and the workout's view opens again. */
  async function cancelEdit() {
    if (original === undefined) return;
    await replaceDraft(emptyDraft);
    onOpenWorkout(original.id);
  }

  /** "Cancel edit" of an edit that changed nothing: no sheet, so a failure is a message. */
  function cancelUnchanged() {
    setCancelFailed(false);
    cancelEdit().catch(() => setCancelFailed(true));
  }

  async function saveNew(name: string) {
    const { id, created } = beginSave(name);
    await saveWorkout(withFtp({ id, name, created, blocks, tags: [] }, draft.ftp));
    // The workout is in Planned, and the Builder starts again empty. If the empty draft
    // cannot be written the blocks stay here, and the Builder says so; the workout is
    // saved all the same.
    void emptyAfterSave();
    onSaved(id);
  }

  /** Opens the phone's file picker. Not while the workout is being written, as `show`. */
  function pickFile() {
    const input = fileInput.current;
    if (saving || open !== null || input === null) return;
    // Emptied first, so that the same file chosen again is read again.
    input.value = "";
    input.click();
  }

  /** Puts an imported workout in the Builder: a new workout, following the Profile FTP. */
  const putImported = (imported: ImportedWorkout) =>
    replaceDraft({ blocks: imported.blocks, name: imported.name });

  async function importFile(file: File) {
    const read = ++lastRead.current;
    // A question or a message about an older file is no longer the one that matters.
    setOpen((now) => (now?.sheet === "replace" || now?.sheet === "importFailed" ? null : now));
    const result = await readWorkoutFile(file);
    // Another file was chosen meanwhile, or the Builder was left: this one is dropped.
    if (read === lastRead.current) setReadFile({ read, file: file.name, result });
  }

  // While the file was read the rider may have opened a sheet or changed a block, so the
  // file waits until the Builder is free, and the question is about the blocks left then.
  useEffect(() => {
    if (readFile === null || open !== null || saving) return;
    // The read ended outside React, earlier; this is the moment it meets a free Builder.
    // Only this file is taken: a newer one that arrived meanwhile stays waiting.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReadFile((waiting) => (waiting === readFile ? null : waiting));
    if (readFile.read !== lastRead.current) return;
    const { read, file, result } = readFile;
    if (!result.ok) {
      setOpen({ sheet: "importFailed", file, reason: result.reason });
      return;
    }
    // As for Edit and Duplicate: ask unless the blocks are lost to nothing, because the
    // Builder is empty or a planned workout holds the same ones. After a failed write a
    // listed copy proves nothing until the list is read again.
    const unsaved =
      draft.blocks.length > 0 && !(confirmed && workouts.some((each) => samePlan(each, draft)));
    if (unsaved) {
      setOpen({ sheet: "replace", read, file, imported: result.workout });
      return;
    }
    const { blocks: imported, name } = result.workout;
    replaceDraft({ blocks: imported, name }).catch(() =>
      setOpen({
        sheet: "importFailed",
        file,
        reason: "The phone could not keep it in the Builder. Try again.",
      }),
    );
  }, [readFile, open, saving, draft, confirmed, workouts, replaceDraft]);

  async function emptyAgain() {
    if (await emptyAfterSave()) focusNext.current = "slot";
  }

  function placeOfNew(at: number): string {
    if (blocks.length === 0) return "New block · first block";
    return at === 0 ? "New block · before block 1" : `New block · after block ${at}`;
  }

  const edited =
    open?.sheet === "edit" || open?.sheet === "actions" ? blocks[open.index] : undefined;

  // Any change since then ends it: the places are not the same any more.
  const notMoved = dragged?.failed && dragged.before === blocks ? dragged : null;

  const message: React.ComponentProps<typeof Message> =
    notMoved !== null
      ? {
          text: "The block could not be moved",
          tone: "problem",
          action: {
            label: "Try again",
            onClick: () => void drop(notMoved.from, notMoved.to, true),
            disabled: saving,
          },
        }
      : undo !== null
        ? {
            text:
              undo.state === "failed"
                ? "The block could not be put back"
                : UNDO_TEXT[undo.change.kind],
            // A move from the sheet is told there.
            spoken:
              undo.state !== "failed" &&
              undo.change.kind === "moved" &&
              dragged?.failed === false &&
              undo.change.before === dragged.before
                ? `to place ${dragged.to + 1} of ${blocks.length}`
                : undefined,
            tone: undo.state === "failed" ? "problem" : "done",
            action: {
              label: undo.state === "failed" ? "Try again" : "Undo",
              onClick: () => void restore(),
              disabled: saving,
            },
          }
        : // Not on the design: "Cancel edit" could not empty the Builder. Only while the
          // blocks are still the saved ones: after a change, Cancel edit asks first.
          cancelFailed && original !== undefined && samePlan(original, draft)
          ? {
              text: "The edit could not be cancelled",
              tone: "problem",
              action: { label: "Try again", onClick: cancelUnchanged, disabled: saving },
            }
          : {
              // Not on the design: the Builder could not be emptied after its workout was saved.
              text: notEmptied ? "Saved, but the Builder could not be emptied" : null,
              tone: "problem",
              action: { label: "Try again", onClick: () => void emptyAgain(), disabled: saving },
            };

  return (
    <div ref={viewRef} className={styles.view}>
      <div className={styles.titleRow}>
        {original ? (
          <div className={styles.titleBlock}>
            <span className={styles.editing}>Editing</span>
            <h1 className={styles.title} tabIndex={-1}>
              {original.name}
            </h1>
          </div>
        ) : (
          <h1 className={styles.title} tabIndex={-1}>
            New workout
          </h1>
        )}
        {original ? (
          <SmallButton
            onClick={() => {
              if (saving) return;
              // An edit that changed nothing (blocks and FTP) has nothing to lose.
              if (samePlan(original, draft)) cancelUnchanged();
              else show({ sheet: "discard" });
            }}
            held={saving}
          >
            Cancel edit
          </SmallButton>
        ) : blocks.length > 0 ? (
          <SmallButton onClick={() => show({ sheet: "clear" })} held={saving}>
            Clear
          </SmallButton>
        ) : null}
      </div>

      <div className={styles.ftpRow}>
        <span className={styles.ftpLabel}>Workout FTP</span>
        {ftp === null ? (
          <>
            {/* Not on the design: the boards always show an FTP. */}
            <span className={styles.noFtp}>Not set</span>
            {/* Once an FTP is saved this button is gone: the focus goes to the slot. */}
            <SmallButton
              onClick={() => show({ sheet: "ftp", thenAddAt: null, focusAfter: "slot" })}
              held={saving}
            >
              Set FTP
            </SmallButton>
          </>
        ) : (
          <>
            <span className={styles.ftp}>{ftp} W</span>
            <button
              type="button"
              className={styles.pencil}
              aria-label="Edit workout FTP"
              aria-disabled={saving || undefined}
              onClick={() => show({ sheet: "workoutFtp" })}
            >
              <span className={styles.pencilBox}>
                <PencilIcon size={15} />
              </span>
            </button>
            {/* "Import .zwo" on the wide boards; a narrow phone shows "Import". */}
            <div className={styles.import}>
              <SmallButton onClick={pickFile} held={saving} label="Import a .zwo file">
                <ImportIcon size={14} />
                Import
              </SmallButton>
            </div>
          </>
        )}
        {/*
         * The file picker. No `accept` filter: Android has no type for .zwo files, and
         * Capacitor's web view fails to open a picker for an extension it cannot map. The
         * file is checked once it is read.
         */}
        <input
          ref={fileInput}
          type="file"
          hidden
          tabIndex={-1}
          aria-hidden="true"
          data-testid="import-file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file !== undefined) void importFile(file);
          }}
        />
      </div>

      {ftp === null ? null : (
        <ul aria-label={`Power zones at ${ftp} W FTP`} className={styles.zones}>
          {zoneRanges(ftp).map((range) => (
            <li key={range.zone.id} className={styles.zone}>
              <ZoneBadge zone={range.zone} />
              <span className={styles.range}>{formatRange(range)}</span>
            </li>
          ))}
        </ul>
      )}

      <WorkoutGraph
        blocks={blocks}
        ftp={ftp}
        held={saving}
        covered={open !== null}
        show={bring}
        generation={generation}
        onList={() => show({ sheet: "blocks" })}
        onAdd={() => show(adding(blocks.length))}
        onBlock={(index) =>
          show(ftp === null ? { sheet: "ftp", thenAddAt: null } : { sheet: "actions", index })
        }
        onMove={drop}
      />

      {/* The space that is left goes above the button, as on the design. */}
      <div className={styles.rest} />

      <div className={styles.footer}>
        {/* One status line for both messages, so a screen reader hears each one appear. */}
        <Message {...message} />

        {blocks.length > 0 && ftp !== null ? (
          <div className={styles.save}>
            <PrimaryButton onClick={() => show({ sheet: "save" })} held={saving}>
              Save workout
            </PrimaryButton>
          </div>
        ) : null}
      </div>

      {open?.sheet === "save" && ftp !== null && original ? (
        <SaveChangesSheet
          original={original.name}
          onUpdate={async (name) => {
            await saveWorkout(withFtp({ ...original, name, blocks }, draft.ftp));
            void emptyAfterSave();
            onOpenWorkout(original.id);
          }}
          onSaveNew={saveNew}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "discard" && original ? (
        <ConfirmSheet
          title="Discard changes?"
          text={`Your changes to “${original.name}” are lost. The saved workout stays as it is.`}
          cancelLabel="Keep editing"
          confirmLabel="Discard"
          failure="The Builder could not be emptied. Try again."
          onConfirm={cancelEdit}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "save" && ftp !== null && !original ? (
        <SaveWorkoutSheet
          // Blocks that were saved before keep the name they were saved under; imported
          // ones start with the name they came with.
          suggested={savedName ?? draft.name ?? suggestName(blocks, ftp)}
          duration={formatDuration(total)}
          blocks={blocks.length}
          ftp={ftp}
          onSave={saveNew}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "replace" ? (
        <ConfirmSheet
          title="Replace your blocks?"
          subtitle={`Importing “${open.file}”`}
          text={`${replacedBlocks(blocks.length)} in the Builder ${blocks.length === 1 ? "is" : "are"} replaced by the imported workout. This can't be undone.`}
          cancelLabel="Cancel"
          confirmLabel="Replace"
          failure="The Builder could not be changed."
          onConfirm={async () => {
            // A newer file was chosen while this question was open: it is not imported.
            if (open.read === lastRead.current) await putImported(open.imported);
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "importFailed" ? (
        <ImportFailedSheet file={open.file} reason={open.reason} onClose={() => setOpen(null)} />
      ) : null}

      {open?.sheet === "ftp" ? (
        <EditFtpSheet
          current={null}
          onSave={async (value) => {
            await saveFtp(value);
            ftpSaved.current = true;
          }}
          onClose={() => {
            // With an FTP the rider goes on to what they came for: the block types.
            const next = ftpSaved.current ? open.thenAddAt : null;
            if (ftpSaved.current && next === null) focusNext.current = open.focusAfter ?? null;
            ftpSaved.current = false;
            setOpen(next === null ? null : { sheet: "add", at: next });
          }}
        />
      ) : null}

      {open?.sheet === "workoutFtp" && profileFtp !== null ? (
        <WorkoutFtpSheet
          profileFtp={profileFtp}
          own={draft.ftp}
          onApply={saveWorkoutFtp}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "add" && ftp !== null ? (
        <AddBlockSheet
          ftp={ftp}
          onPick={(kind) =>
            setOpen(
              typeof kind === "number"
                ? { sheet: "new", at: open.at, zone: kind }
                : kind === "intervals"
                  ? { sheet: "newIntervals", at: open.at }
                  : { sheet: "newRamp", at: open.at, type: kind },
            )
          }
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "new" && ftp !== null ? (
        <BlockSheet
          mode="add"
          place={placeOfNew(open.at)}
          ftp={ftp}
          watts={zoneStartWatts(open.zone, ftp)}
          seconds={DURATION_DEFAULT}
          onSave={(block) => add(open.at, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "newRamp" && ftp !== null ? (
        <RampSheet
          mode="add"
          type={open.type}
          place={placeOfNew(open.at)}
          ftp={ftp}
          from={RAMP_DEFAULT[open.type].from}
          to={RAMP_DEFAULT[open.type].to}
          seconds={DURATION_DEFAULT}
          onSave={(block) => add(open.at, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "newIntervals" && ftp !== null ? (
        <IntervalsSheet
          mode="add"
          place={placeOfNew(open.at)}
          ftp={ftp}
          block={newIntervals(ftp)}
          onSave={(block) => add(open.at, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "edit" && ftp !== null && edited && isIntervals(edited) ? (
        <IntervalsSheet
          mode="edit"
          place={`Block ${open.index + 1} of ${blocks.length} · intervals`}
          ftp={ftp}
          block={edited}
          onSave={(block) => saveEdit(open.index, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "edit" && ftp !== null && edited && isRamp(edited) ? (
        <RampSheet
          mode="edit"
          type={edited.type}
          place={`Block ${open.index + 1} of ${blocks.length} · ${rampName(edited.type).toLowerCase()}`}
          ftp={ftp}
          from={edited.from}
          to={edited.to}
          seconds={edited.seconds}
          onSave={(block) => saveEdit(open.index, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "edit" && ftp !== null && edited && isSteady(edited) ? (
        <BlockSheet
          mode="edit"
          place={`Block ${open.index + 1} of ${blocks.length} · zone block`}
          ftp={ftp}
          watts={wattsOf(edited.power, ftp)}
          power={edited.power}
          seconds={edited.seconds}
          onSave={(block) => saveEdit(open.index, block)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "blocks" ? (
        <Sheet title="Blocks" closeButton onClose={() => setOpen(null)}>
          <div className={styles.blockList}>
            {blocks.map((block, index) => (
              <OptionRow
                key={index}
                icon={<span aria-hidden="true">{index + 1}</span>}
                title={`Block ${index + 1}`}
                detail={describeBlock(block, ftp)}
                onClick={() => setOpen({ sheet: "actions", index })}
              />
            ))}
          </div>
        </Sheet>
      ) : null}

      {open?.sheet === "actions" && ftp !== null && edited ? (
        <BlockActionsSheet
          blocks={blocks}
          index={open.index}
          ftp={ftp}
          onMove={async (to) => {
            await moveTo(open.index, to);
            setOpen({ sheet: "actions", index: to });
          }}
          onEdit={() => setOpen({ sheet: "edit", index: open.index })}
          onAddBefore={() => setOpen(adding(open.index))}
          onAddAfter={() => setOpen(adding(open.index + 1))}
          onDelete={() =>
            change(
              blocks.filter((_, index) => index !== open.index),
              {
                undoable: { kind: "deleted", before: blocks, index: open.index },
                focus: "message-action",
              },
            )
          }
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "clear" ? (
        <ClearSheet
          blocks={blocks.length}
          // The whole workout goes, its own FTP too: the next one follows the Profile again.
          // Clear is offered only for a new workout, so there is no edit to keep.
          onClear={async () => {
            await replaceDraft(emptyDraft);
            focusNext.current = "slot";
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
