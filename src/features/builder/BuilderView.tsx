import { useLayoutEffect, useRef, useState } from "react";
import { useDraft } from "../../app/DraftContext";
import { useProfile } from "../../app/ProfileContext";
import {
  DURATION_DEFAULT,
  formatDuration,
  totalSeconds,
  wattsOf,
  zoneStartWatts,
  type Block,
} from "../../domain/workout";
import { formatRange, zoneRanges, type ZoneId } from "../../domain/zones";
import { SmallButton } from "../../ui/Button";
import { Message } from "../../ui/Message";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { AddBlockSheet } from "./AddBlockSheet";
import { BlockActionsSheet } from "./BlockActionsSheet";
import { BlockSheet } from "./BlockSheet";
import styles from "./BuilderView.module.css";
import { ClearSheet } from "./ClearSheet";
import { WorkoutGraph } from "./WorkoutGraph";

/** The sheet that is open over the Builder, if any. `at` is where a new block goes. */
type Open =
  | { sheet: "ftp"; thenAddAt: number | null; focusAfter?: string }
  | { sheet: "add"; at: number }
  | { sheet: "new"; at: number; zone: ZoneId }
  | { sheet: "edit"; index: number }
  | { sheet: "actions"; index: number }
  | { sheet: "clear" };

/** The block that was just deleted, so it can be put back. */
interface Deleted {
  /** The workout as it was before. */
  before: Block[];
  index: number;
}

/**
 * The Builder: a workout as blocks in a graph. A block is added in the dashed slot or
 * beside another block, and a tap on a block opens what can be done with it. The workout
 * is kept on the phone after every change, so leaving the Builder or the app loses nothing.
 */
export function BuilderView() {
  const { profile, saveFtp } = useProfile();
  const { draft, saveBlocks, saving } = useDraft();
  const [open, setOpen] = useState<Open | null>(null);
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [undo, setUndo] = useState<"ready" | "running" | "failed">("ready");
  const viewRef = useRef<HTMLDivElement>(null);
  /** What gets the focus once the sheets are closed, when what had it is gone. */
  const focusNext = useRef<string | null>(null);
  /** True from the moment the FTP sheet saved until it closed. */
  const ftpSaved = useRef(false);

  const { ftp } = profile;
  const { blocks } = draft;
  const total = totalSeconds(blocks);

  // A change can remove the control the focus would return to (the first slot, a block,
  // "Clear", "Undo"). The focus then goes to what took its place, in the same step as the
  // change on the screen, after the closing sheet has given the focus back.
  useLayoutEffect(() => {
    if (open !== null || focusNext.current === null) return;
    const target = viewRef.current?.querySelector<HTMLElement>(
      `[data-focus="${focusNext.current}"]`,
    );
    focusNext.current = null;
    target?.focus({ preventScroll: true });
  });

  /** Writes the workout, then forgets the deleted block unless this change was the deletion. */
  async function change(next: Block[], after: { focus?: string; deleted?: Deleted } = {}) {
    await saveBlocks(next);
    setDeleted(after.deleted ?? null);
    setUndo("ready");
    focusNext.current = after.focus ?? null;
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

  async function putBack() {
    if (!deleted || saving) return;
    setUndo("running");
    try {
      await change(deleted.before, { focus: `block-${deleted.index}` });
    } catch {
      setUndo("failed");
    }
  }

  function placeOfNew(at: number): string {
    if (blocks.length === 0) return "New block · first block";
    return at === 0 ? "New block · before block 1" : `New block · after block ${at}`;
  }

  const edited =
    open?.sheet === "edit" || open?.sheet === "actions" ? blocks[open.index] : undefined;

  return (
    <div ref={viewRef} className={styles.view}>
      <div className={styles.titleRow}>
        <h1 className={styles.title} tabIndex={-1}>
          New workout
        </h1>
        {blocks.length > 0 ? (
          <SmallButton onClick={() => show({ sheet: "clear" })}>Clear</SmallButton>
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
            >
              Set FTP
            </SmallButton>
          </>
        ) : (
          <span className={styles.ftp}>{ftp} W</span>
        )}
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
        onAdd={() => show(adding(blocks.length))}
        onBlock={(index) =>
          show(ftp === null ? { sheet: "ftp", thenAddAt: null } : { sheet: "actions", index })
        }
      />

      {blocks.length > 0 ? (
        <div className={styles.totals}>
          <span>
            <strong>Total {formatDuration(total)}</strong> · {blocks.length}{" "}
            {blocks.length === 1 ? "block" : "blocks"}
          </span>
          <span>Tap a block for options</span>
        </div>
      ) : null}

      <Message
        text={
          deleted === null
            ? null
            : undo === "failed"
              ? "The block could not be put back"
              : "Block deleted"
        }
        tone={undo === "failed" ? "problem" : "done"}
        action={{
          label: undo === "failed" ? "Try again" : "Undo",
          onClick: () => void putBack(),
          disabled: saving,
        }}
      />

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

      {open?.sheet === "add" && ftp !== null ? (
        <AddBlockSheet
          ftp={ftp}
          onPick={(zone) => setOpen({ sheet: "new", at: open.at, zone })}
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
          onSave={(block) =>
            change([...blocks.slice(0, open.at), block, ...blocks.slice(open.at)], {
              // The first slot is replaced by the small one after the block.
              focus: blocks.length === 0 ? "slot" : undefined,
            })
          }
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "edit" && ftp !== null && edited ? (
        <BlockSheet
          mode="edit"
          place={`Block ${open.index + 1} of ${blocks.length} · zone block`}
          ftp={ftp}
          watts={wattsOf(edited.power, ftp)}
          power={edited.power}
          seconds={edited.seconds}
          onSave={(block) =>
            change(blocks.map((item, index) => (index === open.index ? block : item)))
          }
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "actions" && edited ? (
        <BlockActionsSheet
          title={`Block ${open.index + 1} of ${blocks.length}`}
          detail={`Zone block · ${formatDuration(edited.seconds)}`}
          onEdit={() => setOpen({ sheet: "edit", index: open.index })}
          onAddBefore={() => setOpen(adding(open.index))}
          onAddAfter={() => setOpen(adding(open.index + 1))}
          onDelete={() =>
            change(
              blocks.filter((_, index) => index !== open.index),
              { deleted: { before: blocks, index: open.index }, focus: "message-action" },
            )
          }
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.sheet === "clear" ? (
        <ClearSheet
          blocks={blocks.length}
          onClear={() => change([], { focus: "slot" })}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
