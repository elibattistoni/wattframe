import { useState } from "react";
import { useProfile } from "../../app/ProfileContext";
import { formatRange, zoneRanges } from "../../domain/zones";
import { SmallButton } from "../../ui/Button";
import { PencilIcon } from "../../ui/icons";
import { ViewTitle } from "../../ui/ViewTitle";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { EditFtpSheet } from "./EditFtpSheet";
import styles from "./ProfileView.module.css";

/**
 * The Profile view: the rider's FTP and the six zones it gives.
 * The name joins it in the next step; devices and ride settings when riding arrives.
 */
export function ProfileView() {
  const { profile, saveFtp } = useProfile();
  const [editingFtp, setEditingFtp] = useState(false);
  const { ftp } = profile;

  return (
    <div className={styles.view}>
      <ViewTitle>Profile</ViewTitle>

      <section aria-labelledby="profile-ftp" className={styles.section}>
        <div className={styles.ftpRow}>
          <div className={styles.ftp}>
            <h2 id="profile-ftp" className={styles.label}>
              FTP
            </h2>
            {ftp === null ? (
              // Not on the design: the boards always show an FTP.
              <span className={styles.notSet}>Not set</span>
            ) : (
              <span className={styles.number}>
                {ftp}
                <span className={styles.unit}>W</span>
              </span>
            )}
          </div>
          <SmallButton onClick={() => setEditingFtp(true)}>
            <PencilIcon size={14} />
            {ftp === null ? "Set FTP" : "Edit FTP"}
          </SmallButton>
        </div>

        <p className={styles.note}>Your zones and all workout targets are calculated from this.</p>

        {ftp === null ? null : (
          <ul aria-label={`Power zones at ${ftp} W FTP`} className={styles.zones}>
            {zoneRanges(ftp).map((range) => (
              <li key={range.zone.id} className={styles.zone}>
                <ZoneBadge zone={range.zone} />
                <span className={styles.range}>{formatRange(range)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editingFtp ? (
        <EditFtpSheet current={ftp} onSave={saveFtp} onClose={() => setEditingFtp(false)} />
      ) : null}
    </div>
  );
}
