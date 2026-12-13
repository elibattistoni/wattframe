import { useLayoutEffect, useRef, useState } from "react";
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
import { zoneRanges } from "../../domain/zones";
import { PlusIcon } from "../../ui/icons";
import { BlockShape } from "./BlockShape";
import {
  axisMinutes,
  axisTicks,
  blockBoxes,
  GRAPH,
  slotBox,
  yOfPower,
  zoneBands,
  type Box,
} from "./graph";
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
  /**
   * True while the workout is being written and nothing may start from it. The buttons
   * keep their look and the focus: the moment is short, and happens at every change.
   */
  held?: boolean;
}

/** A place on the drawing as a share of its size, for a button laid over it. */
function over(box: Box): React.CSSProperties {
  return {
    left: `${(box.x / GRAPH.width) * 100}%`,
    top: `${(box.y / GRAPH.height) * 100}%`,
    width: `${(box.width / GRAPH.width) * 100}%`,
    height: `${(box.height / GRAPH.height) * 100}%`,
  };
}

/**
 * What a block is, in words: "Z2 Endurance, 135 W, 10:00", for a ramp "Warm-up, 92 to
 * 154 W, 10:00", for intervals "Intervals, 3 rounds of 12:00 at 189 W and 4:00 at 103 W,
 * 48:00". Without an FTP the power is a share of it: "45 to 75% FTP".
 */
export function describeBlock(block: Block, ftp: number | null): string {
  const shown = (power: number) =>
    ftp === null ? percentOfFtp(wattsOf(power, NO_FTP), NO_FTP) : wattsOf(power, ftp);
  const unit = ftp === null ? "% FTP" : " W";
  const duration = formatDuration(blockSeconds(block));
  if (isIntervals(block)) {
    const { work, recovery, repeats } = block;
    const rounds = repeats === 1 ? "1 round" : `${repeats} rounds`;
    return (
      `Intervals, ${rounds} of ${formatDuration(work.seconds)} at ${shown(work.power)}${unit}` +
      ` and ${formatDuration(recovery.seconds)} at ${shown(recovery.power)}${unit}, ${duration}`
    );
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
 * The drawing is a picture; the blocks and the slot are buttons laid over it.
 */
export function WorkoutGraph({ blocks, ftp, onAdd, onList, onBlock, held }: WorkoutGraphProps) {
  const total = totalSeconds(blocks);
  const axis = axisMinutes(total);
  const ticks = axisTicks(axis);
  const boxes = blockBoxes(blocks, axis);
  const slot = slotBox(blocks, axis);
  const graph = useRef<HTMLElement>(null);
  const [width, setWidth] = useState<number>(GRAPH.width);
  useLayoutEffect(() => {
    const element = graph.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const needsList = boxes.some((box) => (box.width * width) / GRAPH.width < 44);
  const ranges = ftp === null ? null : zoneRanges(ftp);
  const zonesOf = (block: Block) => {
    const { start, end } = zonesOfEnds(block, ftp ?? NO_FTP);
    return { start: start.id, end: end.id };
  };
  const label =
    blocks.length === 0
      ? "Empty workout graph"
      : `Workout graph: ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}, ${formatDuration(total)} in total`;

  const bands = zoneBands();

  const plot = (
    <section ref={graph} aria-label="Workout graph" className={styles.graph}>
      <svg
        viewBox={`0 0 ${GRAPH.width} ${GRAPH.height}`}
        width="100%"
        role="img"
        aria-label={label}
        className={styles.drawing}
      >
        {bands.map((band) => (
          <rect
            key={band.zone}
            className={styles.band}
            data-zone={band.zone}
            x={GRAPH.left}
            y={band.y}
            width={GRAPH.right - GRAPH.left}
            height={band.height}
          />
        ))}
        <line
          className={styles.base}
          x1={GRAPH.left}
          x2={GRAPH.right}
          y1={GRAPH.base}
          y2={GRAPH.base}
        />
        <line
          className={styles.ftpLine}
          x1={GRAPH.left}
          x2={GRAPH.right}
          y1={yOfPower(1)}
          y2={yOfPower(1)}
        />
        <text
          className={styles.ftpLabel}
          x={GRAPH.right - 2}
          y={yOfPower(1) - 3.4}
          textAnchor="end"
        >
          FTP
        </text>
        {ranges ? (
          <g className={styles.axisLabel} textAnchor="end">
            {ranges.map(({ zone, to }) =>
              to === null || zone.upTo === null ? null : (
                <text key={zone.id} x={GRAPH.left - 4} y={yOfPower(zone.upTo / 100) + 3}>
                  {to}
                </text>
              ),
            )}
            <text x={GRAPH.left - 4} y={GRAPH.base + 3}>
              0 W
            </text>
          </g>
        ) : null}
        <line
          className={styles.beyond}
          x1={GRAPH.right}
          x2={GRAPH.right + 30}
          y1={GRAPH.base}
          y2={GRAPH.base}
        />
        <g className={styles.tick}>
          {ticks.map(({ x }) => (
            <line key={x} x1={x} x2={x} y1={GRAPH.base} y2={GRAPH.base + 4} />
          ))}
        </g>
        <g className={styles.axisLabel} textAnchor="middle">
          {ticks.map(({ x, minutes }, index) => (
            <text key={x} x={x} y={GRAPH.base + 15} textAnchor={index === 0 ? "start" : undefined}>
              {index < ticks.length - 1 ? minutes : axis === 60 ? "60+ min" : `${minutes} min`}
            </text>
          ))}
        </g>
        {boxes.map((box, index) => (
          <BlockShape
            // Blocks have no identity of their own: the place in the list tells them apart.
            key={index}
            block={blocks[index] as Block}
            box={box}
            zones={zonesOf(blocks[index] as Block)}
            base={GRAPH.base}
            grouped
          />
        ))}
      </svg>

      {boxes.map((box, index) => (
        <button
          key={index}
          type="button"
          className={styles.blockButton}
          data-focus={`block-${index}`}
          // As tall as the plot, so a low block is as easy to tap as a high one.
          style={over({ ...box, y: GRAPH.top, height: GRAPH.base - GRAPH.top })}
          aria-label={`Block ${index + 1} of ${blocks.length}: ${describeBlock(blocks[index] as Block, ftp)}`}
          aria-disabled={held || undefined}
          onClick={() => onBlock(index)}
        />
      ))}

      {blocks.length === 0 ? (
        <button
          type="button"
          className={styles.firstSlot}
          data-focus="slot"
          style={over(slot)}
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
          style={over(slot)}
          aria-label="Add block after the last one"
          aria-disabled={held || undefined}
          onClick={onAdd}
        >
          <PlusIcon size={18} />
        </button>
      )}
    </section>
  );
  return (
    <>
      {plot}
      {blocks.length > 0 ? (
        <div className={styles.totals}>
          <span>
            <strong>Total {formatDuration(total)}</strong> · {blocks.length}{" "}
            {blocks.length === 1 ? "block" : "blocks"}
          </span>
          {needsList && ftp !== null ? (
            <SmallButton held={held} onClick={onList}>
              Blocks
            </SmallButton>
          ) : (
            <span>Tap a block for options</span>
          )}
        </div>
      ) : null}
    </>
  );
}
