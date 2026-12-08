import { LogoMark } from "./icons";
import styles from "./TopBar.module.css";

/**
 * The bar at the top of every view outside a ride.
 * The device status pill of the design joins it when devices arrive (R0.3).
 */
export function TopBar() {
  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <LogoMark />
        <span className={styles.name}>WattFrame</span>
      </div>
    </header>
  );
}
