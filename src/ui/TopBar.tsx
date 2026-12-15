import { ChevronLeftIcon, LogoMark } from "./icons";
import styles from "./TopBar.module.css";

interface TopBarProps {
  /**
   * In a view opened from another one: a link back to it in place of the name, as
   * "‹ Workouts" over a planned workout. Without it the bar shows the app's name.
   */
  back?: { label: string; onClick: () => void };
  /** At the right end: the device status pill. */
  children?: React.ReactNode;
}

/**
 * The bar at the top of every view, also during a ride: the app's name or the way back, and
 * the device status pill.
 */
export function TopBar({ back, children }: TopBarProps) {
  return (
    <header className={back ? `${styles.bar} ${styles.withBack}` : styles.bar}>
      {back ? (
        <button type="button" className={styles.back} onClick={back.onClick}>
          <ChevronLeftIcon size={22} />
          {back.label}
        </button>
      ) : (
        <div className={styles.brand}>
          <LogoMark />
          <span className={styles.name}>WattFrame</span>
        </div>
      )}
      {children}
    </header>
  );
}
