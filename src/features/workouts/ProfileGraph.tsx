import { formatDuration, totalSeconds, zonesOfEnds, type Block } from "../../domain/workout";
import { zoneRanges } from "../../domain/zones";
import { BlockShape } from "../builder/BlockShape";
import { yOfPower, zoneBands } from "../builder/graph";
import styles from "../builder/WorkoutGraph.module.css";
import { PROFILE, profileBoxes, profileTicks } from "./profileGeometry";

/**
 * Half of "120 min" at the axis' 11.5 px, and a little more: a last label centred past this
 * x would be cut. Change it with the label's size (WorkoutGraph.module.css, .axisLabel).
 */
const LAST_LABEL_FITS = PROFILE.width - 22;

interface ProfileGraphProps {
  blocks: readonly Block[];
  ftp: number;
}

/**
 * A planned workout as a picture: the Builder's graph without its buttons, across the
 * full width, its time axis as long as the workout. The blocks are listed below it in words.
 */
export function ProfileGraph({ blocks, ftp }: ProfileGraphProps) {
  const total = totalSeconds(blocks);
  const ticks = profileTicks(total);
  const boxes = profileBoxes(blocks);
  const ranges = zoneRanges(ftp);
  const label = `Workout profile: ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}, ${formatDuration(total)} in total`;

  return (
    <svg
      viewBox={`0 0 ${PROFILE.width} ${PROFILE.height}`}
      width="100%"
      role="img"
      aria-label={label}
      className={styles.drawing}
    >
      {zoneBands().map((band) => (
        <rect
          key={band.zone}
          className={styles.band}
          data-zone={band.zone}
          x={PROFILE.left}
          y={band.y}
          width={PROFILE.right - PROFILE.left}
          height={band.height}
        />
      ))}
      <line
        className={styles.base}
        x1={PROFILE.left}
        x2={PROFILE.right}
        y1={PROFILE.base}
        y2={PROFILE.base}
      />
      <line
        className={styles.ftpLine}
        x1={PROFILE.left}
        x2={PROFILE.right}
        y1={yOfPower(1)}
        y2={yOfPower(1)}
      />
      <text
        className={styles.ftpLabel}
        x={PROFILE.right - 2}
        y={yOfPower(1) - 3.4}
        textAnchor="end"
      >
        FTP
      </text>
      <g className={styles.axisLabel} textAnchor="end">
        {ranges.map(({ zone, to }) =>
          to === null || zone.upTo === null ? null : (
            <text key={zone.id} x={PROFILE.left - 4} y={yOfPower(zone.upTo / 100) + 3}>
              {to}
            </text>
          ),
        )}
        <text x={PROFILE.left - 4} y={PROFILE.base + 3}>
          0 W
        </text>
      </g>
      {boxes.map((box, index) => {
        const block = blocks[index] as Block;
        const { start, end } = zonesOfEnds(block, ftp);
        return (
          <BlockShape
            // Blocks have no identity of their own: the place in the list tells them apart.
            key={index}
            block={block}
            box={box}
            zones={{ start: start.id, end: end.id }}
            base={PROFILE.base}
          />
        );
      })}
      <g className={styles.tick}>
        {ticks.map(({ x }) => (
          <line key={x} x1={x} x2={x} y1={PROFILE.base} y2={PROFILE.base + 4} />
        ))}
      </g>
      <g className={styles.axisLabel} textAnchor="middle">
        {ticks.map(({ x, minutes }, index) => {
          const last = index === ticks.length - 1 && index > 0;
          // "60 min" centred on a mark near the plot's end would run off the drawing: it ends
          // at the drawing's edge instead, past its mark, which leaves room for the one before.
          const atEdge = last && x > LAST_LABEL_FITS;
          const anchor = index === 0 ? "start" : atEdge ? "end" : undefined;
          return (
            <text
              key={x}
              x={atEdge ? PROFILE.width - 2 : x}
              y={PROFILE.base + 15}
              textAnchor={anchor}
            >
              {last ? `${minutes} min` : minutes}
            </text>
          );
        })}
      </g>
    </svg>
  );
}
