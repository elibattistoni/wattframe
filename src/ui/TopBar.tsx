import { ChevronLeftIcon, LogoMark } from "./icons";
import styles from "./TopBar.module.css";

interface TopBarProps {
  /**
   * In a view opened from another one: a link back to it in place of the name, as
   * "‹ Workouts" over a planned workout. Without it the bar shows the app's name.
   */
  back?: { label: string; onClick: () => void };
}

/**
 * The bar at the top of every view outside a ride.
 * The device status pill of the design joins it when devices arrive (R0.3).
 */
export function TopBar({ back }: TopBarProps) {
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
    </header>
  );
}
