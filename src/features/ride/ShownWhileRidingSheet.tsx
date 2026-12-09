import { useRideSettings } from "../../app/RideSettingsContext";
import { MAX_RIDE_METRICS, RIDE_METRICS } from "../../domain/rideMetrics";
import { Sheet } from "../../ui/Sheet";
import styles from "./ShownWhileRidingSheet.module.css";

/**
 * "Shown while riding" (board 4 of "Ride v1", row "While riding" on Profile): a switch for
 * each value the Ride view can show besides the power and "In zone", which are always
 * there. Up to four can be on; then the others wait until one is turned off. A switch
 * applies at once and is written to the phone, so the sheet has only its "×".
 */
export function ShownWhileRidingSheet({ onClose }: { onClose: () => void }) {
  const { settings, toggleMetric } = useRideSettings();
  const chosen = settings.metrics;
  const full = chosen.length >= MAX_RIDE_METRICS;

  return (
    <Sheet
      title="Shown while riding"
      subtitle="Power and In zone are always shown"
      onClose={onClose}
      closeButton
    >
      <p role="status" className={styles.counter}>
        {chosen.length} of {MAX_RIDE_METRICS} chosen
        {full ? " · turn one off to choose another" : ""}
      </p>
      <ul className={styles.list}>
        {RIDE_METRICS.map(({ id, label }) => {
          const on = chosen.includes(id);
          // A fifth cannot be turned on; one that is on can always be turned off.
          const waiting = full && !on;
          return (
            <li key={id}>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                disabled={waiting}
                className={styles.row}
                onClick={() => toggleMetric(id, !on)}
              >
                <span className={styles.label}>{label}</span>
                <span className={styles.track} aria-hidden="true">
                  <span className={styles.thumb} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
