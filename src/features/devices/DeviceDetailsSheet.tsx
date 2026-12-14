import type { DeviceKind, Devices, RememberedDevice } from "../../platform/engine";
import { SecondaryButton } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { StandingLabel } from "./DeviceParts";
import { deviceName, KIND_TITLE, problemText, sensorUse, standing } from "./deviceTexts";
import type { DeviceCommand } from "./useDeviceCommand";
import styles from "./DeviceDetailsSheet.module.css";

interface DeviceDetailsSheetProps {
  kind: DeviceKind;
  /** The remembered device of [kind], as the engine has it now. */
  device: RememberedDevice;
  /** All the devices: whether a cadence sensor's cadence is used depends on the trainer. */
  devices: Devices;
  onClose: () => void;
  /** Profile's commands, so one runs at a time across Profile and its sheets. */
  command: DeviceCommand;
}

/** Until the trainer is connected, what it can do is not known: it is read on each connection. */
const NOT_KNOWN = "Known once connected";

/**
 * Device details (R0.3 slice 8): what the remembered device is and does, with Connect or
 * Disconnect, and Forget device. Once forgotten the device is gone, and Profile closes the sheet. The design’s
 * "Signal" and "Last data" are left out: the engine has neither (Elisa, 14 Dec 2026).
 */
export function DeviceDetailsSheet({
  kind,
  device,
  devices,
  onClose,
  command,
}: DeviceDetailsSheetProps) {
  const now = standing(device);
  const problem = now === "connected" ? null : problemText(device.problem);

  const facts: [string, string][] =
    kind === "trainer"
      ? [
          [
            "Sends",
            device.sendsCadence === null
              ? NOT_KNOWN
              : device.sendsCadence
                ? "Power, cadence"
                : "Power",
          ],
          [
            "Resistance control (ERG)",
            device.targetPower === null ? NOT_KNOWN : device.targetPower ? "Yes" : "No",
          ],
        ]
      : kind === "heart_rate"
        ? [["Sends", "Heart rate"]]
        : [
            ["Sends", "Cadence"],
            ["Used for the ride", sensorUse(devices)],
          ];

  const act = (action: () => Promise<boolean>) => {
    if (!command.busy) void action();
  };

  return (
    <Sheet
      title={deviceName(kind, device)}
      subtitle={KIND_TITLE[kind]}
      onClose={onClose}
      closeButton
    >
      <p role="status" className={styles.standing}>
        <StandingLabel standing={now} />
      </p>

      <dl className={styles.facts}>
        {facts.map(([label, value]) => (
          <div key={label} className={styles.fact}>
            <dt className={styles.label}>{label}</dt>
            <dd className={styles.value}>{value}</dd>
          </div>
        ))}
      </dl>

      {problem ? <p className={styles.note}>{problem}</p> : null}
      {command.problem ? (
        <p role="alert" className={styles.problem}>
          {command.problem}
        </p>
      ) : null}

      <div className={styles.actions}>
        {now === "not_connected" ? (
          <SecondaryButton held={command.busy} onClick={() => act(() => command.connect(kind))}>
            Connect
          </SecondaryButton>
        ) : (
          <SecondaryButton held={command.busy} onClick={() => act(() => command.disconnect(kind))}>
            Disconnect
          </SecondaryButton>
        )}
        <SecondaryButton
          dangerText
          held={command.busy}
          onClick={() => act(() => command.forget(kind))}
        >
          Forget device
        </SecondaryButton>
      </div>
    </Sheet>
  );
}
