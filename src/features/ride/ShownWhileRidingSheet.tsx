import { useId } from "react";
import { useEngine } from "../../app/EngineContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import {
  MAX_RIDE_METRICS,
  rideMetricsFor,
  shownRideMetrics,
  type RideMetricMode,
} from "../../domain/rideMetrics";
import { SlidersIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { cadenceUnavailable } from "../devices/deviceStatus";
import styles from "./ShownWhileRidingSheet.module.css";

/** What each kind of ride always shows, besides the rider's choice. */
const ALWAYS: Record<RideMetricMode, string> = {
  free: "Power and In zone",
  plan: "Power and Block ends in",
};

const SECTION_TITLE: Record<RideMetricMode, string> = {
  free: "Free ride",
  plan: "Planned ride",
};

/**
 * "Shown while riding" (board 4 of "Ride v1", row "While riding" on Profile): a switch for
 * each value the Ride view can show besides the ones that are always there. A free ride and
 * a planned ride each keep their own choice, of up to four; then the others wait until one
 * is turned off. A switch applies at once and is written to the phone, so the sheet has only
 * its "×".
 *
 * From the Ride view ([mode] given) the sheet shows the ride's own kind; from Profile (no
 * [mode]) it shows both, one section each.
 */
export function ShownWhileRidingSheet({
  mode,
  onClose,
}: {
  mode?: RideMetricMode;
  onClose: () => void;
}) {
  return (
    <Sheet
      title="Shown while riding"
      subtitle={
        mode
          ? `${ALWAYS[mode]} are always shown`
          : "A free ride and a planned ride each keep their own"
      }
      onClose={onClose}
      closeButton
    >
      {mode ? (
        <MetricSwitches mode={mode} />
      ) : (
        <>
          <MetricSection mode="free" />
          <MetricSection mode="plan" />
        </>
      )}
    </Sheet>
  );
}

/**
 * The sliders icon in the head of the Ride view, in both modes: it opens the sheet. It is
 * disabled while the ride is not running (the sheet is for a running ride).
 */
export function ShownWhileRidingButton({
  className,
  disabled,
  onClick,
}: {
  /** Where the view places it. */
  className?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={className ? `${styles.button} ${className}` : styles.button}
      aria-label="Shown while riding"
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={onClick}
    >
      <SlidersIcon />
    </button>
  );
}

/** One kind of ride in Profile's sheet: its name, what it always shows, its switches. */
function MetricSection({ mode }: { mode: RideMetricMode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className={styles.section}>
      <h3 id={heading} className={styles.sectionTitle}>
        {SECTION_TITLE[mode]}
      </h3>
      <p className={styles.always}>{ALWAYS[mode]} always shown</p>
      <MetricSwitches mode={mode} named />
    </section>
  );
}

/**
 * The counter and the switches of one kind of ride. [named]: in Profile's sheet, where two
 * counters sit one above the other, each says which kind of ride it counts, so a screen
 * reader that announces it alone still tells them apart.
 *
 * While nothing measures cadence (the trainer sends none and no sensor was added), Cadence is
 * listed without a switch and takes none of the four places.
 */
function MetricSwitches({ mode, named = false }: { mode: RideMetricMode; named?: boolean }) {
  const { settings, toggleMetric } = useRideSettings();
  const noCadence = cadenceUnavailable(useEngine().state);
  const chosen = shownRideMetrics(
    mode === "plan" ? settings.planMetrics : settings.metrics,
    noCadence,
  );
  const full = chosen.length >= MAX_RIDE_METRICS;

  return (
    <>
      <p role="status" aria-atomic="true" className={styles.counter}>
        {named ? <span className="visually-hidden">{SECTION_TITLE[mode]}: </span> : null}
        {chosen.length} of {MAX_RIDE_METRICS} chosen
        {full ? " · turn one off to choose another" : ""}
      </p>
      <ul className={styles.list}>
        {rideMetricsFor(mode).map(({ id, label }) => {
          if (id === "cadence" && noCadence) {
            return (
              <li key={id} className={`${styles.row} ${styles.unavailable}`}>
                <span>
                  <span className={styles.label}>{label}</span>{" "}
                  <span className={styles.why}>
                    Your trainer does not send it. Add a cadence sensor in Profile.
                  </span>
                </span>
                <span className={styles.state}>Unavailable</span>
              </li>
            );
          }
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
                onClick={() => toggleMetric(mode, id, !on, noCadence)}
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
    </>
  );
}
