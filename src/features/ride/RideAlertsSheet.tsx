import { useRef, useState } from "react";
import { useRideSettings } from "../../app/RideSettingsContext";
import { alerts } from "../../platform/alertSound";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { AlertIcon, RideIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { asksBeforeStart } from "./rideAlerts";
import styles from "./RideAlertsSheet.module.css";

interface RideAlertsSheetProps {
  /** Continue: Android's dialog opens; the ride starts once it closes, whatever the answer. */
  onContinue: () => void;
  /** Not now: the ride starts without asking Android. */
  onNotNow: () => void;
  /** System back, a tap outside, a swipe down: no ride starts, and the sheet comes again. */
  onClose: () => void;
}

/**
 * The Ride alerts sheet (board A-Perm-NotifAsk), before the first ride on a real trainer on
 * Android 13 and later: what the notifications are for, then Android's dialog.
 */
export function RideAlertsSheet({ onContinue, onNotNow, onClose }: RideAlertsSheetProps) {
  return (
    <Sheet title="Ride alerts" subtitle="Asked once, before your first ride" onClose={onClose}>
      <ul className={styles.list}>
        <li className={styles.item}>
          <span className={styles.icon}>
            <RideIcon size={18} />
          </span>
          <span>
            <strong className={styles.name}>Your ride in the notification bar</strong>
            <span className={styles.text}>
              See the current block and pause from there while another app is on screen.
            </span>
          </span>
        </li>
        <li className={styles.item}>
          <span className={styles.icon}>
            <AlertIcon size={18} />
          </span>
          <span>
            <strong className={styles.name}>Block change alerts</strong>
            <span className={styles.text}>
              A sound and a short note 5 s before each block changes. The sound uses the media
              volume, so you hear it on a silent phone too.
            </span>
          </span>
        </li>
      </ul>
      <div className={styles.buttons}>
        <PrimaryButton onClick={onContinue}>Continue</PrimaryButton>
        <SecondaryButton onClick={onNotNow}>Not now</SecondaryButton>
      </div>
      {/* The second sentence is not on the design: refusal silences every background alert,
          also a lost trainer, and the rider is told before the ride (WF-25, 13 Dec 2026). */}
      <p className={styles.note}>
        Your ride is recorded either way. Without notifications, nothing alerts you while another
        app is on screen, not even a lost trainer. You can change this later in Android settings.
      </p>
    </Sheet>
  );
}

/**
 * The Ride alerts sheet before a start: `beforeStart` answers whether the ride may start,
 * after the sheet when it comes (see `asksBeforeStart`); `sheet` is the sheet to draw. Each
 * start view holds one.
 *
 * With nothing to ask (a simulated ride, or the sheet had its turn) it answers `true` at
 * once, so the start goes out in the same tap. While it asks Android or shows the sheet, a
 * second tap gets `false`: one start only.
 */
export function useRideAlertsGate(simulated: boolean): {
  beforeStart: () => boolean | Promise<boolean>;
  sheet: React.ReactNode;
} {
  const { settings, markRideAlertsAsked } = useRideSettings();
  const [answer, setAnswer] = useState<((start: boolean) => void) | null>(null);
  const checking = useRef(false);

  function beforeStart(): boolean | Promise<boolean> {
    if (settings.rideAlertsAsked || simulated) return true;
    if (checking.current) return false;
    checking.current = true;
    return check().finally(() => {
      checking.current = false;
    });
  }

  async function check(): Promise<boolean> {
    let state;
    try {
      state = await alerts.getNotifications();
    } catch {
      // Android could not say: the ride is not held up for it, and the sheet comes next time.
      return true;
    }
    if (!asksBeforeStart(state, settings.rideAlertsAsked, simulated)) return true;
    return new Promise<boolean>((resolve) => setAnswer(() => resolve));
  }

  function close(start: boolean) {
    answer?.(start);
    setAnswer(null);
  }

  async function continueToAndroid() {
    markRideAlertsAsked();
    setAnswer(null);
    try {
      await alerts.askNotifications();
    } catch {
      // No dialog: the ride starts all the same, and Profile shows what Android allows.
    }
    answer?.(true);
  }

  const sheet =
    answer === null ? null : (
      <RideAlertsSheet
        onContinue={() => void continueToAndroid()}
        onNotNow={() => {
          markRideAlertsAsked();
          close(true);
        }}
        onClose={() => close(false)}
      />
    );
  return { beforeStart, sheet };
}
