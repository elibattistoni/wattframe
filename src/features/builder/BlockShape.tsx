import { useId } from "react";
import { isRamp, type Block } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { BlockBox } from "./graph";
import styles from "./WorkoutGraph.module.css";

interface BlockShapeProps {
  block: Block;
  box: BlockBox;
  /** The zones of the block's two ends: its colours. */
  zones: { start: ZoneId; end: ZoneId };
  /** The y of 0 W. */
  base: number;
}

/**
 * A block as the graphs draw it. A steady block is a bar in its zone's colour. A ramp is a
 * slope from its start power to its end power, its colour going from the zone it starts in
 * to the zone it ends in, as on the design board.
 */
export function BlockShape({ block, box, zones, base }: BlockShapeProps) {
  // An id that is safe in `url(#…)`: React's ids hold characters a URL reference does not.
  const gradient = `ramp${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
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
  const right = box.x + box.width;
  return (
    <g data-ramp={block.type}>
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
