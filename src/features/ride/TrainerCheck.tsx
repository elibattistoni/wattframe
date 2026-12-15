import type { BluetoothState } from "../../platform/devices";
import type { EngineState } from "../../platform/engine";
import { SmallButton } from "../../ui/Button";
import { BluetoothIcon, TrainerIcon } from "../../ui/icons";
import { standing } from "../devices/deviceTexts";
import styles from "./TrainerCheck.module.css";

/**
 * Whether the trainer lets a ride start, for both tabs of the Ride ready view (R0.3 slice 9).
 * With no real trainer added, rides use the simulated one, which is ready when the app starts.
 *
 * - `usable`: Start works. Also until the state is read: the engine then decides.
 * - `bluetooth_off`, `no_bluetooth`: no real trainer can be reached, whatever the engine last
 *   heard of it: Android may tell it of the lost connection later than it tells the app that
 *   Bluetooth went off.
 * - `no_control`: connected, but it takes no target power, so the engine would refuse the start.
 */
export type TrainerCheck =
  "usable" | "bluetooth_off" | "no_bluetooth" | "connecting" | "not_connected" | "no_control";

export function checkTrainer(
  state: EngineState | null,
  /** The phone's Bluetooth; null until read. The simulated trainer needs none. */
  bluetooth: BluetoothState | null,
): TrainerCheck {
  if (state === null) return "usable";
  const { simulated, trainer } = state.devices;
  if (!simulated && bluetooth === "off") return "bluetooth_off";
  if (!simulated && bluetooth === "unavailable") return "no_bluetooth";
  if (state.trainer === "ready") {
    return !simulated && trainer?.targetPower === false ? "no_control" : "usable";
  }
  if (state.trainer === "reconnecting") return "connecting";
  return trainer !== null && standing(trainer) === "connecting" ? "connecting" : "not_connected";
}

/** The line above Start: what to do now. */
export const START_HINT: Record<TrainerCheck, string> = {
  usable: "Start pedalling first. Resistance builds over 3 seconds.",
  bluetooth_off: "Connect your trainer to start.",
  no_bluetooth: "Connect your trainer to start.",
  connecting: "Waiting for the trainer to connect.",
  not_connected: "Connect your trainer to start.",
  no_control: "Connect another trainer to start.",
};

const NOTICE: Record<Exclude<TrainerCheck, "usable">, { title: string; text: string }> = {
  bluetooth_off: { title: "Bluetooth is off", text: "Turn it on, then connect your trainer." },
  no_bluetooth: {
    title: "This phone has no Bluetooth Low Energy",
    text: "WattFrame can’t reach a trainer from it.",
  },
  connecting: { title: "Connecting to your trainer…", text: "Keep pedalling to keep it awake." },
  not_connected: { title: "Trainer not connected", text: "Pedal to wake it, then connect." },
  no_control: {
    title: "WattFrame can’t control this trainer",
    text: "It doesn’t let an app set its resistance.",
  },
};

interface TrainerNoticeProps {
  state: EngineState | null;
  bluetooth: BluetoothState | null;
  /** "Connect" or "Devices": the Devices sheet. */
  onOpenDevices: () => void;
}

/**
 * Above Start on both tabs: why the trainer keeps the ride from starting, with the way to the
 * Devices sheet; or, while rides use the simulated trainer, that this is a demo. The notice's
 * place is on the page all along, so a screen reader hears it when it comes.
 */
export function TrainerNotice({ state, bluetooth, onOpenDevices }: TrainerNoticeProps) {
  const check = checkTrainer(state, bluetooth);
  const noRadio = check === "bluetooth_off" || check === "no_bluetooth";
  const notice = check === "usable" ? null : NOTICE[check];
  return (
    <>
      <div role="status" className={styles.place}>
        {notice ? (
          <div className={styles.notice}>
            <span className={styles.icon}>
              {noRadio ? (
                <BluetoothIcon size={24} slashed />
              ) : (
                <TrainerIcon size={24} slashed={check !== "connecting"} />
              )}
            </span>
            <p className={styles.texts}>
              <strong className={styles.title}>{notice.title}</strong> {notice.text}
            </p>
            {check === "connecting" ? null : (
              <SmallButton onClick={onOpenDevices}>
                {check === "not_connected" ? "Connect" : "Devices"}
              </SmallButton>
            )}
          </div>
        ) : null}
      </div>
      {state?.devices.simulated ? (
        <p className={styles.demo}>
          <strong>Simulated trainer</strong> · demo ride, made-up values
        </p>
      ) : null}
    </>
  );
}
