import type { EngineState } from "../../platform/engine";
import { SmallButton } from "../../ui/Button";
import { TrainerIcon } from "../../ui/icons";
import { standing } from "../devices/deviceTexts";
import styles from "./TrainerCheck.module.css";

/**
 * Whether the trainer lets a ride start, for both tabs of the Ride ready view (R0.3 slice 9).
 * With no real trainer added, rides use the simulated one, which is ready when the app starts.
 *
 * - `usable`: Start works. Also until the state is read: the engine then decides.
 * - `no_control`: connected, but it takes no target power, so the engine would refuse the start.
 */
export type TrainerCheck = "usable" | "connecting" | "not_connected" | "no_control";

export function checkTrainer(state: EngineState | null): TrainerCheck {
  if (state === null) return "usable";
  const { simulated, trainer } = state.devices;
  if (state.trainer === "ready") {
    return !simulated && trainer?.targetPower === false ? "no_control" : "usable";
  }
  if (state.trainer === "reconnecting") return "connecting";
  return trainer !== null && standing(trainer) === "connecting" ? "connecting" : "not_connected";
}

/** The line above Start: what to do now. */
export const START_HINT: Record<TrainerCheck, string> = {
  usable: "Start pedalling first. Resistance builds over 3 seconds.",
  connecting: "Waiting for the trainer to connect.",
  not_connected: "Connect your trainer to start.",
  no_control: "Connect another trainer to start.",
};

const NOTICE: Record<Exclude<TrainerCheck, "usable">, { title: string; text: string }> = {
  connecting: { title: "Connecting to your trainer…", text: "Keep pedalling to keep it awake." },
  not_connected: { title: "Trainer not connected", text: "Pedal to wake it, then connect." },
  no_control: {
    title: "WattFrame can’t control this trainer",
    text: "It doesn’t let an app set its resistance.",
  },
};

interface TrainerNoticeProps {
  state: EngineState | null;
  /** "Connect": the Devices sheet. */
  onOpenDevices: () => void;
}

/**
 * Above Start on both tabs: why the trainer keeps the ride from starting, with the way to the
 * Devices sheet; or, while rides use the simulated trainer, that this is a demo. The notice's
 * place is on the page all along, so a screen reader hears it when it comes.
 */
export function TrainerNotice({ state, onOpenDevices }: TrainerNoticeProps) {
  const check = checkTrainer(state);
  const notice = check === "usable" ? null : NOTICE[check];
  return (
    <>
      <div role="status" className={styles.place}>
        {notice ? (
          <div className={styles.notice}>
            <span className={styles.icon}>
              <TrainerIcon size={24} slashed={check !== "connecting"} />
            </span>
            <p className={styles.texts}>
              <strong className={styles.title}>{notice.title}</strong> {notice.text}
            </p>
            {check === "connecting" ? null : (
              <SmallButton onClick={onOpenDevices}>
                {check === "no_control" ? "Devices" : "Connect"}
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
