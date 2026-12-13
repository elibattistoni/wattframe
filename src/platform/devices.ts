import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * The search for trainers and sensors over Bluetooth: the native plugin `WattFrameDevices`
 * (`engine/android`, rules in `engine/core`, `devices/DeviceSearch.kt`).
 *
 * Only `startSearch` can open Android's "Nearby devices" dialog, and only the first time:
 * call it from the rider's "Add device" or "Connect your trainer", never at launch or while a
 * workout is edited. A refusal shows `needs_permission` until the rider allows it in Android's
 * settings (`openSettings`); Bluetooth off shows `bluetooth_off` until it is on
 * (`turnOnBluetooth`). While the search is open, either change starts it by itself.
 *
 * Searching only lists devices: connecting to one is the engine's. In a browser there is no
 * Bluetooth: a scripted stand-in (`devicesStandIn.ts`) takes its place, loaded only there.
 * See docs/architecture.md, "Device search".
 */

/** `not_asked`: Android's dialog would show. `refused`: only Android's settings give it now. */
export type NearbyPermission = "granted" | "not_asked" | "refused";
/** `unavailable`: the phone has no Bluetooth Low Energy. */
export type BluetoothState = "on" | "off" | "unavailable";
/**
 * - `idle`: no search; none was asked for, or it was closed (`stopSearch`).
 * - `asking`: Android's permission dialog is open.
 * - `needs_permission`, `bluetooth_off`: waiting for the rider; the search starts by itself
 *   once the permission is given or Bluetooth is on.
 * - `unavailable`: no Bluetooth Low Energy on this phone.
 * - `searching`: scanning, for 30 s.
 * - `finished`: the 30 s are over; what was found stays listed.
 * - `failed`: Android refused to search; `failure` says why.
 */
export type SearchStatus =
  | "idle"
  | "asking"
  | "needs_permission"
  | "bluetooth_off"
  | "unavailable"
  | "searching"
  | "finished"
  | "failed";
export type DeviceKind = "trainer" | "heart_rate" | "cadence";

/** A device found: listed once, however often it advertises. */
export interface FoundDevice {
  /** Its Bluetooth address (`AA:BB:CC:DD:EE:FF`): what a Connect names. */
  id: string;
  /** The name it advertises; null if it gave none. */
  name: string | null;
  /** What it can be, from the services it advertises; never empty. */
  kinds: DeviceKind[];
}

export interface DevicesState {
  /** Higher at every change: a state with a lower version is older. */
  version: number;
  permission: NearbyPermission;
  bluetooth: BluetoothState;
  status: SearchStatus;
  /** Why Android refused to search, when `status` is `failed`; null otherwise. */
  failure: string | null;
  /** In the order found. Empty unless searching or finished. */
  devices: FoundDevice[];
}

export interface DoneAnswer {
  done: boolean;
  state: DevicesState;
}

export interface WattFrameDevicesPlugin {
  getState(): Promise<DevicesState>;
  /**
   * The rider's "Add device". The first time, opens Android's permission dialog and answers
   * once it is answered. Starts again from an empty list if a search had finished or failed.
   */
  startSearch(): Promise<DevicesState>;
  /** The rider closed the search: the radio stops and the list is cleared. */
  stopSearch(): Promise<DevicesState>;
  /**
   * Android's own "turn on Bluetooth" dialog. `done`: Bluetooth is on. Never asked without
   * the permission (`done: false`): a search asks for it first.
   */
  turnOnBluetooth(): Promise<DoneAnswer>;
  /** The app's page in Android's settings, where the rider allows Nearby devices. */
  openSettings(): Promise<DoneAnswer>;
  addListener(
    event: "change",
    listener: (state: DevicesState) => void,
  ): Promise<PluginListenerHandle>;
}

/** The stand-in, made once (see `standIn` in `engine.ts` for why). */
let standIn: Promise<WattFrameDevicesPlugin> | null = null;

export const devices = registerPlugin<WattFrameDevicesPlugin>("WattFrameDevices", {
  web: () => (standIn ??= import("./devicesStandIn").then((module) => new module.DevicesStandIn())),
});

/**
 * Calls [onState] with the search's state: now, at every change, and every time the app
 * comes back to the front (changes sent while the web view was paused are lost). A state
 * older than one already passed on (a lower `version`) is dropped. Returns the function that
 * stops it.
 */
export function followDevices(onState: (state: DevicesState) => void): () => void {
  let following = true;
  let shown = -1;
  const show = (state: DevicesState) => {
    if (!following || state.version < shown) return;
    shown = state.version;
    onState(state);
  };
  const read = () => {
    devices.getState().then(show, () => {
      // The next change or the next return to the front reads it again.
    });
  };
  const handles: Promise<PluginListenerHandle>[] = [devices.addListener("change", show)];
  if (Capacitor.isNativePlatform()) {
    handles.push(
      CapacitorApp.addListener("resume", () => {
        if (following) read();
      }),
    );
  }
  read();
  return () => {
    following = false;
    for (const handle of handles) void handle.then((h) => h.remove());
  };
}
