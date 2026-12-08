import { ChevronRightIcon } from "../../ui/icons";
import styles from "./FirstLaunch.module.css";

interface FirstLaunchProps {
  onSetFtp: () => void;
}

/**
 * What a new rider sees in place of the Planned workouts list, until the FTP is set.
 * The design's second step, "Connect your trainer", joins it when devices arrive; until
 * then the line under the title speaks of one thing, not two (that line is not on the design).
 */
export function FirstLaunch({ onSetFtp }: FirstLaunchProps) {
  return (
    <div className={styles.first}>
      <div className={styles.intro}>
        <h2 className={styles.title}>Welcome to WattFrame</h2>
        <p className={styles.text}>One thing to set up before you build your first workout.</p>
      </div>

      <button type="button" className={styles.step} onClick={onSetFtp}>
        <span className={styles.number} aria-hidden="true">
          1
        </span>
        <span>
          {/* The space keeps the two lines apart when they are read out as the button's name. */}
          <strong className={styles.stepTitle}>Set your FTP</strong>{" "}
          <span className={styles.stepText}>
            Your zones and watt targets are calculated from it.
          </span>
        </span>
        <span className={styles.chevron}>
          <ChevronRightIcon size={18} />
        </span>
      </button>

      <p className={styles.footnote}>
        Your planned workouts will be listed here once you build or import one.
      </p>
    </div>
  );
}
