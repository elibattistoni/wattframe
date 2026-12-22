import { Fragment } from "react";
import styles from "./MetaParts.module.css";

/**
 * The parts of a workout's line, "Endurance · 12 min · FTP 205 W". The line breaks only
 * after a "·": a part is never split, so a number stays with its unit.
 */
export function MetaParts({ parts }: { parts: string[] }) {
  return (
    <span>
      {parts.map((part, place) => (
        <Fragment key={place}>
          {place > 0 ? " " : null}
          <span className={styles.part}>{place < parts.length - 1 ? `${part} ·` : part}</span>
        </Fragment>
      ))}
    </span>
  );
}
