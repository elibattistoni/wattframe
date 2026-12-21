import { useLayoutEffect, useRef } from "react";
import type { Block } from "../../domain/workout";
import { ChevronLeftIcon, ChevronRightIcon } from "../../ui/icons";
import { BlockShape } from "./BlockShape";
import { GRAPH, over, type BlockBox, type BlockZones } from "./graph";
import styles from "./LiftedBlock.module.css";

interface LiftedBlockProps {
  block: Block;
  /** The block as it is drawn when it is not lifted. */
  box: BlockBox;
  /** The top of all it draws: for intervals, of the faint box behind the rounds. */
  top: number;
  zones: BlockZones;
  /** Where it is now and where it would land: x, in the drawing's units. */
  x: number;
  landing: number;
  /** The scrolling drawing's width, in units. */
  content: number;
}

/** In the scrolling drawing: the block raised under the finger, and a dashed place for it. */
export function LiftedBlock({ block, box, top, zones, x, landing, content }: LiftedBlockProps) {
  const height = GRAPH.base - top;
  return (
    <>
      <span
        data-landing
        className={styles.landing}
        style={over({ x: landing, y: top, width: box.width, height }, content)}
      />
      <span
        data-lifted
        className={styles.lifted}
        style={over({ x, y: top, width: box.width, height }, content)}
      >
        <svg
          viewBox={`${box.x} ${top} ${box.width} ${height}`}
          preserveAspectRatio="none"
          width="100%"
          height="100%"
          aria-hidden="true"
          className={styles.shape}
        >
          {/* Nothing of its label is on screen: it is hidden while the block is lifted. */}
          <BlockShape
            block={block}
            box={box}
            zones={zones}
            base={GRAPH.base}
            grouped={{ visible: [0, 0], unit: 1 }}
          />
        </svg>
        <span className={styles.ring} />
      </span>
    </>
  );
}

/** The chip's bottom is 14 px above the block: 4 it is raised, 4 to its ring, 6 between them. */
const CHIP_HEIGHT = 26;
const CHIP_GAP = 14;
/** The chip goes no higher than the 16 px that are free above the graph. */
const CHIP_TOP = -16;

interface DragChipProps {
  text: string;
  /** The top of the block and its middle on the graph, and the graph's window, in px. */
  top: number;
  middle: number;
  left: number;
  right: number;
}

/** What the drag would do, just above the lifted block and always inside the window. */
export function DragChip({ text, top, middle, left, right }: DragChipProps) {
  const chip = useRef<HTMLSpanElement>(null);
  // As wide as its text, so it can only be placed once it is on the page.
  useLayoutEffect(() => {
    const element = chip.current;
    if (!element) return;
    const width = element.offsetWidth;
    element.style.left = `${Math.max(left, Math.min(right - width, middle - width / 2))}px`;
  });
  return (
    <span
      ref={chip}
      aria-hidden="true"
      data-drag-chip
      className={styles.chip}
      style={{ top: `${Math.max(CHIP_TOP, top - CHIP_GAP - CHIP_HEIGHT)}px` }}
    >
      {text}
    </span>
  );
}

/** A light on the edge the graph is scrolling towards. */
export function ScrollingEdge({ edge, at }: { edge: -1 | 1; at: number }) {
  const start = edge === -1;
  return (
    <span
      aria-hidden="true"
      data-scrolling-edge={start ? "start" : "end"}
      className={[styles.edge, start ? styles.edgeStart : styles.edgeEnd].join(" ")}
      style={{
        left: `${at}px`,
        top: `${(GRAPH.top / GRAPH.height) * 100}%`,
        height: `${((GRAPH.base - GRAPH.top) / GRAPH.height) * 100}%`,
      }}
    >
      {start ? <ChevronLeftIcon size={16} /> : <ChevronRightIcon size={16} />}
    </span>
  );
}
