import { formatDuration, zoneOfWatts } from "../../domain/workout";
import styles from "./IntervalsPreview.module.css";

/** The units of the preview: as wide and tall as the ramp's, 0 W at y 62. */
const PREVIEW = { width: 326, height: 64, base: 62, top: 8, minHeight: 2 } as const;
/** Room between two bars, when the bars are wide enough to give it. */
const GAP = 2;

interface IntervalsPreviewProps {
  workWatts: number;
  workSeconds: number;
  recoveryWatts: number;
  recoverySeconds: number;
  repeats: number;
  ftp: number;
}

/**
 * The rounds as the sheet's values make them: a bar for every work and every recovery,
 * as wide as its time and as tall as its power, in its zone's colour. The higher of the
 * two powers reaches the top.
 */
export function IntervalsPreview({
  workWatts,
  workSeconds,
  recoveryWatts,
  recoverySeconds,
  repeats,
  ftp,
}: IntervalsPreviewProps) {
  const highest = Math.max(workWatts, recoveryWatts, 1);
  const yOf = (watts: number) =>
    Math.min(
      PREVIEW.base - PREVIEW.minHeight,
      PREVIEW.base - (watts / highest) * (PREVIEW.base - PREVIEW.top),
    );
  const round = workSeconds + recoverySeconds;
  const scale = PREVIEW.width / (round * repeats);
  // With many short bars the gaps would eat the drawing: they go when a bar is under 4 units.
  const gap = Math.min(workSeconds, recoverySeconds) * scale >= 2 * GAP ? GAP : 0;
  const parts = [
    { key: "work", watts: workWatts, seconds: workSeconds, offset: 0 },
    { key: "recovery", watts: recoveryWatts, seconds: recoverySeconds, offset: workSeconds },
  ];
  const work = formatDuration(workSeconds);
  const recovery = formatDuration(recoverySeconds);

  return (
    <div className={styles.preview}>
      <svg
        viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`}
        width="100%"
        role="img"
        aria-label={`Preview: ${repeats === 1 ? "1 round" : `${repeats} rounds`} of ${work} at ${workWatts} watts and ${recovery} at ${recoveryWatts} watts`}
        className={styles.drawing}
      >
        <line
          className={styles.base}
          x1={0}
          x2={PREVIEW.width}
          y1={PREVIEW.base}
          y2={PREVIEW.base}
        />
        {Array.from({ length: repeats }, (_, index) =>
          parts.map((part) => {
            const x = (index * round + part.offset) * scale;
            const y = yOf(part.watts);
            return (
              <rect
                key={`${index}-${part.key}`}
                className={styles.bar}
                data-zone={zoneOfWatts(part.watts, ftp).id}
                x={x}
                y={y}
                width={Math.max(part.seconds * scale - gap, 0.5)}
                height={PREVIEW.base - y}
                rx={Math.min(2, (part.seconds * scale) / 4)}
              />
            );
          }),
        )}
      </svg>
    </div>
  );
}
