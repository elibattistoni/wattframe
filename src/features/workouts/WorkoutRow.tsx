import type { Category } from "../../domain/category";
import { ZONES, type ZoneId } from "../../domain/zones";
import styles from "./WorkoutRow.module.css";

/** A stretch of a workout or a ride as the thumbnail draws it. */
export interface ThumbPart {
  zone: ZoneId;
  seconds: number;
}

interface WorkoutRowProps {
  name: string;
  category: Category;
  /** "58 min". */
  duration: string;
  /** The shape of the workout: one part per block, or per stretch of a ride. */
  shape: readonly ThumbPart[];
  /** The dates on the right, newest first: "Created 5 Dec". */
  dates: readonly string[];
  /** Marks a workout that was just saved. */
  isNew?: boolean;
}

/**
 * A workout in a list: its shape, name, category, duration and dates. It knows nothing
 * about where the workout comes from, so the Planned and the Completed list share it.
 */
export function WorkoutRow({ name, category, duration, shape, dates, isNew }: WorkoutRowProps) {
  const categoryName = ZONES.find((zone) => zone.id === category)?.name;
  return (
    <div className={styles.row} data-new={isNew || undefined}>
      <span className={styles.thumb} aria-hidden="true">
        {shape.map((part, index) => (
          <span
            // The parts of a shape have no identity of their own and never move.
            key={index}
            className={styles.part}
            data-zone={part.zone}
            style={{ flexGrow: part.seconds }}
          />
        ))}
      </span>
      <span className={styles.main}>
        <span className={styles.nameLine}>
          <strong className={styles.name}>{name}</strong>
          {isNew ? <span className={styles.new}>New</span> : null}
        </span>
        <span className={styles.meta}>
          <span className={styles.dot} data-zone={category} aria-hidden="true" />
          {categoryName} · {duration}
        </span>
      </span>
      <span className={styles.dates}>
        {dates.map((date) => (
          <span key={date}>{date}</span>
        ))}
      </span>
    </div>
  );
}
