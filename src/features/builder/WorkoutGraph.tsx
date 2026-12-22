import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SmallButton } from "../../ui/Button";
import {
  blockSeconds,
  endPower,
  formatDuration,
  isIntervals,
  isRamp,
  percentOfFtp,
  rampName,
  startPower,
  totalSeconds,
  wattsOf,
  zonesOfEnds,
  type Block,
} from "../../domain/workout";
import { listed } from "../../domain/words";
import { zoneRanges } from "../../domain/zones";
import { PlusIcon } from "../../ui/icons";
import { dragLayout, type DragLayout } from "./blockDrag";
import { BlockShape } from "./BlockShape";
import {
  blockZones,
  blockBoxes,
  GRAPH,
  INTERVALS_TOP,
  over,
  slotBox,
  timeline,
  ticksOnScreen,
  timeTicks,
  WINDOW_MINUTES,
  yOfPower,
  zoneBands,
  type BlockBox,
  type BlockZones,
  type Timeline,
} from "./graph";
import { DragChip, LiftedBlock, ScrollingEdge } from "./LiftedBlock";
import { useBlockDrag } from "./useBlockDrag";
import styles from "./WorkoutGraph.module.css";

/** The FTP the zones are worked out with when the rider has none: only the shares matter. */
const NO_FTP = 1000;

interface WorkoutGraphProps {
  blocks: readonly Block[];
  /** The FTP that turns the blocks into watts; null if the rider has none yet. */
  ftp: number | null;
  /** The slot: "Add first block" on an empty graph, "+" after the last block. */
  onAdd: () => void;
  onList: () => void;
  onBlock: (index: number) => void;
  /** A block was dragged to another place. Settles once that is written, or was not. */
  onMove: (from: number, to: number) => Promise<void>;
  /**
   * True while the workout is being written and nothing may start from it. The buttons
   * keep their look and the focus: the moment is short, and happens at every change.
   */
  held?: boolean;
  /** True while a sheet is open over the graph: no block may be dragged under it. */
  covered?: boolean;
  /**
   * A block the Builder wants on screen: one just added (`end` when it was added at the
   * end, so the + after it shows too), moved or put back. A new object for each request;
   * the last one wins. Focus alone scrolls the graph only when it comes from a keyboard.
   */
  show?: { index: number; end?: boolean } | null;
  /** Which workout this is, from the draft: the scroll position is kept for it alone. */
  generation?: number;
}

/**
 * Where the graph was scrolled to, kept while the app is open and the Builder left, for
 * the workout in the Builder (its draft's `generation`): another workout (an import, Edit
 * or Duplicate, a Builder emptied after a save) opens at the start.
 */
const kept = { left: 0, generation: 0 };
const keptFor = (generation: number) => (kept.generation === generation ? kept.left : 0);

/** A block narrower than this many px is hard to tap: the Blocks button lists them all. */
const TAP_WIDTH = 44;
/** The label column's text: 12.3 units, as on the board, but never under 11 px. */
const LABEL_SIZE = 12.3;
const LABEL_MIN_PX = 11;
/** The intervals label keeps this many px clear of the FTP chip at the window's right. */
const CHIP_CLEARANCE = 34;
/** The overview strip draws 132% FTP (the top of the plot) 20 px tall, a block at least 2 px. */
const STRIP_PLOT_PX = 20;
const STRIP_MIN_PX = 2;
/** The frame on the strip, the part on screen, is never narrower than this. */
const FRAME_MIN_PX = 14;

/** Whether the focus shows, as it does when it came from a keyboard or a screen reader. */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * What a block is, in words: "Z2 Endurance, 135 W, 10:00", for a ramp "Warm-up, 92 to
 * 154 W, 10:00", for intervals "Intervals, 3 rounds of 12:00 at 189 W and 4:00 at 103 W,
 * 48:00", every step of a round named. Without an FTP the power is a share of it: "45 to 75% FTP".
 */
