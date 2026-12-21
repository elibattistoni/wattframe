import { memo, useId } from "react";
import { isIntervals, isRamp, type Block, type RampType } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import { GRAPH, type BlockBox } from "./graph";
import styles from "./WorkoutGraph.module.css";

interface BlockShapeProps {
  block: Block;
  box: BlockBox;
  /** The zones of the block's two ends: its colours. */
  zones: { start: ZoneId; end: ZoneId };
  /** The y of 0 W. */
  base: number;
  /**
   * The Builder groups the rounds of an intervals block: a faint box behind them, with
   * "Intervals · N rounds" at the top of the part of it that is on screen (`visible`, in
   * units, `unit` px each). The planned workout's profile draws the bars alone.
   */
  grouped?: { visible: readonly [number, number]; unit: number };
}

/** The box behind grouped rounds reaches past them by this much at each side. */
const GROUP_MARGIN = 2;
/**
 * The px the visible part of an intervals block needs for "Intervals · 4 rounds" and for
 * "4×", as on the design. Change them with the label's size (WorkoutGraph.module.css,
 * .intervalsLabel).
 */
const LABEL_WIDE = 124;
const LABEL_SHORT = 30;

/** "Intervals · 3 rounds" where it fits, "3×" in a narrow part, nothing in a thinner one. */
function groupLabel(repeats: number, width: number): string | null {
  if (width >= LABEL_WIDE) return `Intervals · ${repeats === 1 ? "1 round" : `${repeats} rounds`}`;
  return width >= LABEL_SHORT ? `${repeats}×` : null;
}

/**
 * A block as the graphs draw it. A steady block is a bar in its zone's colour. A ramp is a
 * slope from its start power to its end power, its colour going from the zone it starts in
 * to the zone it ends in, as on the design board. Intervals are a bar for every work and
 * every recovery, each in its zone's colour.
 */
export const BlockShape = memo(function BlockShape({
  block,
  box,
  zones,
  base,
  grouped,
}: BlockShapeProps) {
  if (isIntervals(block)) {
    const outer = { x: box.x - GROUP_MARGIN, width: box.width + 2 * GROUP_MARGIN };
    const from = Math.max(outer.x, grouped?.visible[0] ?? 0);
    const to = Math.min(outer.x + outer.width, grouped?.visible[1] ?? 0);
    const shown = Math.max(0, to - from);
    const label = grouped ? groupLabel(block.repeats, shown * grouped.unit) : null;
    return (
      <g data-intervals={block.repeats}>
        {grouped ? (
          <rect
            className={styles.intervalsBox}
            x={outer.x}
            y={GRAPH.top + 6}
            width={outer.width}
            height={base - GRAPH.top - 6}
            rx={4}
          />
        ) : null}
        {(box.parts ?? []).map((part, index) => (
          <rect
            key={index}
            className={styles.block}
            data-zone={part.part === "work" ? zones.start : zones.end}
            x={part.x}
            y={part.y}
            width={part.width}
            height={part.height}
            rx={Math.min(2, part.width / 2)}
          />
        ))}
        {label === null ? null : (
          <text
            className={styles.intervalsLabel}
            x={from + shown / 2}
            y={GRAPH.top + 19}
            textAnchor="middle"
          >
            {label}
          </text>
        )}
      </g>
    );
  }
  if (!isRamp(block)) {
    return (
      <rect
        className={styles.block}
        data-zone={zones.start}
        x={box.x}
        y={box.y}
        width={box.width}
        height={box.height}
        rx={Math.min(2, box.width / 2)}
      />
    );
  }
  return <RampShape type={block.type} box={box} zones={zones} base={base} />;
});

/** The same slope and zone colours at graph and thumbnail sizes. */
export function RampShape({
  type,
  box,
  zones,
  base,
}: {
  type: RampType;
  box: Pick<BlockBox, "x" | "width" | "yStart" | "yEnd">;
  zones: BlockShapeProps["zones"];
  base: number;
}) {
  // An id that is safe in `url(#…)`: React's ids hold characters a URL reference does not.
  const gradient = `ramp${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const right = box.x + box.width;
  return (
    <g data-ramp={type}>
      <defs>
        <linearGradient id={gradient} x1="0" x2="1">
          <stop className={styles.stop} data-zone={zones.start} offset="0" />
          <stop className={styles.stop} data-zone={zones.end} offset="1" />
        </linearGradient>
      </defs>
      <polygon
        points={`${box.x},${base} ${box.x},${box.yStart} ${right},${box.yEnd} ${right},${base}`}
        fill={`url(#${gradient})`}
      />
    </g>
  );
}
