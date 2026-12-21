import { formatDuration, roundSeconds, zoneOfWatts } from "../../domain/workout";
import { listed } from "../../domain/words";
import styles from "./IntervalsPreview.module.css";

/** The units of the preview: as wide and tall as the ramp's, 0 W at y 62. */
const PREVIEW = { width: 326, height: 64, base: 62, top: 8, minHeight: 2 } as const;
/** Room between two bars, when the bars are wide enough to give it. */
const GAP = 2;

interface IntervalsPreviewProps {
  /** The steps of one round, in the order they are ridden. */
  steps: readonly { watts: number; seconds: number }[];
  repeats: number;
  ftp: number;
}

/**
 * The rounds as the sheet's values make them: a bar for every step of every round, as wide
 * as its time and as tall as its power, in its zone's colour. The highest power reaches the
 * top.
 */
export function IntervalsPreview({ steps, repeats, ftp }: IntervalsPreviewProps) {
  const highest = Math.max(...steps.map((step) => step.watts), 1);
  const yOf = (watts: number) =>
    Math.min(
      PREVIEW.base - PREVIEW.minHeight,
      PREVIEW.base - (watts / highest) * (PREVIEW.base - PREVIEW.top),
    );
  const round = roundSeconds(steps);
  const scale = PREVIEW.width / (round * repeats);
  // With many short bars the gaps would eat the drawing: they go when a bar is under 4 units.
  const shortest = Math.min(...steps.map((step) => step.seconds));
  const gap = shortest * scale >= 2 * GAP ? GAP : 0;
  const words = steps.map(({ watts, seconds }) => `${formatDuration(seconds)} at ${watts} watts`);

  return (
    <div className={styles.preview}>
      <svg
        viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`}
        width="100%"
        role="img"
        aria-label={`Preview: ${repeats === 1 ? "1 round" : `${repeats} rounds`} of ${listed(words)}`}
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
          steps.map((step, place) => {
            const x = (index * round + roundSeconds(steps.slice(0, place))) * scale;
            const y = yOf(step.watts);
            return (
              <rect
                key={`${index}-${place}`}
                className={styles.bar}
                data-zone={zoneOfWatts(step.watts, ftp).id}
                x={x}
                y={y}
                width={step.seconds * scale - gap}
                height={PREVIEW.base - y}
                rx={Math.min(2, (step.seconds * scale) / 4)}
              />
            );
          }),
        )}
      </svg>
    </div>
  );
}
