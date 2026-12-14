import { useEffect, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import type { DeviceKind, Devices } from "../../platform/engine";
import { SmallButton } from "../../ui/Button";
import { ChevronRightIcon, PlusIcon } from "../../ui/icons";
import { AddDeviceSheet } from "./AddDeviceSheet";
import { DeviceDetailsSheet } from "./DeviceDetailsSheet";
import { DeviceIcon, focusWasLost, StandingLabel } from "./DeviceParts";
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
};

/**
 * Profile's Devices (R0.3 slice 8): one row per kind the rider can connect. A device that is
 * connected or connecting opens Device details; one that is not shows Connect (its name still
 * opens Device details, where it can be forgotten); a kind never added shows Add, which opens
 * the Add device sheet. Shown only in a build with real devices (`devices.available`). The
 * cadence sensor's row comes with the second WF-21 PR (Elisa, 14 Dec 2026).
 */
export function DevicesSection() {
  const { state } = useEngine();
  const devices = state?.devices ?? null;
  const [adding, setAdding] = useState(false);
  const [details, setDetails] = useState<DeviceKind | null>(null);
  const command = useDeviceCommand();

  if (devices === null || !devices.available) return null;
  const detailsDevice = details === null ? null : rememberedOf(devices, details);
  const trainerReady = devices.trainer !== null && devices.trainer.state === "ready";

  return (
    <section aria-labelledby="profile-devices" className={styles.section}>
      <div className={styles.head}>
        <h2 id="profile-devices" className={styles.label}>
          Devices
        </h2>
        <SmallButton onClick={() => setAdding(true)}>
          <PlusIcon size={14} />
          Add device
        </SmallButton>
      </div>

      <ul className={styles.rows}>
        {CONNECTABLE.map((kind) => (
          <li key={kind}>
            <Row
              kind={kind}
              devices={devices}
              busy={command.busy}
              onAdd={() => setAdding(true)}
              onDetails={() => setDetails(kind)}
              onConnect={() => {
                if (!command.busy) void command.connect(kind);
              }}
            />
            {/* On the page all along, so a failure is announced when it appears. */}
            <p role="status" className={styles.rowProblem}>
              {failureOf(devices, kind)}
            </p>
          </li>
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

function Row({ kind, devices, busy, onAdd, onDetails, onConnect }: RowProps) {
  const device = rememberedOf(devices, kind);
  const now = device === null ? null : standing(device);
  // Connect goes once the device is connecting: if it had the focus, the row that takes its
  // place gets it, so the focus is not lost.
  const pressed = useRef(false);
  const details = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (now === null || now === "not_connected" || !pressed.current) return;
    pressed.current = false;
    if (focusWasLost()) details.current?.focus();
  }, [now]);

  if (device === null || now === null) {
    return (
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
    );
  }

  const name = deviceName(kind, device);
  if (now !== "not_connected") {
    return (
      <button
        ref={details}
        type="button"
        className={`${styles.row} ${styles.open}`}
        onClick={onDetails}
      >
        <DeviceIcon kind={kind} />
        <span className={styles.texts}>
          <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
          <span className={styles.detail}>{name}</span>
        </span>{" "}
        <StandingLabel standing={now} />
        <span className={styles.chevron}>
          <ChevronRightIcon size={18} />
        </span>
      </button>
    );
  }

  return (
    <div className={styles.row}>
      <button
        ref={details}
        type="button"
        className={`${styles.open} ${styles.part}`}
        onClick={onDetails}
      >
        <DeviceIcon kind={kind} />
        <span className={styles.texts}>
          <strong className={styles.title}>{KIND_TITLE[kind]}</strong>{" "}
          <span className={styles.detail}>{name} · not connected</span>
        </span>
      </button>
      <SmallButton
        label={`Connect ${name}`}
        held={busy}
        onClick={() => {
          if (busy) return;
          pressed.current = true;
          onConnect();
        }}
      >
        Connect
      </SmallButton>
    </div>
  );
}
