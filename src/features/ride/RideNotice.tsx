import type { BluetoothState } from "../../platform/devices";
import type { EngineState } from "../../platform/engine";
import { CheckIcon, HeartIcon } from "../../ui/icons";
import { trainerAway } from "../devices/deviceStatus";
import { InfoIcon, WarningIcon } from "./rideIcons";
import { rideTime } from "./rideTexts";
import styles from "./RideNotice.module.css";

interface NoticeProps {
  state: EngineState;
  /** The phone's Bluetooth; null until read. */
  bluetooth: BluetoothState | null;
}

/**
 * Why a ride is on hold, above the power in both modes (Android boards 18 and 20, and Ride v1
 * board 6). A trainer that is away comes first, whatever put the ride on hold: without it
 * Resume does nothing. An interruption, a trainer that is back and one that refuses control
 * each read differently.
 */
export function HoldNotice({ state, bluetooth }: NoticeProps) {
  const at = rideTime(state);
  if (trainerAway(state, bluetooth)) {
    return <TrainerLostNotice state={state} bluetooth={bluetooth} pausedAt={at} />;
  }
  switch (state.holdReason) {
    case "interrupted":
      return (
        <Notice
          icon={<InfoIcon />}
          title={`Ride paused at ${at}`}
          text="WattFrame was interrupted · Resume when you are ready"
        />
      );
    case "control_unavailable":
      return (
        <Notice
          alert
          icon={<WarningIcon />}
          title="Trainer control unavailable"
          text="Close other apps that use the trainer, then Resume"
        />
      );
    case "trainer_silent":
      return (
        <Notice
          alert
          icon={<WarningIcon />}
          title="The trainer stopped sending data"
          text={`Paused at ${at} · Resume when it sends again`}
        />
      );
    default:
      return (
        <Notice
          icon={<CheckIcon size={20} />}
          tone="positive"
          title="Trainer reconnected"
          text={`Paused at ${at} · Resume when you are ready`}
        />
      );
  }
}

/**
 * The trainer is away: on the hold notice with the time, and on the Paused sheet, which shows
 * the time itself. It says "reconnecting" only while the engine tries.
 */
export function TrainerLostNotice({
  state,
  bluetooth,
  pausedAt,
}: NoticeProps & { pausedAt?: string }) {
  const now =
    bluetooth === "off"
      ? "Bluetooth is off"
      : state.trainer === "reconnecting"
        ? "reconnecting…"
        : "connect it again in Devices";
  return (
    <Notice
      alert
      icon={<WarningIcon />}
      title="Trainer connection lost"
      text={pausedAt ? `Paused at ${pausedAt} · ${now}` : now[0]?.toUpperCase() + now.slice(1)}
    />
  );
}

/** The heart rate monitor was lost: nothing stops, so it is not an alert (Android board 18). */
export function StrapNotice({ bluetooth }: { bluetooth: BluetoothState | null }) {
  return (
    <Notice
      quiet
      icon={<HeartIcon size={20} slashed />}
      tone="danger"
      title="Heart rate monitor disconnected"
      text={`The ride continues. ${bluetooth === "off" ? "Bluetooth is off" : "Reconnecting…"}`}
    />
  );
}

interface NoticeParts {
  icon: React.ReactNode;
  title: string;
  text: string;
  /** Red, and said at once: the ride needs the rider. */
  alert?: boolean;
  /** Its place on the page is a live region already. */
  quiet?: boolean;
  /** The icon's colour; an alert's is red. */
  tone?: "positive" | "danger";
}

function Notice({ icon, title, text, alert = false, quiet = false, tone }: NoticeParts) {
  const colour = alert ? "danger" : tone;
  return (
    <div
      role={quiet ? undefined : alert ? "alert" : "status"}
      className={alert ? `${styles.notice} ${styles.alert}` : styles.notice}
    >
      <span className={colour ? `${styles.icon} ${styles[colour]}` : styles.icon}>{icon}</span>
      <span className={styles.text}>
        <strong>{title}</strong>
        <span>{text}</span>
      </span>
    </div>
  );
}
