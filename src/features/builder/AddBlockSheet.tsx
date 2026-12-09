import type { RampType } from "../../domain/workout";
import { formatRange, zoneRanges, type ZoneId } from "../../domain/zones";
import { IntervalsIcon } from "../../ui/IntervalsIcon";
import { RampIcon } from "../../ui/RampIcon";
import { Sheet } from "../../ui/Sheet";
import { ZoneFill } from "../../ui/ZoneBadge";
import styles from "./AddBlockSheet.module.css";

interface AddBlockSheetProps {
  ftp: number;
  /** A zone, a ramp or intervals were picked: the block's details come next. */
  onPick: (kind: ZoneId | RampType | "intervals") => void;
  onClose: () => void;
}

/** A tile for a warm-up or a cool-down. */
function RampTile({ type, onPick }: { type: RampType; onPick: (type: RampType) => void }) {
  return (
    <button type="button" className={styles.tile} onClick={() => onPick(type)}>
      <RampIcon type={type} />
      <span>
        <strong className={styles.name}>{type === "warm-up" ? "Warm-up" : "Cool-down"}</strong>{" "}
        <span className={styles.range}>
          {type === "warm-up" ? "Power ramps up" : "Power ramps down"}
        </span>
      </span>
    </button>
  );
}

/**
 * The sheet that asks what kind of block to add: a warm-up first, a block steady in a zone,
 * intervals, a cool-down last, in the order a workout has them.
 */
export function AddBlockSheet({ ftp, onPick, onClose }: AddBlockSheetProps) {
  return (
    <Sheet title="Add block" onClose={onClose} closeButton>
      <RampTile type="warm-up" onPick={onPick} />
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
      <button type="button" className={styles.tile} onClick={() => onPick("intervals")}>
        <IntervalsIcon />
        <span>
          <strong className={styles.name}>Intervals</strong>{" "}
          <span className={styles.range}>Repeat work + recovery</span>
        </span>
      </button>
      <RampTile type="cool-down" onPick={onPick} />
    </Sheet>
  );
}
