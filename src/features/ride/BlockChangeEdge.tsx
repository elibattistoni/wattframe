import type { ZoneId } from "../../domain/zones";
import type { Beat } from "./useBlockCountdown";
import styles from "./BlockChangeEdge.module.css";

/**
 * The colour of the edge for a block: its zone's, but Recovery uses the lighter grey of Z1
 * as text, so it stays visible against the dark view (board "Android rules").
 */
const edgeColour = (zone: ZoneId) => (zone === 1 ? "var(--zone-1-text)" : `var(--zone-${zone})`);

/**
 * The edge of the screen during a block change countdown (board 19 of "Android v1"): a ring
 * with a glow inside the app's area, in the colour of the block that is coming. Each pulse
 * fades in over 150 ms and out over 450 ms; the one at the change lasts a full second and is
 * stronger. With Android's "Remove animations" on, the edge stays lit instead, for the last
 * 5 s. Drawn only, never read: the sound and the view itself say what changes.
 */
export function BlockChangeEdge({ beat }: { beat: Beat | null }) {
  if (beat === null) return null;
  return (
    <div
      // Made again for each pulse, so its animation starts over.
      key={`${beat.key}:${beat.count}`}
      aria-hidden="true"
      data-testid="block-change-edge"
      data-count={beat.count}
      className={beat.count === 0 ? `${styles.edge} ${styles.change}` : styles.edge}
      style={
        {
          "--edge-colour": edgeColour(beat.zone),
          // A pulse shown late (a timer that fired late, a view opened mid-pulse) starts
          // partway through rather than from the beginning.
          animationDelay: `-${Math.round(beat.sinceMs)}ms`,
        } as React.CSSProperties
      }
    />
  );
}
