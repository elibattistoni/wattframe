import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { formatDuration } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import { rowDetail, type PlanRow } from "./planProgress";
import { prefersReducedMotion, RETURN_MS, useReturnAfterScroll } from "./useReturnAfterScroll";
import styles from "./NextBlocks.module.css";

/** The gap between two blocks, in px: a block change moves each one its width and this. */
const GAP = 8;
/** The move at a block change. */
const MOVE_EASING = "cubic-bezier(.2,.8,.2,1)";

const colour = (zone: ZoneId) => `var(--zone-${zone})`;

/** What the edges of the row show: which sides are cut off, and the scroll line's bar. */
interface Edges {
  /** The blocks are wider than the row: the scroll line shows. */
  scrolls: boolean;
  /** Blocks lie beyond the left edge. */
  left: boolean;
  /** Blocks lie beyond the right edge. */
  right: boolean;
  /** The bar's width and its place, as shares of the row's width. */
  bar: { width: number; at: number };
}

const NO_EDGES: Edges = { scrolls: false, left: false, right: false, bar: { width: 1, at: 0 } };

function edgesOf(row: HTMLElement): Edges {
  const room = row.scrollWidth - row.clientWidth;
  if (room <= 1 || row.scrollWidth <= 0) return NO_EDGES;
  const scrolled = Math.min(room, Math.max(0, row.scrollLeft));
  const width = row.clientWidth / row.scrollWidth;
  // Rounded, so a scroll that moves the bar less than a pixel's share keeps the same state.
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    scrolls: true,
    left: scrolled > 1,
    right: scrolled < room - 1,
    bar: { width: round(width), at: round((scrolled / room) * (1 - width)) },
  };
}

const sameEdges = (a: Edges, b: Edges) =>
  a.scrolls === b.scrolls &&
  a.left === b.left &&
  a.right === b.right &&
  a.bar.width === b.bar.width &&
  a.bar.at === b.bar.at;

interface NextBlocksProps {
  /** The blocks after the current one, in order, rests included. */
  rows: readonly PlanRow[];
  /** The step being ridden: when it moves on, the row comes back and slides one place. */
  stepIndex: number;
  /** Kept true while the focus is in the row, so the view can move it when the row goes. */
  focused?: { current: boolean };
}

/**
 * "Next" of the planned Ride view (direction B of "Ride v2", WF-65): every block after the
 * current one in a row that scrolls sideways. The rider can swipe ahead; 5 s after the last
 * scroll the row goes back to its start (`useReturnAfterScroll`, the free ride's rule). At a
 * block change it is back at once, and each block slides one place to the left. Without
 * words, a cut-off block at the edge and the scroll line under the row say that it scrolls.
 */
export function NextBlocks({ rows, stepIndex, focused }: NextBlocksProps) {
  const title = useId();
  const section = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const { returnNow } = useReturnAfterScroll(scroller);
  const [edges, setEdges] = useState<Edges>(NO_EDGES);

  const measure = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const next = edgesOf(element);
    setEdges((before) => (sameEdges(before, next) ? before : next));
  }, []);

  // The edges follow the scroll, the blocks and the row's width.
  useLayoutEffect(measure, [measure, rows]);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.addEventListener("scroll", measure, { passive: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      resize?.disconnect();
    };
  }, [measure]);

  // A block change: back at once, and the blocks slide one place to the left (the first one
  // went into the NOW band). Before paint, so the row never shows the jump.
  // While the blocks slide they reach past the row's end, and the row measures wider: the
  // edges are measured again when the slide is over. A new change stops the last slide.
  const shownStep = useRef(stepIndex);
  const slide = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (shownStep.current === stepIndex) return;
    const oneOn = stepIndex === shownStep.current + 1;
    shownStep.current = stepIndex;
    slide.current?.cancel();
    slide.current = null;
    returnNow();
    // Without the slide the blocks are back in place: the edges as they are now.
    measure();
    const list = track.current;
    const first = list?.firstElementChild;
    if (!oneOn || !list || !(first instanceof HTMLElement) || prefersReducedMotion()) return;
    if (typeof list.animate !== "function") return;
    const animation = list.animate(
      [{ transform: `translateX(${first.offsetWidth + GAP}px)` }, { transform: "none" }],
      { duration: RETURN_MS, easing: MOVE_EASING },
    );
    slide.current = animation ?? null;
    animation?.addEventListener?.("finish", measure);
  }, [stepIndex, returnNow, measure]);
  useEffect(() => () => slide.current?.cancel(), []);

  // Where the focus is, for the view: it is lost without a word when the row is removed.
  useEffect(() => {
    const element = section.current;
    if (!element || !focused) return;
    const inside = () => (focused.current = true);
    const outside = (event: FocusEvent) => {
      if (!element.contains(event.relatedTarget as Node | null)) focused.current = false;
    };
    element.addEventListener("focusin", inside);
    element.addEventListener("focusout", outside);
    return () => {
      element.removeEventListener("focusin", inside);
      element.removeEventListener("focusout", outside);
    };
  }, [focused]);

  return (
    <section ref={section} className={styles.next} aria-labelledby={title}>
      <h3 id={title} className={styles.label}>
        Next
      </h3>
      {/*
       * Scrolls: it takes the keyboard's focus, so the arrow keys can scroll it too. Its
       * focus ring is drawn by the frame around it: the faded edges' mask would cut it.
       */}
      <div className={styles.frame}>
        <div
          ref={scroller}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region is reached with Tab
          tabIndex={0}
          className={styles.scroller}
          data-left={edges.left || undefined}
          data-right={edges.right || undefined}
        >
          <ol ref={track} aria-label="Next blocks" className={styles.track}>
            {rows.map((row) => (
              <li key={row.index} className={styles.block}>
                <span
                  aria-hidden="true"
                  className={styles.mark}
                  style={{
                    background: `linear-gradient(180deg, ${colour(row.zones.start)}, ${colour(row.zones.end)})`,
                  }}
                />
                <span className={styles.text}>
                  <span className={styles.length}>{formatDuration(row.seconds)}</span>
                  <span className={styles.detail}>{rowDetail(row)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <span
        aria-hidden="true"
        className={styles.line}
        data-shown={edges.scrolls || undefined}
        data-testid="next-scroll-line"
      >
        <span
          className={styles.bar}
          style={{ width: `${edges.bar.width * 100}%`, left: `${edges.bar.at * 100}%` }}
        />
      </span>
    </section>
  );
}
