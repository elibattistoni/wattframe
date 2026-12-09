import type { ZoneId } from "../domain/zones";
import styles from "./IntervalsIcon.module.css";

interface IntervalsIconProps {
  /** The zones of the work and the recovery: Z5 and Z1 if not given, as on the board. */
  zones?: { work: ZoneId; recovery: ZoneId };
  /** The side of the square, in px. */
  size?: number;
}

/**
 * Intervals as a small picture: three tall work bars with two low recovery bars between
 * them, each in its zone's colour, as the design's block types show it. It is decoration:
 * the words beside it say what it is.
 */
export function IntervalsIcon({ zones = { work: 5, recovery: 1 }, size = 28 }: IntervalsIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      className={styles.icon}
      data-intervals=""
    >
      <g className={styles.part} data-zone={zones.work}>
        <rect x="2" y="6" width="5" height="20" rx="1" />
        <rect x="12" y="6" width="5" height="20" rx="1" />
        <rect x="22" y="6" width="4" height="20" rx="1" />
      </g>
      <g className={styles.part} data-zone={zones.recovery}>
        <rect x="7.5" y="17" width="4" height="9" rx="1" />
        <rect x="17.5" y="17" width="4" height="9" rx="1" />
      </g>
    </svg>
  );
}
