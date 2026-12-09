import { useId } from "react";
import type { RampType } from "../domain/workout";
import type { ZoneId } from "../domain/zones";
import styles from "./RampIcon.module.css";

interface RampIconProps {
  type: RampType;
  /** The zones of the ramp's ends: Z1 to Z2 for a warm-up, Z2 to Z1 for a cool-down if not given. */
  zones?: { start: ZoneId; end: ZoneId };
  /** The side of the square, in px. */
  size?: number;
}

/**
 * A ramp as a small picture: up for a warm-up, down for a cool-down, its colour going from
 * one zone to the other, as the design's block types show it. It is decoration: the words
 * beside it say what it is.
 */
export function RampIcon({ type, zones, size = 28 }: RampIconProps) {
  const gradient = `rampIcon${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const up = type === "warm-up";
  const { start, end } = zones ?? (up ? { start: 1, end: 2 } : { start: 2, end: 1 });
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      className={styles.icon}
      data-ramp={type}
    >
      <defs>
        <linearGradient id={gradient} x1="0" x2="1">
          <stop className={styles.stop} data-zone={start} offset="0" />
          <stop className={styles.stop} data-zone={end} offset="1" />
        </linearGradient>
      </defs>
      <polygon
        points={up ? "2,26 2,18 26,6 26,26" : "2,26 2,6 26,18 26,26"}
        fill={`url(#${gradient})`}
      />
    </svg>
  );
}
