import { useEffect, useEffectEvent, useRef, useState } from "react";
import { RampIcon } from "../../ui/RampIcon";
import { Sheet } from "../../ui/Sheet";
import { ZoneFill } from "../../ui/ZoneBadge";
import { choiceTitle, isRampChoice, zoneById, type RideChoice } from "./rideChoices";
import type { ChooseResult } from "./useTargetStep";
import styles from "./ZoneChangeSheet.module.css";

/** Without a tap, the sheet closes after this long and the ride goes on as it was. */
export const ZONE_SHEET_SECONDS = 5;

interface ZoneChangeSheetProps {
  /** The tile the rider tapped. */
  choice: RideChoice;
  /** What the rider is riding now: the tile it stands for, and the target. */
  from: { choice: RideChoice; watts: number };
  /** Where the change goes: the target's watts at its start and its end. */
  to: { fromW: number; toW: number };
  /** Sends the change. Resolves with what became of it. */
  onConfirm: () => Promise<ChooseResult>;
  onClose: () => void;
}

/**
 * "Change zone?" (board 2c of "Ride v1"): opened by a "Ride in" tile. One large button
 * confirms; Cancel, system back, a tap outside and a swipe close it and change nothing.
 * Without a tap it closes by itself after 5 s, and the ride goes on in the zone it was in:
 * running out of time never confirms. While the change is on its way nothing closes it;
 * once it is done, or the ride refused it (paused, on hold, ended: the view shows why),
 * the sheet closes. A change that failed says so, and the 5 s start again.
 */
export function ZoneChangeSheet({ choice, from, to, onConfirm, onClose }: ZoneChangeSheetProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** When the countdown started, on the clock that never jumps; restarted after a failure. */
  const [startedAt, setStartedAt] = useState(() => performance.now());
  const [now, setNow] = useState(startedAt);
  const present = useRef(true);
  useEffect(() => {
    // Set again on each start: Strict Mode runs the cleanup once before the sheet is used.
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);

  const timeOut = useEffectEvent(() => {
    if (!busy) onClose();
  });
  // The countdown stands still while the change is on its way: running out never confirms,
  // and never closes a sheet whose change may still be taken.
  useEffect(() => {
    if (busy) return;
    const tick = () => {
      const at = performance.now();
      setNow(at);
      if (at - startedAt >= ZONE_SHEET_SECONDS * 1000) timeOut();
    };
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [busy, startedAt]);

  const elapsed = Math.min(ZONE_SHEET_SECONDS * 1000, Math.max(0, now - startedAt));
  const secondsLeft = Math.max(1, Math.ceil((ZONE_SHEET_SECONDS * 1000 - elapsed) / 1000));
  const share = 1 - elapsed / (ZONE_SHEET_SECONDS * 1000);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await onConfirm();
    if (!present.current) return;
    setBusy(false);
    if (result === "failed") {
      setProblem("The zone could not be changed. Try again.");
      const at = performance.now();
      setStartedAt(at);
      setNow(at);
      return;
    }
    onClose();
  }

  const title = choiceTitle(choice);
  const keep = choiceTitle(from.choice);
  return (
    <Sheet title="Change zone?" subtitle={`You tapped ${title}`} onClose={onClose} busy={busy}>
      <p className={styles.change}>
        <span className={styles.end}>
          <ChoiceMark choice={from.choice} />
          <span className={styles.fromWatts}>{from.watts} W</span>
        </span>
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={styles.arrow}
        >
          <path d="M5 12h14" />
          <path d="m13 6 6 6-6 6" />
        </svg>
        <span className={styles.end}>
          <ChoiceMark choice={choice} />
          <span className={styles.toWatts}>
            {isRampChoice(choice) && to.fromW !== to.toW
              ? `${to.fromW}→${to.toW} W`
              : `${to.toW} W`}
          </span>
        </span>
      </p>
      {problem ? (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      ) : null}
      <div className={styles.action}>
        <button
          type="button"
          className={styles.confirm}
          disabled={busy}
          onClick={() => void confirm()}
        >
          Switch to {title}
        </button>
        <span
          aria-hidden="true"
          data-testid="zone-countdown"
          className={styles.countdownBar}
          style={{ transform: `scaleX(${busy ? 0 : share})` }}
        />
      </div>
      <div className={styles.footer}>
        <span className={styles.countdown}>
          {busy ? "Changing…" : `Closes in ${secondsLeft} s · you keep riding ${keep}`}
        </span>
        <button type="button" className={styles.cancel} disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/** "Z3" on its colour, or the ramp's picture with its name for a screen reader. */
function ChoiceMark({ choice }: { choice: RideChoice }) {
  if (isRampChoice(choice)) {
    return (
      <span className={styles.ramp}>
        <RampIcon type={choice} size={30} />
        <span className="visually-hidden">{choiceTitle(choice)}</span>
      </span>
    );
  }
  return <ZoneFill zone={zoneById(choice)} />;
}
