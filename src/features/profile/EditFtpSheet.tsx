import { useId, useState } from "react";
import { clampFtp, FTP_MAX, FTP_MIN, ftpDigits, isValidFtp, parseFtp } from "../../domain/ftp";
import { formatRange, zoneRanges } from "../../domain/zones";
import { PrimaryButton, SecondaryButton, StepButton } from "../../ui/Button";
import { ArrowRightIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { ZoneBadge, ZoneName } from "../../ui/ZoneBadge";
import styles from "./EditFtpSheet.module.css";

interface EditFtpSheetProps {
  /** The saved FTP; null when the rider sets it for the first time. */
  current: number | null;
  /** Saves the FTP on the phone. If it rejects, the sheet stays open and says so. */
  onSave: (ftp: number) => Promise<void>;
  /** Cancel, system back, a tap outside or a swipe down: closes without saving. */
  onClose: () => void;
}

/**
 * The sheet that sets the FTP: − and +, a field, and the zones the typed FTP gives,
 * next to the current ones. The first time there is no current FTP to compare with.
 */
export function EditFtpSheet({ current, onSave, onClose }: EditFtpSheetProps) {
  const messageId = useId();
  const [digits, setDigits] = useState(current === null ? "" : String(current));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const firstTime = current === null;
  const typed = parseFtp(digits);
  const ftp = isValidFtp(typed) ? typed : null;
  const outOfRange = typed !== null && ftp === null;
  const oldRanges = current === null ? null : zoneRanges(current);
  const newRanges = ftp === null ? null : zoneRanges(ftp);
  const zonesLabel = ftp === null ? "Your zones" : `Your zones at ${ftp} W`;

  const step = (by: number) => {
    if (typed !== null) setDigits(String(clampFtp(typed + by)));
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (ftp === null || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(ftp);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Sheet
      title={firstTime ? "Set your FTP" : "Edit FTP"}
      subtitle={firstTime ? "Your threshold power, in watts" : `Now ${current} W`}
      onClose={onClose}
      // While the FTP is being written the sheet stays as it is: it closes by itself
      // when the write is done, or says that it failed.
      busy={saving}
    >
      <form className={styles.form} onSubmit={(event) => void save(event)} noValidate>
        <div className={styles.stepper}>
          <StepButton
            symbol="−"
            label="Decrease FTP by 1 watt"
            onClick={() => step(-1)}
            disabled={saving || typed === null || typed <= FTP_MIN}
          />
          {/* The label makes the whole box, unit included, a way into the field. */}
          <label className={styles.field} data-invalid={outOfRange || undefined}>
            <input
              className={styles.input}
              aria-label="FTP in watts"
              aria-invalid={outOfRange}
              aria-describedby={messageId}
              inputMode="numeric"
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
            label="Increase FTP by 1 watt"
            onClick={() => step(1)}
            disabled={saving || typed === null || typed >= FTP_MAX}
          />
        </div>

        <p id={messageId} className={styles.note} data-problem={outOfRange || undefined}>
          {outOfRange
            ? `Enter a number from ${FTP_MIN} to ${FTP_MAX}.`
            : "Not sure? A common estimate is 95% of your best 20-minute average power."}
        </p>

        <div className={styles.zones}>
          <span className={styles.label}>{zonesLabel}</span>
          <ul aria-label={zonesLabel} className={styles.list}>
            {(newRanges ?? oldRanges ?? zoneRanges(FTP_MIN)).map(({ zone }, index) => {
              const oldRange = oldRanges?.[index];
              const newRange = newRanges?.[index];
              return (
                <li key={zone.id} className={styles.zone}>
                  <ZoneBadge zone={zone} size="small" />
                  <span className={styles.zoneName}>
                    <ZoneName zone={zone} />
                  </span>
                  {oldRange ? (
                    <>
                      <span className={styles.old}>{formatRange(oldRange)}</span>
                      <span className={styles.arrow}>
                        <ArrowRightIcon size={12} />
                        <span className="visually-hidden">becomes</span>
                      </span>
                    </>
                  ) : null}
                  <span className={styles.new}>
                    {newRange ? (
                      `${formatRange(newRange)} W`
                    ) : (
                      <>
                        <span aria-hidden="true">—</span>
                        <span className="visually-hidden">not known yet</span>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <p className={styles.note}>
          {firstTime
            ? "Every watt target in the app is calculated from this number. You can change it at any time in Profile."
            : "Planned workouts that follow your Profile FTP get new watt targets. Workouts with a custom FTP and completed rides stay as they are."}
        </p>

        {failed ? (
          <p role="alert" className={styles.note} data-problem>
            The FTP could not be saved. Try again.
          </p>
        ) : null}

        <div className={styles.buttons}>
          <SecondaryButton onClick={onClose} disabled={saving}>
            {firstTime ? "Not now" : "Cancel"}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={ftp === null || saving}>
            {ftp === null ? "Save" : `Save ${ftp} W`}
          </PrimaryButton>
        </div>
      </form>
    </Sheet>
  );
}
