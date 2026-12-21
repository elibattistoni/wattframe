import { formatDuration, roundSeconds, zoneOfWatts } from "../../domain/workout";
import { listed } from "../../domain/words";
import styles from "./IntervalsPreview.module.css";

/** The units of the preview, a pixel each on a 360 px wide phone: 36 px of bars on a line. */
const PREVIEW = { width: 302, height: 37, base: 36, minHeight: 3 } as const;
/** The share of the FTP that reaches the top, as in the Builder's graph. */
const TOP = 1.32;
/** Room after a step and after a round, when the bars are wide enough to give it. */
const STEP_GAP = 1;
const ROUND_GAP = 2;

interface IntervalsPreviewProps {
  /** The steps of one round, in the order they are ridden. */
  steps: readonly { watts: number; seconds: number }[];
  repeats: number;
  ftp: number;
}

/**
 * The rounds as the sheet's values make them: a bar for every step of every round, as wide
 * as its time and as tall as its power, in its zone's colour. The scale of the powers is
 * fixed, so a bar never changes because another step did.
 */
export function IntervalsPreview({ steps, repeats, ftp }: IntervalsPreviewProps) {
  const heightOf = (watts: number) =>
    Math.max(PREVIEW.minHeight, Math.min(1, watts / ftp / TOP) * PREVIEW.base);
  const round = roundSeconds(steps);
  const scale = PREVIEW.width / (round * repeats);
  // With many short bars the gaps would eat the drawing: they go when a bar is under 4 units.
  const shortest = Math.min(...steps.map((step) => step.seconds));
  const gaps = shortest * scale >= 2 * ROUND_GAP;
  const gapAfter = (place: number) => {
    if (!gaps) return 0;
    return place === steps.length - 1 ? ROUND_GAP : STEP_GAP;
  };
  const words = steps.map(({ watts, seconds }) => `${formatDuration(seconds)} at ${watts} watts`);

  return (
    <div className={styles.preview}>
      <svg
        viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`}
        width="100%"
        height={PREVIEW.height}
        // As wide as the sheet and always as tall: the bars only stretch sideways.
        preserveAspectRatio="none"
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
            const height = heightOf(step.watts);
            return (
              <rect
                key={`${index}-${place}`}
                className={styles.bar}
                data-zone={zoneOfWatts(step.watts, ftp).id}
                x={x}
                y={PREVIEW.base - height}
                width={step.seconds * scale - gapAfter(place)}
                height={height}
                rx={Math.min(2, (step.seconds * scale) / 4)}
              />
            );
          }),
        )}
      </svg>
    </div>
  );
}
