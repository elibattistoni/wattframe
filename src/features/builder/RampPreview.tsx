import { useId } from "react";
import { formatDuration, zoneOfWatts } from "../../domain/workout";
import styles from "./RampPreview.module.css";

/** The units of the design board's preview: 326 wide, 64 tall, 0 W at y 62. */
const PREVIEW = { width: 326, height: 64, base: 62, top: 8, minHeight: 2 } as const;
/** A label stands above its edge when there is room for its 11 px text, else inside the fill. */
const LABEL_ROOM = 12;

interface RampPreviewProps {
  fromWatts: number;
  toWatts: number;
  seconds: number;
  ftp: number;
}

/**
 * The ramp as the sheet's values make it: a slope from the start power to the end power,
 * the higher end at the top, coloured from the zone it starts in to the zone it ends in.
 */
export function RampPreview({ fromWatts, toWatts, seconds, ftp }: RampPreviewProps) {
  const gradient = `rampPreview${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const highest = Math.max(fromWatts, toWatts, 1);
  const yOf = (watts: number) =>
    Math.min(
      PREVIEW.base - PREVIEW.minHeight,
      PREVIEW.base - (watts / highest) * (PREVIEW.base - PREVIEW.top),
    );
  const yFrom = yOf(fromWatts);
  const yTo = yOf(toWatts);
  /** Above the edge in light text, or inside the fill in dark text when the edge is high. */
  const label = (y: number) =>
    y - 6 >= LABEL_ROOM ? { y: y - 6, inside: false } : { y: y + 16, inside: true };
  const fromLabel = label(yFrom);
  const toLabel = label(yTo);

  return (
    <div className={styles.preview}>
      <svg
        viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`}
        width="100%"
        role="img"
        aria-label={`Preview: ramp from ${fromWatts} to ${toWatts} watts over ${formatDuration(seconds)}`}
        className={styles.drawing}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="1">
            <stop className={styles.stop} data-zone={zoneOfWatts(fromWatts, ftp).id} offset="0" />
            <stop className={styles.stop} data-zone={zoneOfWatts(toWatts, ftp).id} offset="1" />
          </linearGradient>
        </defs>
        <line
          className={styles.base}
          x1={0}
          x2={PREVIEW.width}
          y1={PREVIEW.base}
          y2={PREVIEW.base}
        />
        <polygon
          points={`0,${PREVIEW.base} 0,${yFrom} ${PREVIEW.width},${yTo} ${PREVIEW.width},${PREVIEW.base}`}
          fill={`url(#${gradient})`}
        />
        <text
          className={styles.label}
          data-inside={fromLabel.inside || undefined}
          x={6}
          y={fromLabel.y}
        >
          {fromWatts} W
        </text>
        <text
          className={styles.label}
          data-inside={toLabel.inside || undefined}
          x={PREVIEW.width - 6}
          y={toLabel.y}
          textAnchor="end"
        >
          {toWatts} W
        </text>
      </svg>
    </div>
  );
}
