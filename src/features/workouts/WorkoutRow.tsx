import { POWER_MAX, type RampType } from "../../domain/workout";
import { RampShape } from "../builder/BlockShape";
import type { Category } from "../../domain/category";
import { ZONES, type ZoneId } from "../../domain/zones";
import { CheckIcon } from "../../ui/icons";
import styles from "./WorkoutRow.module.css";

/** A stretch of a workout or a ride as the thumbnail draws it. */
export interface ThumbPart {
  zone: ZoneId;
  seconds: number;
  /** Only Planned has target power. Completed supplies recorded zone stretches. */
  power?: number;
  ramp?: { type: RampType; from: number; to: number; endZone: ZoneId };
}

/** The thumbnail: 56 × 30, with a 1 px base line at the bottom. */
const THUMB = { width: 56, height: 30, base: 29 } as const;
/** How tall each zone's part stands on the base line: the harder the zone, the taller. */
const PART_HEIGHT: Record<ZoneId, number> = { 1: 8, 2: 13, 3: 17, 4: 21, 5: 25, 6: 29 };

/**
 * Where each part of a shape is drawn: equal neighbours are joined, each part is as
 * wide as its share of the time. Leave a gap before a new zone or beside a ramp, at
 * most 1 px or half a thin part. In one zone the height change separates flat parts.
 */
export function thumbBars(shape: readonly ThumbPart[]) {
  const joined: ThumbPart[] = [];
  for (const part of shape) {
    const last = joined[joined.length - 1];
    if (!part.ramp && last?.zone === part.zone && !last.ramp && last.power === part.power)
      last.seconds += part.seconds;
    else joined.push({ ...part });
  }
  const total = joined.reduce((sum, part) => sum + part.seconds, 0);
  if (total <= 0) return [];
  let start = 0;
  return joined.map((part, index) => {
    const x = (start / total) * THUMB.width;
    start += part.seconds;
    const end = (start / total) * THUMB.width;
    const next = joined[index + 1];
    const separate = next && (part.ramp || next.ramp || part.zone !== next.zone);
    const gap = separate ? Math.min(1, (end - x) / 2) : 0;
    return { ...part, x, width: end - x - gap };
  });
}

// Use power for both ends so a change within one zone still slopes. Keep 0 W visible.
function powerHeight(power: number) {
  return Math.max(1, (power / POWER_MAX) * THUMB.base);
}

interface WorkoutRowProps {
  name: string;
  category: Category;
  /** "58 min". */
  duration: string;
  /** The shape of the workout: a ramp or a stretch in a zone. */
  shape: readonly ThumbPart[];
  /** The dates on the right, newest first: "Created 5 Dec". */
  dates: readonly string[];
  /**
   * A planned workout that was ridden: "Done 4 Dec", first and in green with a check; the
   * dates then go under it, smaller.
   */
  done?: string;
  /** Marks a workout that was just saved. */
  isNew?: boolean;
  /** Opens the workout's own view. Without it the row is not a button. */
  onOpen?: () => void;
  /** Marks the row, so the focus can come back to it: `[data-focus="…"]`. */
  focusId?: string;
}

/**
 * A workout in a list: its shape, name, category, duration and dates. It knows nothing
 * about where the workout comes from, so the Planned and the Completed list share it.
 */
export function WorkoutRow({
  name,
  category,
  duration,
  shape,
  dates,
  done,
  isNew,
  onOpen,
  focusId,
}: WorkoutRowProps) {
  const Row = onOpen ? "button" : "div";
  const categoryName = ZONES.find((zone) => zone.id === category)?.name;
  return (
    <Row
      className={styles.row}
      data-new={isNew || undefined}
      data-focus={focusId}
      {...(onOpen ? { type: "button" as const, onClick: onOpen } : {})}
    >
      <svg
        className={styles.thumb}
        viewBox={`0 0 ${THUMB.width} ${THUMB.height}`}
        width={THUMB.width}
        height={THUMB.height}
        aria-hidden="true"
      >
        {thumbBars(shape).map((bar, index) => {
          if (bar.ramp)
            return (
              <RampShape
                key={index}
                type={bar.ramp.type}
                box={{
                  x: bar.x,
                  width: bar.width,
                  yStart: THUMB.base - powerHeight(bar.ramp.from),
                  yEnd: THUMB.base - powerHeight(bar.ramp.to),
                }}
                zones={{ start: bar.zone, end: bar.ramp.endZone }}
                base={THUMB.base}
              />
            );
          const height = bar.power === undefined ? PART_HEIGHT[bar.zone] : powerHeight(bar.power);
          return (
            <rect
              // The parts of a shape have no identity of their own and never move.
              key={index}
              className={styles.part}
              data-zone={bar.zone}
              x={bar.x}
              y={THUMB.base - height}
              width={bar.width}
              height={height}
            />
          );
        })}
        <rect className={styles.base} x={0} y={THUMB.base} width={THUMB.width} height={1} />
      </svg>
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
        {done === undefined ? null : (
          <span className={styles.done}>
            <CheckIcon size={13} weight={2.6} />
            {done}
          </span>
        )}
        {dates.map((date) => (
          <span key={date} className={done === undefined ? undefined : styles.under}>
            {date}
          </span>
        ))}
      </span>
    </Row>
  );
}
