import { useRef, useState } from "react";
import { RampIcon } from "../../ui/RampIcon";
import { ZoneFill } from "../../ui/ZoneBadge";
import {
  choiceDetail,
  choiceName,
  isRampChoice,
  RIDE_CHOICES,
  zoneById,
  type RideChoice,
} from "./rideChoices";
import styles from "./RideTiles.module.css";

/** A tile's width and the gap after it, in px: one tile further along. */
const PITCH = 128;
/** How far a finger moves before a touch is a swipe and not a tap, in px. */
const SWIPE_AFTER_PX = 8;
const COUNT = RIDE_CHOICES.length;

/** [value] brought into [-COUNT / 2, COUNT / 2): how far a tile is from the centre, in tiles. */
function around(value: number): number {
  const half = COUNT / 2;
  return ((((value + half) % COUNT) + COUNT) % COUNT) - half;
}

interface RideTilesProps {
  /** The tile that stands for what the ride is doing: marked as chosen. */
  current: RideChoice;
  /** The tile to bring to the centre: the current one, or the one whose sheet is open. */
  centre: RideChoice;
  ftp: number;
  disabled: boolean;
  /** A tap on a tile other than the current one. */
  onChoose: (choice: RideChoice) => void;
}

/**
 * The "Ride in" tiles (board 2 of "Ride v1"): Warm-up, Z1 to Z6 and Cool-down in one row
 * of large tiles that loops (after the cool-down comes the warm-up again). The tile for what
 * the ride is doing is marked and brought to the centre; dots show which tile is in the
 * centre. A swipe only looks through the tiles; a tap opens "Change zone?".
 *
 * The row is a radio group: Tab reaches the marked tile, the arrow keys move along the row
 * (and bring the tile to the centre), Enter or Space opens its sheet. Every tile is in the
 * page once: the row loops by moving the tiles that go off one side to the other, out of
 * sight, so a screen reader reads each tile once.
 */
export function RideTiles({ current, centre, ftp, disabled, onChoose }: RideTilesProps) {
  const currentIndex = RIDE_CHOICES.indexOf(current);
  const centreIndex = RIDE_CHOICES.indexOf(centre);
  /** The tile at the centre, in tiles; not whole while a swipe moves the row. */
  const [position, setPosition] = useState(centreIndex);
  const [shownCentre, setShownCentre] = useState(centreIndex);
  const [focusIndex, setFocusIndex] = useState(currentIndex);
  const [focusFor, setFocusFor] = useState(currentIndex);
  const [swiping, setSwiping] = useState(false);
  const swipe = useRef<{ pointer: number; startX: number; from: number; moved: boolean } | null>(
    null,
  );
  /** A swipe just ended: the click that follows it is not a tap. */
  const swiped = useRef(false);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const rowRef = useRef<HTMLDivElement>(null);

  /** Whether the whole tile is in the row's view. */
  function inView(tile: HTMLElement): boolean {
    const row = rowRef.current?.getBoundingClientRect();
    if (!row) return true;
    const box = tile.getBoundingClientRect();
    return box.left >= row.left && box.right <= row.right;
  }

  // A new tile to centre: the row moves the short way round to it.
  if (centreIndex !== shownCentre) {
    setShownCentre(centreIndex);
    setPosition((at) => at + around(centreIndex - at));
  }
  // Tab reaches the marked tile again once the ride's tile changes.
  if (currentIndex !== focusFor) {
    setFocusFor(currentIndex);
    setFocusIndex(currentIndex);
  }

  function moveFocus(index: number) {
    const next = ((index % COUNT) + COUNT) % COUNT;
    setFocusIndex(next);
    setPosition((at) => at + around(next - at));
    tiles.current[next]?.focus({ preventScroll: true });
  }

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index - 1);
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (swipe.current !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
    swipe.current = {
      pointer: event.pointerId,
      startX: event.clientX,
      from: position,
      moved: false,
    };
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const now = swipe.current;
    if (now === null || now.pointer !== event.pointerId) return;
    const dx = event.clientX - now.startX;
    if (!now.moved) {
      if (Math.abs(dx) < SWIPE_AFTER_PX) return;
      now.moved = true;
      setSwiping(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setPosition(now.from - dx / PITCH);
  }

  function onPointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const now = swipe.current;
    if (now === null || now.pointer !== event.pointerId) return;
    swipe.current = null;
    if (!now.moved) return;
    swiped.current = true;
    setSwiping(false);
    // The row rests with a whole tile in the centre.
    setPosition((at) => Math.round(at));
    // A click that follows the swipe's end is not a tap; one that never comes must not
    // swallow the next real tap.
    setTimeout(() => {
      swiped.current = false;
    }, 0);
  }

  const centred = ((Math.round(position) % COUNT) + COUNT) % COUNT;
  const centredChoice = RIDE_CHOICES[centred] ?? current;

  return (
    <>
      <div
        ref={rowRef}
        className={styles.row}
        data-swiping={swiping || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div role="radiogroup" aria-label="Ride in" className={styles.track}>
          {RIDE_CHOICES.map((choice, index) => {
            const offset = around(index - position);
            const checked = index === currentIndex;
            return (
              <button
                key={String(choice)}
                ref={(element) => {
                  tiles.current[index] = element;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={index === focusIndex ? 0 : -1}
                disabled={disabled}
                className={styles.tile}
                // A tile that jumps from one side to the other does so out of sight, at once.
                data-far={Math.abs(offset) > COUNT / 2 - 1.5 || undefined}
                style={{ transform: `translateX(calc(-50% + ${offset * PITCH}px))` }}
                onFocus={(event) => {
                  // Also the tile that holds the Tab stop, when a swipe has moved it out of
                  // sight: the row clips, so the browser cannot scroll it into view.
                  if (focusIndex !== index || !inView(event.currentTarget)) moveFocus(index);
                }}
                onKeyDown={(event) => onKeyDown(event, index)}
                onClick={() => {
                  if (swiped.current) return;
                  if (!checked) onChoose(choice);
                }}
              >
                <ChoiceIcon choice={choice} />
                <span className={styles.words}>
                  <strong className={styles.name}>{choiceName(choice)}</strong>
                  <span className={styles.detail}>{choiceDetail(choice, ftp)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className={styles.dots} aria-hidden="true">
        {RIDE_CHOICES.map((choice, index) => (
          <span
            key={String(choice)}
            className={styles.dot}
            data-on={index === centred || undefined}
            data-zone={
              index === centred && !isRampChoice(centredChoice) ? centredChoice : undefined
            }
          />
        ))}
      </div>
    </>
  );
}

/** The zone on its colour, or the ramp's picture. */
function ChoiceIcon({ choice }: { choice: RideChoice }) {
  if (isRampChoice(choice)) return <RampIcon type={choice} size={30} />;
  return <ZoneFill zone={zoneById(choice)} />;
}
