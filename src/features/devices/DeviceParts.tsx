import type { DeviceKind } from "../../platform/engine";
import { HeartIcon, TrainerIcon } from "../../ui/icons";
import { STANDING_TEXT, type Standing } from "./deviceTexts";
import styles from "./DeviceParts.module.css";

/** The kind's icon on its square, as the design draws it in a device row. */
export function DeviceIcon({ kind }: { kind: DeviceKind }) {
  return (
    <span className={styles.icon}>{kind === "trainer" ? <TrainerIcon /> : <HeartIcon />}</span>
  );
}

/** "Connected" with its green dot, or "Connecting…". */
export function StandingLabel({ standing }: { standing: Standing }) {
  return (
    <span className={styles.standing} data-standing={standing}>
      {standing === "connected" ? <span className={styles.dot} aria-hidden="true" /> : null}
      {STANDING_TEXT[standing]}
    </span>
  );
}

/**
 * Whether the focus went nowhere: the control that had it was removed. True also when it
 * is on something that is not a control, as after a removal in a dialog.
 */
export function focusWasLost(): boolean {
  const active = document.activeElement;
  return active === null || !active.matches("button, a, input, select, textarea, [tabindex]");
}
