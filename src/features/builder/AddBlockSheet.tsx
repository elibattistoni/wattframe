import { formatRange, zoneRanges, type ZoneId } from "../../domain/zones";
import { Sheet } from "../../ui/Sheet";
import { ZoneFill } from "../../ui/ZoneBadge";
import styles from "./AddBlockSheet.module.css";

interface AddBlockSheetProps {
  ftp: number;
  /** A zone was picked: the block's details come next. */
  onPick: (zone: ZoneId) => void;
  onClose: () => void;
}

/**
 * The sheet that asks what kind of block to add. For now a block is steady in a zone;
 * warm-up, intervals and cool-down join it later.
 */
export function AddBlockSheet({ ftp, onPick, onClose }: AddBlockSheetProps) {
  return (
    <Sheet title="Add block" onClose={onClose} closeButton>
      <div className={styles.group}>
        <h3 className={styles.label}>Steady in a zone</h3>
        <div className={styles.tiles}>
          {zoneRanges(ftp).map((range) => (
            <button
              key={range.zone.id}
              type="button"
              className={styles.tile}
              onClick={() => onPick(range.zone.id)}
            >
              <ZoneFill zone={range.zone} />
              <span>
                <strong className={styles.name}>{range.zone.name}</strong>{" "}
                <span className={styles.range}>{formatRange(range)} W</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
