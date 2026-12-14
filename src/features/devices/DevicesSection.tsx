import { useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import type { DeviceKind, Devices } from "../../platform/engine";
import { SmallButton } from "../../ui/Button";
import { ChevronRightIcon, PlusIcon } from "../../ui/icons";
import { AddDeviceSheet } from "./AddDeviceSheet";
import { DeviceDetailsSheet } from "./DeviceDetailsSheet";
import { DeviceIcon, StandingLabel, useRowFocus } from "./DeviceParts";
import {
  CONNECTABLE,
  deviceName,
  KIND_TITLE,
  problemText,
  rememberedOf,
  standing,
} from "./deviceTexts";
import { useDeviceCommand } from "./useDeviceCommand";
import styles from "./DevicesSection.module.css";

/** What a kind's row says when nothing of it was added. */
const NOT_ADDED: Record<DeviceKind, string> = {
  // Not the design's "needed to ride": in a build with real devices, rides use the simulated
  // trainer until a real one is added (slice 7).
  trainer: "Not added · rides use the simulated trainer",
  heart_rate: "Not added · optional",
  cadence: "Not added · optional, for a trainer without cadence",
};

/**
 * Profile's Devices (R0.3 slice 8): one row per kind the rider can connect. A device that is
 * connected or connecting opens Device details; one that is not shows Connect (its name still
 * opens Device details, where it can be forgotten); a kind never added shows Add, which opens
 * the Add device sheet. Shown only in a build with real devices (`devices.available`).
 */
export function DevicesSection() {
  const { state } = useEngine();
  const devices = state?.devices ?? null;
  const [adding, setAdding] = useState(false);
  const [details, setDetails] = useState<DeviceKind | null>(null);
  const command = useDeviceCommand();

  if (devices === null || !devices.available) return null;
  const detailsDevice = details === null ? null : rememberedOf(devices, details);
  // Its device is gone (forgotten): Device details closes, and adding one again opens nothing.
  if (details !== null && detailsDevice === null) setDetails(null);

  // A sheet opens with no problem left from an earlier command elsewhere.
  const openAdd = () => {
    command.clearProblem();
    setAdding(true);
  };
  const openDetails = (kind: DeviceKind) => {
    command.clearProblem();
    setDetails(kind);
  };
  const trainerReady = devices.trainer !== null && devices.trainer.state === "ready";

  return (
    <section aria-labelledby="profile-devices" className={styles.section}>
      <div className={styles.head}>
        <h2 id="profile-devices" className={styles.label}>
          Devices
        </h2>
        <SmallButton onClick={openAdd}>
          <PlusIcon size={14} />
          Add device
        </SmallButton>
      </div>

      <ul className={styles.rows}>
        {CONNECTABLE.map((kind) => (
          <Row
            key={kind}
            kind={kind}
            devices={devices}
            busy={command.busy}
            onAdd={openAdd}
            onDetails={() => openDetails(kind)}
            onConnect={() => {
              if (!command.busy) void command.connect(kind);
            }}
          />
        ))}
      </ul>

      {/* While a sheet is open, the sheet tells it: the command is shared. */}
      {command.problem && !adding && details === null ? (
        <p role="alert" className={styles.problem}>
          {command.problem}
        </p>
      ) : null}
      {devices.trainer !== null && !trainerReady ? (
        <p className={styles.note}>
          You need a trainer to ride. You can build workouts without one.
        </p>
      ) : null}

      {adding ? <AddDeviceSheet command={command} onClose={() => setAdding(false)} /> : null}
      {details !== null && detailsDevice !== null ? (
        <DeviceDetailsSheet
          kind={details}
          device={detailsDevice}
          devices={devices}
          onClose={() => setDetails(null)}
          command={command}
        />
      ) : null}
    </section>
  );
}

interface RowProps {
  kind: DeviceKind;
  devices: Devices;
  busy: boolean;
  onAdd: () => void;
  onDetails: () => void;
  onConnect: () => void;
}

/** Why the remembered device of [kind] is not connected, if its last attempt failed. */
function failureOf(devices: Devices, kind: DeviceKind): string | null {
  const device = rememberedOf(devices, kind);
  if (device === null || standing(device) !== "not_connected") return null;
  return problemText(device.problem);
}

/**
 * One kind's row, in its list item, with the reason its last connection failed under it. The
 * focus follows Connect and the row button that takes its place while connecting
 * (`useRowFocus`).
 */
function Row({ kind, devices, busy, onAdd, onDetails, onConnect }: RowProps) {
  const device = rememberedOf(devices, kind);
  const now = device === null ? null : standing(device);
  const connectRef = useRef<HTMLButtonElement>(null);
  const detailsRef = useRef<HTMLButtonElement>(null);
  const focus = useRowFocus<HTMLLIElement>(now, () => connectRef.current ?? detailsRef.current);

  return (
    <li {...focus}>
      {device === null || now === null ? (
        <div className={styles.row}>
          <DeviceIcon kind={kind} />
          <span className={styles.texts}>
            <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
            <span className={styles.detail}>{NOT_ADDED[kind]}</span>
          </span>
          <SmallButton label={`Add ${KIND_TITLE[kind].toLowerCase()}`} onClick={onAdd}>
            Add
          </SmallButton>
        </div>
      ) : now !== "not_connected" ? (
        <button
          ref={detailsRef}
          type="button"
          className={`${styles.row} ${styles.open}`}
          onClick={onDetails}
        >
          <DeviceIcon kind={kind} />
          <span className={styles.texts}>
            <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
            <span className={styles.detail}>{deviceName(kind, device)}</span>
          </span>{" "}
          <StandingLabel standing={now} />
          <span className={styles.chevron}>
            <ChevronRightIcon size={18} />
          </span>
        </button>
      ) : (
        <div className={styles.row}>
          <button
            ref={detailsRef}
            type="button"
            className={`${styles.open} ${styles.part}`}
            onClick={onDetails}
          >
            <DeviceIcon kind={kind} />
            <span className={styles.texts}>
              <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
              <span className={styles.detail}>{deviceName(kind, device)} · not connected</span>
            </span>
          </button>
          <SmallButton
            ref={connectRef}
            label={`Connect ${deviceName(kind, device)}`}
            held={busy}
            onClick={onConnect}
          >
            Connect
          </SmallButton>
        </div>
      )}
      {/* On the page all along, so a failure is announced when it appears. */}
      <p role="status" className={styles.rowProblem}>
        {failureOf(devices, kind)}
      </p>
    </li>
  );
}
