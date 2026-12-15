import { useRef, useState } from "react";
import { devices as phone, type DevicesState } from "../../platform/devices";
import type { DeviceKind, EngineState } from "../../platform/engine";
import { PrimaryButton, SecondaryButton, SmallButton } from "../../ui/Button";
import { ChevronRightIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { BluetoothNote, DeviceIcon, StandingLabel, useRowFocus } from "./DeviceParts";
import { markOf, rideOn, shownKinds } from "./deviceStatus";
import {
  BLUETOOTH_FAILED,
  deviceName,
  KIND_TITLE,
  NOT_ADDED,
  problemText,
  rememberedOf,
  standing,
} from "./deviceTexts";
import { useDeviceCommand, type DeviceCommand } from "./useDeviceCommand";
import styles from "./DevicesSheet.module.css";

interface DevicesSheetProps {
  state: EngineState;
  /** The phone's Bluetooth and the Nearby devices permission; null until read. */
  search: DevicesState | null;
  onClose: () => void;
  /** "Manage devices"; null during a ride, when Profile cannot open. */
  onManage: (() => void) | null;
}

/**
 * The Devices sheet of the status pill (R0.3 slice 9, Android v1 boards 10 and 16): where each
 * device stands, over whatever view is open. A device added before has Connect; devices are
 * added in Profile. Only the rider connects (slice 7), so turning Bluetooth on connects
 * nothing: Connect shows up in its place, not the "devices reconnect by themselves" of board 16.
 */
export function DevicesSheet({ state, search, onClose, onManage }: DevicesSheetProps) {
  const command = useDeviceCommand();
  const [turnOnProblem, setTurnOnProblem] = useState<string | null>(null);
  const bluetooth = search?.bluetooth ?? null;
  const off = bluetooth === "off";
  const kinds = shownKinds(state);

  // Turn on Bluetooth is gone once it is on, and Manage devices once a ride starts: the focus
  // goes to the first Connect, else to Manage devices, else to the sheet itself.
  const rowsRef = useRef<HTMLUListElement>(null);
  const manageRef = useRef<HTMLDivElement>(null);
  const focus = useRowFocus<HTMLDivElement>(
    `${off} ${onManage === null}`,
    () =>
      rowsRef.current?.querySelector("button") ??
      manageRef.current?.querySelector("button") ??
      rowsRef.current?.closest<HTMLElement>("section") ??
      null,
  );

  function turnOn() {
    setTurnOnProblem(null);
    // What changes comes through the state the pill follows; a refusal in Android's dialog is
    // the rider's answer, not a failure.
    phone.turnOnBluetooth().catch(() => setTurnOnProblem(BLUETOOTH_FAILED));
  }

  const manage = (
    <>
      Manage devices
      <ChevronRightIcon size={18} />
    </>
  );

  return (
    <Sheet
      title="Devices"
      subtitle={bluetooth === null ? undefined : SUBTITLES[bluetooth]}
      onClose={onClose}
      closeButton
    >
      <div className={styles.body} {...focus}>
        {off ? (
          <>
            <BluetoothNote title="Bluetooth is switched off on this phone">
              WattFrame needs it to reach your trainer and sensors.
            </BluetoothNote>
            {search?.permission === "granted" ? (
              <>
                <PrimaryButton onClick={turnOn}>Turn on Bluetooth</PrimaryButton>
                <p role="alert" className={styles.problem}>
                  {turnOnProblem}
                </p>
                <p className={styles.hint}>
                  Android asks you to confirm. Then connect your devices here.
                </p>
              </>
            ) : (
              // Android lets an app ask for Bluetooth only with Nearby devices allowed, and
              // this sheet never asks for that.
              <p className={styles.hint}>Turn it on in Quick Settings.</p>
            )}
          </>
        ) : null}

        <ul ref={rowsRef} className={styles.rows}>
          {kinds.map((kind) => (
            <Row key={kind} kind={kind} state={state} bluetooth={bluetooth} command={command} />
          ))}
        </ul>
        {command.problem ? (
          <p role="alert" className={styles.problem}>
            {command.problem}
          </p>
        ) : null}
        <p className={styles.hint}>
          {state.devices.cadence === null
            ? "A cadence sensor appears here once you add one. "
            : null}
          {rideOn(state)
            ? "You can add devices in Profile after the ride."
            : "Devices are added in Profile."}
        </p>
        {onManage === null ? null : (
          <div ref={manageRef} className={styles.manage}>
            {off ? (
              <SecondaryButton onClick={onManage}>{manage}</SecondaryButton>
            ) : (
              <PrimaryButton onClick={onManage}>{manage}</PrimaryButton>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

const SUBTITLES: Record<DevicesState["bluetooth"], string> = {
  on: "Bluetooth is on",
  off: "Bluetooth is off",
  unavailable: "This phone has no Bluetooth Low Energy",
};

interface RowProps {
  kind: DeviceKind;
  state: EngineState;
  bluetooth: DevicesState["bluetooth"] | null;
  command: DeviceCommand;
}

/**
 * One kind's card. Connect is there for a device added before that is not connected and not
 * being tried, with Bluetooth on; also during a ride, for one the engine gave up on.
 */
function Row({ kind, state, bluetooth, command }: RowProps) {
  const device = rememberedOf(state.devices, kind);
  const mark = markOf(state, kind, bluetooth);
  const idle = device !== null && standing(device) === "not_connected";
  const canConnect = idle && (bluetooth === "on" || bluetooth === null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const standingRef = useRef<HTMLSpanElement>(null);
  const focus = useRowFocus<HTMLLIElement>(
    `${mark} ${canConnect}`,
    () => connectRef.current ?? standingRef.current,
  );
  const lost = mark === "lost";

  return (
    <li className={styles.row} {...focus}>
      <DeviceIcon kind={kind} />
      <span className={styles.texts}>
        <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
        <span className={styles.detail}>
          {device === null ? NOT_ADDED[kind] : deviceName(kind, device)}
          {canConnect ? (lost ? " · connection lost" : " · not connected") : null}
        </span>
        {/* On the page all along, so a failure is announced when it appears. */}
        <span role="status" className={styles.rowProblem}>
          {canConnect && !lost ? problemText(device.problem) : null}
        </span>
      </span>
      {device === null ? null : canConnect ? (
        <SmallButton
          ref={connectRef}
          label={`Connect ${deviceName(kind, device)}`}
          held={command.busy}
          onClick={() => {
            if (!command.busy) void command.connect(kind);
          }}
        >
          Connect
        </SmallButton>
      ) : (
        // It takes Connect's focus, and says the outcome as it changes: "KICKR CORE Connected".
        <span ref={standingRef} role="status" tabIndex={-1} className={styles.standing}>
          <span className="visually-hidden">{deviceName(kind, device)} </span>
          {lost ? (
            <span className={styles.lost}>Connection lost</span>
          ) : (
            <StandingLabel standing={mark === "off" ? "not_connected" : mark} />
          )}
        </span>
      )}
    </li>
  );
}
