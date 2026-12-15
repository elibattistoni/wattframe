import { useEffect, useRef } from "react";
import { useEngine } from "../../app/EngineContext";
import type { DevicesState } from "../../platform/devices";
import type { DeviceKind } from "../../platform/engine";
import { BluetoothIcon, CadenceIcon, CloseIcon, HeartIcon, TrainerIcon } from "../../ui/icons";
import { markOf, pillLabel, rideOn, shownKinds, type Mark } from "./deviceStatus";
import { DevicesSheet } from "./DevicesSheet";
import styles from "./DevicePill.module.css";

interface DevicePillProps {
  /** The phone's Bluetooth, followed by the shell (`useBluetooth`); null until read. */
  search: DevicesState | null;
  /** Whether the Devices sheet is open: the Ride ready view's Connect opens it too. */
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** "Manage devices": Profile. Not offered during a ride, when no other view can open. */
  onManage: () => void;
}

/**
 * The device status pill in the top bar of every view, also during a ride, with the Devices
 * sheet it opens (R0.3 slice 9). Bluetooth, the trainer and the heart rate monitor each have
 * an icon, a cadence sensor once one was added. Each state has its own shape, not only a
 * colour: a dot (connected), a stroke through the icon (not connected), a badge with a cross
 * (lost during a ride), the plain icon (connecting). Shown only in a build with real devices
 * (`devices.available`), like Profile's Devices.
 */
export function DevicePill(props: DevicePillProps) {
  const { state } = useEngine();
  return state?.devices.available ? <Pill {...props} /> : null;
}

function Pill({ search, open, onOpen, onClose, onManage }: DevicePillProps) {
  const { state } = useEngine();
  const pillRef = useRef<HTMLButtonElement>(null);

  // A sheet returns the focus to what opened it. The Ride ready view's Connect is gone once
  // the trainer connects: the pill, which shows the result, takes the focus instead.
  const wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    const active = document.activeElement;
    if (closed && (active === null || active === document.body)) pillRef.current?.focus();
  }, [open]);

  if (state === null) return null;
  const bluetooth = search?.bluetooth ?? null;
  const marks = shownKinds(state).map((kind) => ({ kind, mark: markOf(state, kind, bluetooth) }));

  return (
    <>
      <button
        ref={pillRef}
        type="button"
        className={styles.target}
        aria-label={pillLabel(state, bluetooth)}
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        <span
          className={styles.pill}
          // Only a lost trainer stops the ride, so only it turns the border red.
          data-alert={marks.some((m) => m.kind === "trainer" && m.mark === "lost") || undefined}
        >
          <span className={styles.bluetooth}>
            <BluetoothIcon size={18} slashed={bluetooth === "off" || bluetooth === "unavailable"} />
          </span>
          <span className={styles.divider} />
          {marks.map(({ kind, mark }) => (
            <MarkedIcon key={kind} kind={kind} mark={mark} />
          ))}
        </span>
      </button>
      {open ? (
        <DevicesSheet
          state={state}
          search={search}
          onClose={onClose}
          onManage={rideOn(state) ? null : onManage}
        />
      ) : null}
    </>
  );
}

const ICONS = { trainer: TrainerIcon, heart_rate: HeartIcon, cadence: CadenceIcon };

function MarkedIcon({ kind, mark }: { kind: DeviceKind; mark: Mark }) {
  const Icon = ICONS[kind];
  return (
    <span className={styles.device} data-kind={kind} data-mark={mark}>
      <Icon size={20} slashed={mark === "off"} />
      {mark === "connected" ? <span className={styles.dot} /> : null}
      {mark === "lost" ? (
        <span className={styles.lost}>
          <CloseIcon size={9} />
        </span>
      ) : null}
    </span>
  );
}
