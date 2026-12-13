import { useId, useState } from "react";
import {
  clampFtp,
  FTP_MAX,
  FTP_MIN,
  ftpDigits,
  isValidFtp,
  parseFtp,
  workoutFtp,
} from "../../domain/ftp";
import { zoneRanges } from "../../domain/zones";
import { PrimaryButton, SecondaryButton, StepButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { ZoneChanges } from "../profile/ZoneChanges";
import { useSelectOnFocus } from "../../ui/useSelectOnFocus";
import styles from "./WorkoutFtpSheet.module.css";

interface WorkoutFtpSheetProps {
  /** The rider's FTP, which a workout without its own follows. */
  profileFtp: number;
  /** The workout's own FTP; undefined while it follows the Profile FTP. */
  own: number | undefined;
  /**
   * Gives the workout this FTP, or null to follow the Profile. If it rejects, the sheet
   * stays open and says so.
   */
  onApply: (ftp: number | null) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes and changes nothing. */
  onClose: () => void;
}

/**
 * The Workout FTP sheet: the workout follows the Profile FTP, or has a custom FTP of its
 * own. The zones show what the choice does to the workout's watts, old → new; "Apply"
 * gives the workout that FTP. The Profile FTP does not change.
 */
export function WorkoutFtpSheet({ profileFtp, own, onApply, onClose }: WorkoutFtpSheetProps) {
  const name = useId();
  const selection = useSelectOnFocus();
  const messageId = useId();
  const [custom, setCustom] = useState(own !== undefined);
  // A custom FTP starts from the one the workout is at now.
  const [digits, setDigits] = useState(String(workoutFtp(own, profileFtp)));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const typed = parseFtp(digits);
  const outOfRange = custom && typed !== null && !isValidFtp(typed);
  /** The FTP the workout would get; null while the custom one is not an FTP. */
  const chosen = !custom ? profileFtp : isValidFtp(typed) ? typed : null;
  const label = chosen === null ? "Zones in this workout" : `Zones in this workout at ${chosen} W`;

  const step = (by: number) => {
    if (typed !== null) setDigits(String(clampFtp(typed + by)));
  };

  async function apply(event: React.FormEvent) {
    event.preventDefault();
    if (chosen === null || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onApply(custom ? chosen : null);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Workout FTP"
      onClose={onClose}
      // While the FTP is being written the sheet stays as it is: it closes by itself
      // when the write is done, or says that it failed.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void apply(event)} noValidate>
        <p className={styles.intro}>
          Zones and watts in this workout are calculated from this FTP.
        </p>

        <fieldset className={styles.choices} disabled={saving}>
          <legend className="visually-hidden">FTP for this workout</legend>
          <label className={`${styles.card} ${styles.profile}`} data-chosen={!custom || undefined}>
            <input
              type="radio"
              name={name}
              className={styles.radio}
              checked={!custom}
              onChange={() => setCustom(false)}
            />
            <span className={styles.choiceTitle}>
              Profile FTP
              <span className={styles.choiceDetail}>Follows your Profile</span>
            </span>
            <span className={styles.profileFtp}>{profileFtp} W</span>
          </label>

          <div className={`${styles.card} ${styles.custom}`} data-chosen={custom || undefined}>
            <label className={styles.choice}>
              <input
                type="radio"
                name={name}
                className={styles.radio}
                checked={custom}
                onChange={() => setCustom(true)}
              />
              <span className={styles.choiceTitle}>
                Custom, only for this workout
                <span className={styles.choiceDetail}>
                  Saved with the workout · Profile stays {`${profileFtp}\u00a0W`}
                </span>
              </span>
            </label>
            {/* Not on the design: the board draws the custom FTP chosen. Without it there
                is no number to type, so the field shows only with the choice. */}
            {custom ? (
              <>
                <div className={styles.stepper}>
                  <StepButton
                    symbol="−"
                    label="Decrease custom FTP by 1 watt"
                    onClick={() => step(-1)}
                    disabled={saving || typed === null || typed <= FTP_MIN}
                  />
                  <label className={styles.field} data-invalid={outOfRange || undefined}>
                    <input
                      className={styles.input}
                      aria-label="Custom FTP in watts"
                      aria-invalid={outOfRange}
                      aria-describedby={outOfRange ? messageId : undefined}
                      inputMode="numeric"
                      {...selection}
                      autoComplete="off"
                      enterKeyHint="done"
                      // As wide as its digits, so the unit sits right after the number.
                      style={{ width: `${Math.max(digits.length, 1)}ch` }}
                      value={digits}
                      readOnly={saving}
                      onChange={(event) => setDigits(ftpDigits(event.target.value))}
                    />
                    {digits === "" ? null : <span aria-hidden="true">W</span>}
                  </label>
                  <StepButton
                    symbol="+"
                    label="Increase custom FTP by 1 watt"
                    onClick={() => step(1)}
                    disabled={saving || typed === null || typed >= FTP_MAX}
                  />
                </div>
                {/* Not on the design: what to type instead of a number out of range. */}
                {outOfRange ? (
                  <p id={messageId} className={styles.problem}>
                    Enter a number from {FTP_MIN} to {FTP_MAX}.
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </fieldset>

        <ZoneChanges
          label={label}
          from={zoneRanges(workoutFtp(own, profileFtp))}
          to={chosen === null ? null : zoneRanges(chosen)}
          tight
        />

        {failed ? (
          <p role="alert" className={styles.problem}>
            The FTP could not be applied. Try again.
          </p>
        ) : null}

        <div className={styles.buttons}>
          <SecondaryButton onClick={onClose} disabled={saving}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={chosen === null || saving}>
            {chosen === null ? "Apply" : `Apply ${chosen} W`}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
