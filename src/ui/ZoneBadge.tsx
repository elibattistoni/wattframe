import type { Zone } from "../domain/zones";
import styles from "./ZoneBadge.module.css";

interface ZoneBadgeProps {
  zone: Zone;
  /** "small" inside lists in sheets. */
  size?: "regular" | "small";
}

/** "Z3" in an outline of the zone's colour. The colour never stands alone: the label says the zone. */
export function ZoneBadge({ zone, size = "regular" }: ZoneBadgeProps) {
  return (
    <span className={styles.badge} data-zone={zone.id} data-size={size}>
      Z{zone.id}
    </span>
  );
}

/** The zone's name in the zone's colour. */
export function ZoneName({ zone }: { zone: Zone }) {
  return (
    <span className={styles.name} data-zone={zone.id}>
      {zone.name}
    </span>
  );
}

/** "Z3" on the zone's colour, for tiles and chips. */
export function ZoneFill({ zone }: { zone: Zone }) {
  return (
    <span className={styles.fill} data-zone={zone.id}>
      Z{zone.id}
    </span>
  );
}

/** "Z3 Tempo" on the zone's colour: the zone of a ride's target. */
export function ZoneTag({ zone }: { zone: Zone }) {
  return (
    <span className={styles.tag} data-zone={zone.id}>
      Z{zone.id} {zone.name}
    </span>
  );
}
