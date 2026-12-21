import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  blockSeconds,
  clampIntervalDuration,
  clampWatts,
  formatDuration,
  INTERVAL_MAX,
  INTERVAL_MIN,
  INTERVAL_STEP,
  maxRepeats,
  maxWatts,
  parseDuration,
  percentOfFtp,
  POWER_MAX,
  powerOf,
  REPEATS_MAX,
  REPEATS_MIN,
  ROUND_STEPS_MAX,
  ROUND_STEPS_MIN,
  roundSeconds,
  wattsOf,
  zoneOfWatts,
  zoneStartWatts,
  type IntervalsBlock,
  type RoundStep,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  TrashIcon,
} from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { ZoneTag } from "../../ui/ZoneBadge";
import styles from "./BlockSheet.module.css";
import { IntervalsPreview } from "./IntervalsPreview";
import own from "./IntervalsSheet.module.css";
import { durationSteps } from "./durationSteps";
import { StepperField } from "./StepperField";

/** One press of − or + changes a power by this many watts. */
const POWER_STEP = 5;

interface IntervalsSheetProps {
  /** "add" for a new block, "edit" for one that is in the workout. */
  mode: "add" | "edit";
  /** Where the block is or goes, in words: "New block · after block 4". */
  place: string;
  ftp: number;
  /** What the sheet starts from: a new block (`newIntervals`) or the one being edited. */
  block: IntervalsBlock;
  /** Saves the block on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (block: IntervalsBlock) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/** Whole watts typed in a field: "154" or "154 W"; null when it is not that. */
function readWatts(text: string, ftp: number): number | null {
  const digits = /^\s*(\d{1,4})\s*w?\s*$/i.exec(text)?.[1];
  return digits === undefined ? null : clampWatts(Number(digits), ftp);
}

/** A number of rounds typed in the field: "5" or "5 ×" (or "5x"); null when it is not that. */
function readRepeats(text: string, most: number): number | null {
  const digits = /^\s*(\d{1,3})\s*[×x]?\s*$/i.exec(text)?.[1];
  return digits === undefined ? null : Math.min(most, Math.max(REPEATS_MIN, Number(digits)));
}

/** A step while the sheet is open. */
interface DraftStep {
  /** Tells the steps apart while they move. */
  id: number;
  /** The step as it came: its share of the FTP is kept while its watts are. */
  start: RoundStep;
  watts: number;
  seconds: number;
}

type Direction = "earlier" | "later";

interface ClosedStepProps {
  step: DraftStep;
  /** Its place in the round, from 1, of how many. */
  number: number;
  count: number;
  ftp: number;
  onOpen: () => void;
  disabled: boolean;
}

/** A step in one line: a tap opens it. */
function ClosedStep({ step, number, count, ftp, onOpen, disabled }: ClosedStepProps) {
  const zone = zoneOfWatts(step.watts, ftp);
  const time = formatDuration(step.seconds);
  return (
    <button
      type="button"
      className={own.closed}
      aria-label={`Step ${number} of ${count}: Z${zone.id} ${zone.name}, ${step.watts} W, ${time}. Edit`}
      onClick={onOpen}
      disabled={disabled}
    >
      <span className={own.number}>{number}</span>
      <span className={own.values}>
        <ZoneTag zone={zone} />
        <span className={own.watts}>{step.watts} W</span>
        <span>{time}</span>
      </span>
      <ChevronDownIcon size={18} />
    </button>
  );
}

interface OpenStepProps {
  cardRef: React.Ref<HTMLFieldSetElement>;
  step: DraftStep;
  number: number;
  count: number;
  ftp: number;
  onWatts: (watts: number) => void;
  onSeconds: (seconds: number) => void;
  onMove: (direction: Direction) => void;
  onRemove: () => void;
  disabled: boolean;
}

/**
 * The step being edited: its zone, its power and how long it lasts. As in the zone block's
 * sheet, the zone follows the power and a tap on a zone jumps into it.
 */
function OpenStep({
  cardRef,
  step: { watts, seconds },
  number,
  count,
  ftp,
  onWatts,
  onSeconds,
  onMove,
  onRemove,
  disabled,
}: OpenStepProps) {
  const zoneGroup = useId();
  const zone = zoneOfWatts(watts, ftp);
  const highest = maxWatts(ftp);
  const title = `Step ${number}`;
  const lower = `step ${number}`;

  return (
    <fieldset ref={cardRef} tabIndex={-1} className={own.card}>
      <legend className="visually-hidden">
        {title} of {count}
      </legend>
      <div className={own.head}>
        <span className={own.number} aria-hidden="true">
          {number}
        </span>
        <span className={own.title}>
          <span className={styles.name} aria-hidden="true">
            {title}
          </span>
          <span className={own.share} aria-live="polite">
            <span className="visually-hidden">{title}: </span>
            {percentOfFtp(watts, ftp)}% FTP
            <span className="visually-hidden">
              , Z{zone.id} {zone.name}
            </span>
          </span>
        </span>
        <button
          type="button"
          className={own.icon}
          data-move="earlier"
          aria-label={`Move ${lower} earlier`}
          disabled={disabled || number === 1}
          onClick={() => onMove("earlier")}
        >
          <ArrowUpIcon size={20} />
        </button>
        <button
          type="button"
          className={own.icon}
          data-move="later"
          aria-label={`Move ${lower} later`}
          disabled={disabled || number === count}
          onClick={() => onMove("later")}
        >
          <ArrowDownIcon size={20} />
        </button>
        <button
          type="button"
          className={own.icon}
          aria-label={`Remove ${lower}`}
          disabled={disabled || count <= ROUND_STEPS_MIN}
          onClick={onRemove}
        >
          <TrashIcon size={20} />
        </button>
      </div>
      <div role="radiogroup" aria-label={`${title} zone`} className={styles.zones}>
        {ZONES.map((item) => (
          <label key={item.id} className={styles.zone} data-zone={item.id}>
            <input
              type="radio"
              name={zoneGroup}
              className="visually-hidden"
              aria-label={`Z${item.id} ${item.name}`}
              checked={item.id === zone.id}
              disabled={disabled}
              onChange={() => onWatts(zoneStartWatts(item.id, ftp))}
            />
            <span aria-hidden="true">Z{item.id}</span>
          </label>
        ))}
      </div>
      <div className={own.line}>
        <span className={own.field}>Power</span>
        <StepperField
          label={`${title} power in watts`}
          shown={`${watts} W`}
          typed={String(watts)}
          read={(text) => readWatts(text, ftp)}
          onChange={onWatts}
          down={{
            label: `Decrease ${lower} power by ${POWER_STEP} watts`,
            value: watts > 0 ? Math.max(0, watts - POWER_STEP) : null,
          }}
          up={{
            label: `Increase ${lower} power by ${POWER_STEP} watts`,
            value: watts < highest ? Math.min(highest, watts + POWER_STEP) : null,
          }}
          inputMode="numeric"
          disabled={disabled}
        />
      </div>
      <div className={own.line}>
        <span className={own.field}>Duration</span>
        <StepperField
          label={`${title} duration`}
          shown={formatDuration(seconds)}
          typed={formatDuration(seconds)}
          read={(text) => {
            const typed = parseDuration(text);
            return typed === null ? null : clampIntervalDuration(typed);
          }}
          onChange={onSeconds}
          {...durationSteps(seconds, `${lower} duration`, {
            step: INTERVAL_STEP,
            min: INTERVAL_MIN,
            max: INTERVAL_MAX,
          })}
          inputMode="decimal"
          disabled={disabled}
        />
      </div>
    </fieldset>
  );
}

/**
 * The details of an intervals block: the steps of a round, one of them open at a time, and
 * how many rounds, under a preview of every round. Steps are added (a copy of the last one),
 * moved and removed here, from 2 to 6. The same sheet adds a block and edits one: only the
 * title and the main button differ.
 *
 * The whole block lasts at most 3 hours (`maxRepeats`): a longer round lowers the number of
 * rounds at once, and the Repeats row says why. A single round over 3 hours, which four
 * steps or more can make, cannot be saved: the sheet says so above its buttons.
 */
export function IntervalsSheet({ mode, place, ftp, block, onSave, onClose }: IntervalsSheetProps) {
  const [steps, setSteps] = useState<DraftStep[]>(() =>
    block.steps.map((start, id) => ({
      id,
      start,
      watts: wattsOf(start.power, ftp),
      seconds: start.seconds,
    })),
  );
  const [openId, setOpenId] = useState(0);
  const [repeats, setRepeats] = useState(block.repeats);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const cardRef = useRef<HTMLFieldSetElement>(null);
  /** What gets the focus once the change is on the screen: the open card, or its arrow. */
  const focusNext = useRef<"card" | Direction | null>(null);

  // The control that was tapped may be gone or moved: the focus follows the open step, so a
  // screen reader and a keyboard go on from it, and the card is scrolled into view.
  useLayoutEffect(() => {
    const target = focusNext.current;
    const card = cardRef.current;
    if (target === null || card === null) return;
    focusNext.current = null;
    const arrow =
      target === "card"
        ? null
        : card.querySelector<HTMLElement>(`[data-move="${target}"]:not(:disabled)`);
    (arrow ?? card).focus({ preventScroll: true });
    // jsdom, used in tests, does not scroll.
    card.scrollIntoView?.({ block: "nearest" });
  });

  const fitting = maxRepeats(steps);
  const tooLong = fitting < REPEATS_MIN;
  const most = Math.max(REPEATS_MIN, fitting);

  // The message makes the pinned bar taller: the step being edited stays clear of it.
  useLayoutEffect(() => {
    if (tooLong) cardRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [tooLong]);

  /** Every change of the steps: the rounds that no longer fit in 3 hours go. */
  function put(next: DraftStep[]) {
    setSteps(next);
    setRepeats((now) => Math.max(REPEATS_MIN, Math.min(now, maxRepeats(next))));
  }

  function change(id: number, changed: { watts: number } | { seconds: number }) {
    put(steps.map((step) => (step.id === id ? { ...step, ...changed } : step)));
  }

  function openStep(id: number) {
    setOpenId(id);
    focusNext.current = "card";
  }

  function addStep() {
    const last = steps.at(-1);
    if (!last || steps.length >= ROUND_STEPS_MAX) return;
    const id = Math.max(...steps.map((step) => step.id)) + 1;
    put([...steps, { ...last, id }]);
    openStep(id);
  }

  function moveStep(index: number, direction: Direction) {
    const next = [...steps];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(index + (direction === "earlier" ? -1 : 1), 0, moved);
    put(next);
    focusNext.current = direction;
  }

  /** The step that takes the place of the removed one opens; after the last, the one before. */
  function removeStep(index: number) {
    const next = steps.filter((_, at) => at !== index);
    const follower = next[Math.min(index, next.length - 1)];
    if (!follower || next.length < ROUND_STEPS_MIN) return;
    put(next);
    openStep(follower.id);
  }

  /**
   * The block as it is kept. Whole watts are a rounded share: a power whose watts did not
   * change keeps the share it came with, so an edit of a duration never moves it.
   */
  const changedBlock: IntervalsBlock = {
    type: "intervals",
    steps: steps.map(({ start, watts, seconds }) => ({
      power:
        watts === wattsOf(start.power, ftp)
          ? start.power
          : Math.min(POWER_MAX, powerOf(watts, ftp)),
      seconds,
    })),
    repeats,
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || tooLong) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(changedBlock);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={mode === "add" ? "Intervals" : "Edit intervals"}
      subtitle={place}
      aside={`${formatDuration(blockSeconds(changedBlock))} total`}
      onClose={onClose}
      // While the block is being written the sheet stays as it is.
      busy={saving}
    >
      <form className={own.form} onSubmit={(event) => void save(event)}>
        <IntervalsPreview steps={steps} repeats={repeats} ftp={ftp} />

        <div className={own.line}>
          <div>
            <span className={styles.name}>One round</span>
            <span className={styles.detail} aria-live="polite">
              {steps.length} steps · {formatDuration(roundSeconds(steps))}
            </span>
          </div>
          <button
            type="button"
            className={own.add}
            onClick={addStep}
            disabled={saving || steps.length >= ROUND_STEPS_MAX}
          >
            <PlusIcon size={16} />
            Add step
          </button>
        </div>

        {steps.map((step, index) =>
          step.id === openId ? (
            <OpenStep
              key={step.id}
              cardRef={cardRef}
              step={step}
              number={index + 1}
              count={steps.length}
              ftp={ftp}
              onWatts={(watts) => change(step.id, { watts })}
              onSeconds={(seconds) => change(step.id, { seconds })}
              onMove={(direction) => moveStep(index, direction)}
              onRemove={() => removeStep(index)}
              disabled={saving}
            />
          ) : (
            <ClosedStep
              key={step.id}
              step={step}
              number={index + 1}
              count={steps.length}
              ftp={ftp}
              onOpen={() => openStep(step.id)}
              disabled={saving}
            />
          ),
        )}

        <div className={own.line}>
          <div>
            <span className={styles.name}>Repeats</span>
            <span className={styles.detail} aria-live="polite">
              {tooLong
                ? "no round fits in 3 hours"
                : most < REPEATS_MAX
                  ? `at most ${most} in 3 hours`
                  : "the round, × times"}
            </span>
          </div>
          <StepperField
            label="Number of repeats"
            shown={`${repeats} ×`}
            typed={String(repeats)}
            read={(text) => readRepeats(text, most)}
            onChange={setRepeats}
            down={{ label: "Fewer repeats", value: repeats > REPEATS_MIN ? repeats - 1 : null }}
            up={{ label: "More repeats", value: repeats < most ? repeats + 1 : null }}
            inputMode="numeric"
            disabled={saving}
          />
        </div>

        <div className={own.pinned}>
          {tooLong || failed ? (
            <p role="alert" className={styles.problem}>
              {tooLong
                ? "One round is longer than 3 hours. Shorten or remove a step."
                : "The block could not be saved. Try again."}
            </p>
          ) : null}
          <div className={own.buttons}>
            <SecondaryButton onClick={onClose} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving || tooLong}>
              <CheckIcon />
              {mode === "add" ? "Add intervals" : "Save changes"}
            </PrimaryButton>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