export function describeBlock(block: Block, ftp: number | null): string {
  const shown = (power: number) =>
    ftp === null ? percentOfFtp(wattsOf(power, NO_FTP), NO_FTP) : wattsOf(power, ftp);
  const unit = ftp === null ? "% FTP" : " W";
  const duration = formatDuration(blockSeconds(block));
  if (isIntervals(block)) {
    const { steps, repeats } = block;
    const rounds = repeats === 1 ? "1 round" : `${repeats} rounds`;
    const round = steps.map(
      ({ power, seconds }) => `${formatDuration(seconds)} at ${shown(power)}${unit}`,
    );
    return `Intervals, ${rounds} of ${listed(round)}, ${duration}`;
  }
  if (isRamp(block)) {
    const from = shown(startPower(block));
    const to = shown(endPower(block));
    return `${rampName(block.type)}, ${from} to ${to}${unit}, ${duration}`;
  }
  const zone = zonesOfEnds(block, ftp ?? NO_FTP).start;
  return `Z${zone.id} ${zone.name}, ${shown(block.power)}${unit}, ${duration}`;
}

/**
 * The workout as a graph: time across, power up, a bar per block in its zone's colour.
 * Thirty minutes always fill the window, whatever the workout's length; a longer workout
 * scrolls sideways under the watt labels, the zone bands and the FTP line, which stay put,
 * and an overview strip under the graph shows all of it. The drawings are pictures; the
 * blocks and the slot are buttons laid over them.
 */
