import { useEffect, useEffectEvent, useRef, type FocusEvent } from "react";
import type { DeviceKind } from "../../platform/engine";
import { BluetoothIcon, CadenceIcon, HeartIcon, TrainerIcon } from "../../ui/icons";
import { STANDING_TEXT, type Standing } from "./deviceTexts";
import styles from "./DeviceParts.module.css";

/** The kind's icon on its square, as the design draws it in a device row. */
export function DeviceIcon({ kind }: { kind: DeviceKind }) {
  return (
    <span className={styles.icon}>
      {kind === "trainer" ? (
        <TrainerIcon />
      ) : kind === "heart_rate" ? (
        <HeartIcon />
      ) : (
        <CadenceIcon />
      )}
    </span>
  );
}

/** The sheets' note about the permission or Bluetooth: a card with the Bluetooth icon. */
export function BluetoothNote({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={styles.note}>
      <span className={styles.noteIcon}>
        <BluetoothIcon />
      </span>
      <p className={styles.noteText}>
        <strong className={styles.noteTitle}>{title}</strong> {children}
      </p>
    </div>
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
 * Keeps the focus in a device row whose control changes: Connect gives way to the device's
 * standing while it connects, and comes back if the connection fails. While the row had the
 * focus, the control [target] names after each change of [shown] takes it, if the control that
 * had it is gone. Spread the result on the row's element.
 */
export function useRowFocus<T extends HTMLElement>(
  shown: unknown,
  target: () => HTMLElement | null,
) {
  const ref = useRef<T>(null);
  const owns = useRef(false);
  const settle = useEffectEvent(() => {
    if (owns.current && focusWasLost()) target()?.focus();
    // Nothing to take it (the device was forgotten), or it is elsewhere: the row lets it go.
    owns.current = ref.current?.contains(document.activeElement) ?? false;
  });
  useEffect(() => settle(), [shown]);
  return {
    ref,
    onFocus: () => {
      owns.current = true;
    },
    onBlur: (event: FocusEvent) => {
      // Only a move to another control outside the row: a removed control may say nothing.
      const next = event.relatedTarget;
      if (next instanceof Node && !event.currentTarget.contains(next)) owns.current = false;
    },
  };
}

/**
 * Whether the focus went nowhere: the control that had it was removed. True also when it is on
 * something that is not a control, as after a removal in a dialog.
 */
function focusWasLost(): boolean {
  const active = document.activeElement;
  return active === null || !active.matches("button, a, input, select, textarea, [tabindex]");
}
