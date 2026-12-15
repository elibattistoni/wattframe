import { useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { MAX_RIDE_METRICS, shownRideMetrics } from "../../domain/rideMetrics";
import { characters } from "../../domain/characters";
import { formatRange, zoneRanges } from "../../domain/zones";
import { SmallButton } from "../../ui/Button";
import { OptionRow } from "../../ui/OptionRow";
import { alerts } from "../../platform/alertSound";
import { AlertIcon, BellIcon, PencilIcon, ProfileIcon, SlidersIcon } from "../../ui/icons";
import { SwitchRow } from "../../ui/SwitchRow";
import { ViewTitle } from "../../ui/ViewTitle";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { cadenceUnavailable } from "../devices/deviceStatus";
import { DevicesSection } from "../devices/DevicesSection";
import { showsAlertsOff } from "../ride/rideAlerts";
import { ShownWhileRidingSheet } from "../ride/ShownWhileRidingSheet";
import { useNotifications } from "../ride/useNotifications";
import { EditFtpSheet } from "./EditFtpSheet";
import { EditNameSheet } from "./EditNameSheet";
import styles from "./ProfileView.module.css";

/**
 * The Profile view: the rider's name, the FTP and the six zones it gives.
 * Devices (R0.3 slice 8, in builds with real devices) adds, connects and forgets the trainer
 * and the heart rate monitor. "While riding" opens the sheet that chooses the values shown on
 * the Ride view, and turns the block change alerts on or off. When alerts over other apps
 * cannot reach the rider (notifications blocked or off, in a build with real devices: R0.3
 * slice 11), it says so and opens Android's settings (board 23, "Notifications blocked").
 */
export function ProfileView() {
  const { profile, saveFtp, saveName } = useProfile();
  const [editingFtp, setEditingFtp] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [choosingMetrics, setChoosingMetrics] = useState(false);
  const { settings, setBlockAlerts } = useRideSettings();
  const { ftp, name } = profile;
  const { state } = useEngine();
  // As the sheet counts them: a Cadence nothing measures takes no place.
  const noCadence = cadenceUnavailable(state);
  const freeCount = shownRideMetrics(settings.metrics, noCadence).length;
  const planCount = shownRideMetrics(settings.planMetrics, noCadence).length;
  const { notifications, refresh } = useNotifications();
  // Only where rides can run in the background: a build with real devices.
  const alertsOff =
    state?.devices.available === true &&
    notifications !== null &&
    showsAlertsOff(notifications, settings.rideAlertsAsked);

  function openSettings() {
    alerts.openNotificationSettings().then(refresh, () => undefined);
  }

  return (
    <div className={styles.view}>
      <ViewTitle>Profile</ViewTitle>

      <section aria-label="Name" className={styles.nameRow}>
        <span className={styles.avatar} aria-hidden="true">
          {name === null ? <ProfileIcon size={20} /> : characters(name)[0]?.toUpperCase()}
        </span>
        {name === null ? (
          // Not on the design: the boards always show a name.
          <p className={styles.noName}>No name yet</p>
        ) : (
          <p className={styles.name}>{name}</p>
        )}
        <SmallButton onClick={() => setEditingName(true)}>
          {name === null ? "Add name" : "Edit name"}
        </SmallButton>
      </section>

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

      <DevicesSection />

      <section aria-labelledby="profile-riding" className={styles.section}>
        <h2 id="profile-riding" className={styles.label}>
          While riding
        </h2>
        <OptionRow
          icon={<SlidersIcon size={20} />}
          title="Shown while riding"
          detail={`Free ride ${freeCount} of ${MAX_RIDE_METRICS} · planned ride ${planCount} of ${MAX_RIDE_METRICS}`}
          onClick={() => setChoosingMetrics(true)}
        />
        {/* The notification over other apps joins this switch in R0.3 slice 13. */}
        <SwitchRow
          icon={<BellIcon size={20} />}
          title="Block change alerts"
          detail={
            alertsOff
              ? "In the app only: sound and screen edge"
              : "Sound and screen edge 5 s before"
          }
          on={settings.blockAlerts}
          onChange={setBlockAlerts}
        />
        {alertsOff ? (
          <>
            <div className={styles.alertsOff}>
              <span className={styles.alertsIcon}>
                <AlertIcon size={20} />
              </span>
              <span>
                <strong className={styles.alertsTitle}>Alerts over other apps are off</strong>{" "}
                <span className={styles.alertsDetail}>
                  Notifications are blocked in Android settings
                </span>
              </span>
              <SmallButton onClick={openSettings}>Open settings</SmallButton>
            </div>
            {/* Not on the design: what blocked notifications silence (WF-25, 13 Dec 2026). */}
            <p className={styles.note}>
              While another app is on screen nothing alerts you, not even a lost trainer. Your ride
              is still recorded.
            </p>
          </>
        ) : null}
      </section>

      {choosingMetrics ? <ShownWhileRidingSheet onClose={() => setChoosingMetrics(false)} /> : null}
      {editingFtp ? (
        <EditFtpSheet current={ftp} onSave={saveFtp} onClose={() => setEditingFtp(false)} />
      ) : null}
      {editingName ? (
        <EditNameSheet current={name} onSave={saveName} onClose={() => setEditingName(false)} />
      ) : null}
    </div>
  );
}
