import { FTP_MIN } from "../../domain/ftp";
import { formatRange, zoneRanges, type ZoneRange } from "../../domain/zones";
import { ArrowRightIcon } from "../../ui/icons";
import { ZoneBadge, ZoneName } from "../../ui/ZoneBadge";
import styles from "./ZoneChanges.module.css";

interface ZoneChangesProps {
  /** "Your zones at 210 W": the line above the list, which also names it. */
  label: string;
  /** The zones now; null when there is no FTP yet to compare with. */
  from: ZoneRange[] | null;
  /** The zones the FTP being typed gives; null while it is not an FTP. */
  to: ZoneRange[] | null;
  /** 8 px between the lines, as on the Workout FTP board; the Edit FTP board has 10. */
  tight?: boolean;
}

/**
 * The six zones as an FTP would change them: "0–113 → 0–121 W" for each, in the Edit FTP
 * and the Workout FTP sheets. Without zones now, only the new ones; without new ones, a dash.
 */
export function ZoneChanges({ label, from, to, tight = false }: ZoneChangesProps) {
  return (
    <div className={styles.zones} data-tight={tight || undefined}>
      <span className={styles.label}>{label}</span>
      <ul aria-label={label} className={styles.list}>
        {(to ?? from ?? zoneRanges(FTP_MIN)).map(({ zone }, index) => {
          const oldRange = from?.[index];
          const newRange = to?.[index];
          return (
            <li key={zone.id} className={styles.zone}>
              <ZoneBadge zone={zone} size="small" />
              <span className={styles.zoneName}>
                <ZoneName zone={zone} />
              </span>
              {oldRange ? (
                <>
                  <span className={styles.old}>{formatRange(oldRange)}</span>
                  <span className={styles.arrow}>
                    <ArrowRightIcon size={12} />
                    <span className="visually-hidden">becomes</span>
                  </span>
                </>
              ) : null}
              <span className={styles.new}>
                {newRange ? (
                  `${formatRange(newRange)} W`
                ) : (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="visually-hidden">not known yet</span>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
