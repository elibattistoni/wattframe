import { useEngine } from "../../app/EngineContext";
import type { DevicesState, FoundDevice } from "../../platform/devices";
import type { DeviceKind } from "../../platform/engine";
import { PrimaryButton, SecondaryButton, SmallButton } from "../../ui/Button";
import { BluetoothIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { DeviceIcon, StandingLabel } from "./DeviceParts";
import {
  connectAs,
  deviceName,
  KIND_TITLE,
  rememberedOf,
  standing,
  type Standing,
} from "./deviceTexts";
import { useDeviceCommand } from "./useDeviceCommand";
import { useDeviceSearch } from "./useDeviceSearch";
import styles from "./AddDeviceSheet.module.css";

interface AddDeviceSheetProps {
  onClose: () => void;
}

/**
 * The Add device sheet (R0.3 slice 8): it searches while it is open and lists the trainers and
 * heart rate monitors it finds, each with Connect. It stays open after a Connect, so a trainer
 * and a strap are added in one go. A refused permission sends the rider to Android's settings;
 * Bluetooth off offers Android's own dialog. In either case the search starts by itself once
 * the way is clear (`DeviceSearch`).
 */
export function AddDeviceSheet({ onClose }: AddDeviceSheetProps) {
  const search = useDeviceSearch();
  const command = useDeviceCommand();
  const { state: engineState } = useEngine();
  const devices = engineState?.devices ?? null;
  const state = search.state;

  /** Where a found device stands, if it is the remembered one of its kind. */
  function standingOf(kind: DeviceKind, found: FoundDevice): Standing | null {
    const remembered = devices === null ? null : rememberedOf(devices, kind);
    return remembered !== null && remembered.id === found.id ? standing(remembered) : null;
  }

  const listed = (state?.devices ?? []).flatMap((found) => {
    const kind = connectAs(found);
    return kind === null ? [] : [{ found, kind }];
  });

  return (
    <Sheet
      title="Add device"
      subtitle={state ? SUBTITLES[state.status] : undefined}
      onClose={onClose}
      closeButton
    >
      <p role="status" className={styles.status}>
        {search.broken ? null : statusLine(state, listed.length)}
      </p>

      {search.broken ? (
        <>
          <p className={styles.text}>The search couldn’t start.</p>
          <SecondaryButton onClick={search.again}>Search again</SecondaryButton>
        </>
      ) : state?.status === "needs_permission" ? (
        <>
          <Note title="WattFrame can’t look for your trainer">
            Android needs your permission for “Nearby devices” before an app can find and connect to
            Bluetooth devices. WattFrame uses it only for your trainer and sensors.
          </Note>
          <PrimaryButton onClick={search.openSettings}>Open Android settings</PrimaryButton>
          <SecondaryButton onClick={onClose}>Not now</SecondaryButton>
          <p className={styles.hint}>In settings: Permissions › Nearby devices › Allow.</p>
        </>
      ) : state?.status === "bluetooth_off" ? (
        <>
          <Note title="Bluetooth is switched off on this phone">
            WattFrame needs it to reach your trainer and sensors.
          </Note>
          <PrimaryButton onClick={search.turnOnBluetooth}>Turn on Bluetooth</PrimaryButton>
          <p className={styles.hint}>Android asks you to confirm.</p>
        </>
      ) : state?.status === "unavailable" ? (
        <Note title="This phone has no Bluetooth Low Energy">
          WattFrame can’t reach a trainer from it. You can still build workouts.
        </Note>
      ) : state?.status === "failed" ? (
        <>
          <p className={styles.text}>
            Android couldn’t search for devices{state.failure ? ` (${state.failure})` : ""}.
          </p>
          <SecondaryButton onClick={search.again}>Search again</SecondaryButton>
        </>
      ) : (
        <>
          {listed.length === 0 ? null : (
            <ul aria-label="Devices found" className={styles.list}>
              {listed.map(({ found, kind }) => {
                const name = deviceName(kind, found);
                const now = standingOf(kind, found);
                return (
                  <li key={found.id} className={styles.row}>
                    <DeviceIcon kind={kind} />
                    <span className={styles.texts}>
                      <strong className={styles.name}>{name}</strong>
                      <span className={styles.detail}>{KIND_TITLE[kind]}</span>
                    </span>
                    {now === null || now === "not_connected" ? (
                      <SmallButton
                        label={`Connect ${name}`}
                        held={command.busy}
                        onClick={() => {
                          if (!command.busy) void command.connect(kind, found);
                        }}
                      >
                        Connect
                      </SmallButton>
                    ) : (
                      <StandingLabel standing={now} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {command.problem ? (
            <p role="alert" className={styles.problem}>
              {command.problem}
            </p>
          ) : null}
          {state?.status === "finished" ? (
            <SecondaryButton onClick={search.again}>Search again</SecondaryButton>
          ) : null}
          <p className={styles.hint}>
            Don’t see your device? Pedal or put the strap on to wake it, and close other apps that
            may be connected to it.
          </p>
        </>
      )}
    </Sheet>
  );
}

/** The line under the title, as the design writes it for the states it draws. */
const SUBTITLES: Partial<Record<DevicesState["status"], string>> = {
  needs_permission: "Permission needed",
  bluetooth_off: "Bluetooth is off",
};

/** What the search is doing, announced as it changes. */
function statusLine(state: DevicesState | null, found: number): string | null {
  if (state === null) return "Starting the search…";
  switch (state.status) {
    case "idle":
      return "Starting the search…";
    case "asking":
      return "Waiting for your answer to Android…";
    case "searching":
      return found === 0 ? "Searching nearby…" : `Searching nearby… ${found} found`;
    case "finished":
      return found === 1 ? "Search finished · 1 found" : `Search finished · ${found} found`;
    default:
      return null;
  }
}

function Note({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={styles.note}>
      <span className={styles.noteIcon}>
        <BluetoothIcon />
      </span>
      <p className={styles.noteText}>
        <strong className={styles.noteTitle}>{title}</strong> {children}
      </p>
    </div>
  );
}