export function WorkoutGraph({
  blocks,
  ftp,
  onAdd,
  onList,
  onBlock,
  onMove,
  held,
  covered,
  show,
  generation = 0,
}: WorkoutGraphProps) {
  const total = totalSeconds(blocks);
  const graph = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>(GRAPH.width);
  const [opensAt] = useState(() => keptFor(generation));
  // The scroll position with the workout it is for: another workout reads as the start.
  const [scrolled, setScrolled] = useState({ left: opensAt, generation });
  const scroll = scrolled.generation === generation ? scrolled.left : 0;
  // From the first moment, what is kept is this workout's place; another workout put in
  // while the graph is shown (an import) starts at the start.
  const shown = useRef<number | null>(null);
  /** Whether the place to open at was put back, or no longer may be (another workout). */
  const restored = useRef(false);
  useLayoutEffect(() => {
    const first = shown.current === null;
    shown.current = generation;
    if (first) {
      kept.generation = generation;
      kept.left = opensAt;
      return;
    }
    if (kept.generation === generation) return;
    kept.generation = generation;
    kept.left = 0;
    // A place the graph has not put back yet was the other workout's.
    restored.current = true;
    if (scroller.current) scroller.current.scrollLeft = 0;
    // Only another workout resets the place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation]);
  useLayoutEffect(() => {
    const element = graph.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Nothing of the drawing depends on the scroll but the intervals labels and the strip's
  // frame: worked out once per change of the blocks or of the width.
  const line = useMemo(() => timeline(blocks, width), [blocks, width]);
  const ticks = useMemo(() => timeTicks(line), [line]);
  const boxes = useMemo(() => blockBoxes(blocks, line.perSecond), [blocks, line]);
  const slot = useMemo(() => slotBox(blocks, line), [blocks, line]);
  const zones = useMemo(
    () => blocks.map((block) => blockZones(block, ftp ?? NO_FTP)),
    [blocks, ftp],
  );
  const { unit } = line;
  const windowPx = line.window * unit;
  const maxScroll = Math.max(0, (line.content - line.window) * unit);
  const scrolls = maxScroll > 0.5;
  const at = Math.min(scroll, maxScroll);
  const labelSize = Math.max(LABEL_SIZE, LABEL_MIN_PX / unit);
  const needsList = boxes.some((box) => box.width * unit < TAP_WIDTH);

  const pxPerSecond = line.perSecond * unit;
  const layoutOf = (index: number, shift: number) =>
    dragLayout(blocks.map(blockSeconds), index, shift / pxPerSecond);
  const lift = useBlockDrag({
    scroller,
    blocks,
    held: held === true || covered === true,
    onDrop: async (index, shift) => {
      const { place } = layoutOf(index, shift);
      if (place !== index) await onMove(index, place);
    },
  });
  const layout = lift && layoutOf(lift.index, lift.shift);
  // The block under the finger. Once let go it is drawn like the others, in its new place.
  const lifted = lift && layout && !lift.dropped ? liftedBlock(lift.index, layout) : null;

  function liftedBlock(index: number, { place, starts, lifted: now }: DragLayout) {
    const landsAt = starts[index] as number;
    const numbered = `${place + 1} of ${blocks.length}`;
    const block = blocks[index] as Block;
    const box = boxes[index] as BlockBox;
    return {
      index,
      block,
      box,
      top: isIntervals(block) ? INTERVALS_TOP : box.y,
      x: now * line.perSecond,
      landing: landsAt * line.perSecond,
      text:
        lift?.moved || place !== index
          ? `Place ${numbered} · starts at ${formatDuration(landsAt)}`
          : `Block ${numbered} · drag to move`,
    };
  }

  // Back where the rider left it, once the graph has its real width: the content's width
  // in px depends on it.
  useLayoutEffect(() => {
    const element = scroller.current;
    const measured = graph.current?.getBoundingClientRect().width ?? 0;
    if (!element || restored.current || (measured > 0 && Math.abs(measured - width) > 0.5)) {
      return;
    }
    restored.current = true;
    element.scrollLeft = opensAt;
    // A graph that cannot scroll as far stops short, without a scroll event: keep what the
    // scroller really shows.
    kept.left = element.scrollLeft;
    setScrolled({ left: kept.left, generation });
    // Once, when the width is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  function scrollTo(left: number) {
    const element = scroller.current;
    if (!element) return;
    const target = Math.max(0, Math.min(maxScroll, left));
    if (typeof element.scrollTo === "function") {
      element.scrollTo({ left: target, behavior: reducedMotion() ? "instant" : "smooth" });
    } else {
      element.scrollLeft = target;
    }
  }

  /**
   * Brings a block on screen, in the middle of the window, unless enough of it is there
   * already: all of it, or 44 px of a wider one (a long block never fits whole).
   */
  function reveal(index: number) {
    const box = boxes[index];
    const element = scroller.current;
    if (!box || !element) return;
    const left = box.x * unit;
    const wide = box.width * unit;
    const now = element.scrollLeft;
    const shown = Math.min(left + wide, now + windowPx) - Math.max(left, now);
    if (shown >= Math.min(wide, TAP_WIDTH) - 0.5) return;
    scrollTo(wide >= windowPx ? left : left - (windowPx - wide) / 2);
  }

  // The block the Builder asked for, on screen: after an add at the end, the + too.
  useLayoutEffect(() => {
    if (show == null) return;
    if (show.end) scrollTo(maxScroll);
    else reveal(show.index);
    // Only a new request moves the graph.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  const ranges = ftp === null ? null : zoneRanges(ftp);
  const label =
    blocks.length === 0
      ? "Empty workout graph"
      : `Workout graph: ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}, ${formatDuration(total)} in total.` +
        (scrolls ? " Scrolls sideways." : "");
  const fade = !scrolls
    ? undefined
    : at > 1 && at < maxScroll - 1
      ? styles.fadeBoth
      : at > 1
        ? styles.fadeStart
        : at < maxScroll - 1
          ? styles.fadeEnd
          : undefined;
  const windowRight = GRAPH.left + line.window;
  // The part of the window an intervals label may use: not under the FTP chip.
  // While a block is lifted there are no labels: they would slide with the blocks.
  const from = lift ? 0 : at / unit;
  const to = lift ? 0 : (at + windowPx - CHIP_CLEARANCE) / unit;
  // The same object while nothing in it changes, so a drag does not draw every shape again.
  const grouped = useMemo(() => ({ visible: [from, to] as const, unit }), [from, to, unit]);
  const bands = zoneBands();
  // "FTP" is about 1.9 times its size wide, with 4 px of pill at each side.
  const chipRight = GRAPH.width - 12 / unit;
  const chipWidth = labelSize * 1.9 + 8 / unit;

  const plot = (
    <section ref={graph} aria-label="Workout graph" className={styles.graph}>
      <svg
        viewBox={`0 0 ${GRAPH.width} ${GRAPH.height}`}
        width="100%"
        aria-hidden="true"
        className={styles.drawing}
      >
        {bands.map((band) => (
          <rect
            key={band.zone}
            className={styles.band}
            data-zone={band.zone}
            x={GRAPH.left}
            y={band.y}
            width={line.window}
            height={band.height}
          />
        ))}
        <line
          className={styles.base}
          x1={GRAPH.left}
          x2={windowRight}
          y1={GRAPH.base}
          y2={GRAPH.base}
        />
        <line
          className={styles.ftpLine}
          x1={GRAPH.left}
          x2={windowRight}
          y1={yOfPower(1)}
          y2={yOfPower(1)}
        />
        <g className={styles.axisLabel} textAnchor="end" style={{ fontSize: labelSize }}>
          {ranges
            ? ranges.map(({ zone, to }) =>
                to === null || zone.upTo === null ? null : (
                  <text key={zone.id} x={GRAPH.left - 4} y={yOfPower(zone.upTo / 100) + 3}>
                    {to}
                  </text>
                ),
              )
            : null}
          {ranges ? (
            <text x={GRAPH.left - 4} y={GRAPH.base + 3}>
              0 W
            </text>
          ) : null}
          {/* The time marks' unit, once, under "0 W". */}
          <text x={GRAPH.left - 4} y={GRAPH.base + 15}>
            min
          </text>
        </g>
      </svg>

      <div
        ref={scroller}
        role="group"
        aria-label={label}
        className={[styles.window, fade].filter(Boolean).join(" ")}
        style={{
          left: `${(GRAPH.left / GRAPH.width) * 100}%`,
          width: `${(line.window / GRAPH.width) * 100}%`,
        }}
        onScroll={(event) => {
          kept.left = event.currentTarget.scrollLeft;
          setScrolled({ left: kept.left, generation });
        }}
      >
        <div
          className={styles.content}
          data-lifting={lift ? "" : undefined}
          style={{ width: `${line.content * unit}px` }}
        >
          <svg
            viewBox={`0 0 ${line.content} ${GRAPH.height}`}
            width="100%"
            height="100%"
            aria-hidden="true"
            className={styles.drawing}
          >
            <g className={styles.tick}>
              {ticks.map(({ x, minutes }) => {
                const mark = Math.min(x, line.content - 0.5);
                return (
                  <line key={minutes} x1={mark} x2={mark} y1={GRAPH.base} y2={GRAPH.base + 4} />
                );
              })}
            </g>
            <g className={styles.axisLabel} style={{ fontSize: labelSize }}>
              {ticksOnScreen(ticks, at / unit, at / unit + line.window).map(({ x, minutes }) => (
                <text
                  key={minutes}
                  className={styles.minute}
                  x={x}
                  y={GRAPH.base + 15}
                  // Centred on its minute, but never across a side of the window. CSS knows
                  // how wide the number is really drawn, whatever the phone's text size.
                  style={{
                    transform: `translateX(clamp(${at / unit - x}px, -50%, calc(${at / unit + line.window - x}px - 100%)))`,
                  }}
                >
                  {minutes}
                </text>
              ))}
            </g>
            {boxes.map((box, index) =>
              index === lifted?.index ? null : (
                <g
                  // Blocks have no identity of their own: the place in the list tells them apart.
                  key={index}
                  className={layout ? styles.sliding : undefined}
                  style={
                    layout
                      ? {
                          transform: `translateX(${(layout.starts[index] as number) * line.perSecond - box.x}px)`,
                        }
                      : undefined
                  }
                >
                  <BlockShape
                    block={blocks[index] as Block}
                    box={box}
                    zones={zones[index] as BlockZones}
                    base={GRAPH.base}
                    // Only an intervals label follows the scroll: the other shapes stay as drawn.
                    grouped={isIntervals(blocks[index] as Block) ? grouped : undefined}
                  />
                </g>
              ),
            )}
          </svg>

          {boxes.map((box, index) => (
            <button
              key={index}
              type="button"
              className={styles.blockButton}
              data-focus={`block-${index}`}
              data-block={index}
              // As tall as the plot, so a low block is as easy to tap as a high one.
              style={over({ ...box, y: GRAPH.top, height: GRAPH.base - GRAPH.top }, line.content)}
              aria-label={`Block ${index + 1} of ${blocks.length}: ${describeBlock(blocks[index] as Block, ftp)}`}
              aria-disabled={held || undefined}
              // Keyboard and TalkBack focus only: focus the Builder hands back after a sheet
              // must not undo a scroll it asked for (`show`).
              onFocus={(event) => {
                if (focusVisible(event.currentTarget)) reveal(index);
              }}
              onClick={() => onBlock(index)}
            />
          ))}

          {blocks.length === 0 ? (
            <button
              type="button"
              className={styles.firstSlot}
              data-focus="slot"
              style={over(slot, line.content)}
              aria-disabled={held || undefined}
              onClick={onAdd}
            >
              <PlusIcon size={24} />
              <span>Add first block</span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.slot}
              data-focus="slot"
              style={over(slot, line.content)}
              aria-label="Add block after the last one"
              aria-disabled={held || undefined}
              onClick={onAdd}
            >
              <PlusIcon size={18} />
            </button>
          )}

          {lifted ? (
            <LiftedBlock
              block={lifted.block}
              box={lifted.box}
              top={lifted.top}
              x={lifted.x}
              landing={lifted.landing}
              zones={zones[lifted.index] as BlockZones}
              content={line.content}
            />
          ) : null}
        </div>
      </div>

      {/* Over the scrolling blocks: "FTP" on a pill, 12 px from the graph's right edge. */}
      <svg
        viewBox={`0 0 ${GRAPH.width} ${GRAPH.height}`}
        aria-hidden="true"
        className={[styles.drawing, styles.overlay].join(" ")}
      >
        <rect
          className={styles.ftpPill}
          x={chipRight - chipWidth}
          y={yOfPower(1) - 4 / unit - labelSize * 1.1}
          width={chipWidth}
          height={labelSize * 1.1}
          rx={4 / unit}
        />
        <text
          className={styles.ftpChipLabel}
          x={chipRight - 4 / unit}
          y={yOfPower(1) - 4 / unit - labelSize * 0.25}
          textAnchor="end"
          style={{ fontSize: labelSize }}
        >
          FTP
        </text>
      </svg>

      {lift && lift.edge !== 0 ? (
        <ScrollingEdge edge={lift.edge} at={GRAPH.left * unit + (lift.edge === 1 ? windowPx : 0)} />
      ) : null}
      {lifted ? (
        <DragChip
          text={lifted.text}
          top={lifted.top * unit}
          middle={(GRAPH.left + lifted.x + lifted.box.width / 2) * unit - at}
          left={GRAPH.left * unit}
          right={GRAPH.left * unit + windowPx}
        />
      ) : null}
    </section>
  );
  return (
    <>
      {plot}
      {scrolls ? (
        <OverviewStrip
          blocks={blocks}
          line={line}
          at={at}
          maxScroll={maxScroll}
          zones={zones}
          lifted={lifted ? { x: lifted.x, width: lifted.box.width } : null}
          onScrollTo={(left) => {
            if (scroller.current) scroller.current.scrollLeft = left;
          }}
        />
      ) : null}
      {blocks.length > 0 ? (
        <div
          className={styles.totals}
          // The Blocks button's 44 px already hold 6 px of room above and below its box.
          data-listed={needsList && ftp !== null ? "" : undefined}
        >
          <span>
            <strong>Total {formatDuration(total)}</strong> · {blocks.length}{" "}
            {blocks.length === 1 ? "block" : "blocks"}
          </span>
          {needsList && ftp !== null ? (
            <SmallButton held={held} onClick={onList}>
              Blocks
            </SmallButton>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

interface OverviewStripProps {
  blocks: readonly Block[];
  line: Timeline;
  /** How far the graph is scrolled, in px, and how far it can be. */
  at: number;
  maxScroll: number;
  zones: readonly BlockZones[];
  /** The block that is dragged: where it is now, in units. */
  lifted: { x: number; width: number } | null;
  onScrollTo: (left: number) => void;
}

/**
 * The whole workout, small, under the graph, with a frame around the part on screen.
 * Dragging the frame scrolls the graph: it is a slider, so the arrow keys move it too.
 */
function OverviewStrip({
  blocks,
  line,
  at,
  maxScroll,
  zones,
  lifted,
  onScrollTo,
}: OverviewStripProps) {
  const windowPx = line.window * line.unit;
  const frame = Math.max(FRAME_MIN_PX, (windowPx * line.window) / line.content);
  // Where the frame is: the slider's thumb, as wide as the frame, so a drag that starts on
  // the frame moves it from where it is, and its two ends are the two ends of the strip.
  const left = maxScroll > 0 ? ((windowPx - frame) * at) / maxScroll : 0;
  const seconds = (px: number) => Math.round(px / line.unit / line.perSecond);
  const total = totalSeconds(blocks);
  const from = seconds(at);
  const to = Math.min(total, from + WINDOW_MINUTES * 60);
  return (
    <div
      className={styles.strip}
      data-overview
      style={
        {
          marginLeft: `${6 + GRAPH.left * line.unit}px`,
          width: `${windowPx}px`,
          "--frame": `${frame}px`,
        } as React.CSSProperties
      }
    >
      <StripDrawing blocks={blocks} line={line} zones={zones} />
      <input
        type="range"
        className={styles.stripRange}
        min={0}
        max={Math.round(maxScroll)}
        step={1}
        value={Math.round(at)}
        aria-label="Part of the workout on screen"
        aria-valuetext={`${formatDuration(from)} to ${formatDuration(to)} of ${formatDuration(total)}`}
        onChange={(event) => onScrollTo(Number(event.currentTarget.value))}
      />
      <div
        aria-hidden="true"
        className={styles.frame}
        style={{ left: `${left}px`, width: `${frame}px` }}
      />
      {lifted ? (
        <span
          aria-hidden="true"
          className={styles.stripLifted}
          style={{
            left: `calc(${(lifted.x / line.content) * 100}% - 2px)`,
            width: `calc(${(lifted.width / line.content) * 100}% + 4px)`,
          }}
        />
      ) : null}
    </div>
  );
}

/** The strip's small blocks: drawn again only when the blocks or the width change. */
const StripDrawing = memo(function StripDrawing({
  blocks,
  line,
  zones,
}: Pick<OverviewStripProps, "blocks" | "line" | "zones">) {
  // The strip's 20 px show the plot's 168 units: a block 2 px tall needs this many.
  const plot = GRAPH.base - GRAPH.top;
  const boxes = blockBoxes(blocks, line.perSecond, (STRIP_MIN_PX * plot) / STRIP_PLOT_PX);
  return (
    <svg
      viewBox={`0 ${GRAPH.top} ${line.content} ${plot}`}
      preserveAspectRatio="none"
      width="100%"
      height={STRIP_PLOT_PX}
      aria-hidden="true"
      className={styles.stripDrawing}
    >
      {boxes.map((box, index) => (
        <BlockShape
          key={index}
          block={blocks[index] as Block}
          box={box}
          zones={zones[index] as BlockZones}
          base={GRAPH.base}
        />
      ))}
    </svg>
  );
});
