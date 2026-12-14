import { useEffect, useRef, useState } from "react";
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
  /** Close, system back, a tap outside, a swipe down: no ride starts, and the sheet comes again. */
  onClose: () => void;
}

/**
 * The Ride alerts sheet (board A-Perm-NotifAsk), before the first ride on a real trainer on
 * Android 13 and later: what the notifications are for, then Android's dialog.
 */
export function RideAlertsSheet({ onContinue, onNotNow, onClose }: RideAlertsSheetProps) {
  return (
    // Close, beside the title (not on the design): both buttons start the ride, so a screen
    // reader or a keyboard needs a way out that starts nothing, as system back has.
    <Sheet
      title="Ride alerts"
      subtitle="Asked once, before your first ride"
      onClose={onClose}
      closeButton
    >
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

/** Whether a ride may start: `true` at once, or after the sheet and Android's dialog. */
export type BeforeStart = () => boolean | Promise<boolean>;

/**
 * The Ride alerts sheet before a start: `beforeStart` answers whether the ride may start,
 * after the sheet when it comes (see `asksBeforeStart`); `sheet` is the sheet to draw. Each
 * Ride ready view holds one, for both tabs, and draws the sheet above them.
 *
 * With nothing to ask (a simulated ride, or the sheet had its turn) it answers `true` at
 * once, so the start goes out in the same tap. While it asks Android, shows the sheet or
 * waits for Android's dialog, every other tap gets `false`: one start only. A view that goes
 * meanwhile (the rider left the Ride screen) gets `false`: no ride starts from it.
 */
export function useRideAlertsGate(simulated: boolean): {
  beforeStart: BeforeStart;
  sheet: React.ReactNode;
} {
  const { settings, markRideAlertsAsked } = useRideSettings();
  const [showing, setShowing] = useState(false);
  /** A start on its way through the gate, from the first tap until its answer. */
  const checking = useRef(false);
  /** The answer of the start waiting for the sheet or Android's dialog. */
  const pending = useRef<((start: boolean) => void) | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      settle(false);
    };
  }, []);

  function settle(start: boolean) {
    const answer = pending.current;
    pending.current = null;
    setShowing(false);
    answer?.(start);
  }

  function beforeStart(): ReturnType<BeforeStart> {
    if (checking.current) return false;
    if (settings.rideAlertsAsked || simulated) return true;
    checking.current = true;
    return check()
      .then((start) => start && alive.current)
      .finally(() => {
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
    if (!alive.current) return false;
    if (!asksBeforeStart(state, settings.rideAlertsAsked, simulated)) return true;
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
      setShowing(true);
    });
  }

  async function continueToAndroid() {
    markRideAlertsAsked();
    // The sheet goes; the start waits for Android's dialog.
    setShowing(false);
    try {
      await alerts.askNotifications();
    } catch {
      // No dialog: the ride starts all the same, and Profile shows what Android allows.
    }
    settle(true);
  }

  const sheet = showing ? (
    <RideAlertsSheet
      onContinue={() => void continueToAndroid()}
      onNotNow={() => {
        markRideAlertsAsked();
        settle(true);
      }}
      onClose={() => settle(false)}
    />
  ) : null;
  return { beforeStart, sheet };
}
