import type { BluetoothState } from "../../platform/devices";
import type { DeviceKind, EngineState } from "../../platform/engine";
import { KIND_TITLE, rememberedOf, standing } from "./deviceTexts";

/**
 * What the device status pill and its Devices sheet say (R0.3 slice 9), from the engine's
 * state and the phone's Bluetooth.
 */

/**
 * Where a device stands on the pill. `lost` exists only during a ride and is the only red one;
 * outside a ride a device that went is `off`, like one never added.
 */
export type Mark = "connected" | "connecting" | "off" | "lost";

/** True while a ride exists: running, paused or on hold. */
export const rideOn = (state: EngineState) => state.state !== "none";

export function markOf(
  state: EngineState,
  kind: DeviceKind,
  /** Null until it is read: the devices are then shown as the engine has them. */
  bluetooth: BluetoothState | null,
): Mark {
  const device = rememberedOf(state.devices, kind);
  if (device === null) return "off";
  const radioOff = bluetooth === "off" || bluetooth === "unavailable";
  const now = standing(device);
  if (rideOn(state)) {
    // A ride on a real trainer began with it connected, so one that is not is always lost.
    if (kind === "trainer" && (now !== "connected" || radioOff)) return "lost";
    // A sensor may never have been connected in this ride. While the engine tries to get one
    // back it keeps the reason (`problem`); the rider's own first Connect has none yet.
    if (now === "connecting" && device.problem !== null) return "lost";
    if (now === "connected" && radioOff) return "lost";
  }
  // Never connected or connecting without Bluetooth, also before the engine hears of it.
  if (radioOff) return "off";
  return now === "not_connected" ? "off" : now;
}

/**
 * Whether the ride's trainer is away: not connected, or Bluetooth is off, which Android may
 * tell the engine later than the app. The simulated trainer needs no Bluetooth.
 */
export function trainerAway(state: EngineState, bluetooth: BluetoothState | null): boolean {
  if (state.trainer !== "ready") return true;
  return !state.devices.simulated && (bluetooth === "off" || bluetooth === "unavailable");
}

/**
 * Whether a ride can have no cadence at all: the trainer sends none and no sensor was added.
 * Known while the trainer is connected, and during a ride also while it is lost: a ride never
 * changes trainer. A sensor that was added but is away is another thing: its cadence is
 * missing, "—".
 */
export function cadenceUnavailable(state: EngineState | null): boolean {
  if (state === null || state.devices.cadence !== null) return false;
  // Between rides the engine keeps the last trainer's source while another one connects.
  const known = rideOn(state) || state.devices.trainer?.state === "ready";
  return known && state.cadenceSource === "sensor";
}

/** The kinds on the pill, in its order: a cadence sensor only once one was added. */
export function shownKinds(state: EngineState): DeviceKind[] {
  const always: DeviceKind[] = ["trainer", "heart_rate"];
  return state.devices.cadence === null ? always : [...always, "cadence"];
}

const SAID: Record<Mark, string> = {
  connected: "connected",
  connecting: "connecting",
  off: "not connected",
  lost: "connection lost",
};

const BLUETOOTH_SAID: Record<BluetoothState, string> = {
  on: "Bluetooth on.",
  off: "Bluetooth off.",
  unavailable: "No Bluetooth on this phone.",
};

/**
 * The pill's name for a screen reader: "Bluetooth on. Trainer connected. Heart rate monitor not
 * connected. Open devices".
 */
export function pillLabel(state: EngineState, bluetooth: BluetoothState | null): string {
  const devices = shownKinds(state).map((kind) => {
    const name = kind === "trainer" ? "Trainer" : KIND_TITLE[kind];
    return `${name} ${SAID[markOf(state, kind, bluetooth)]}.`;
  });
  return [...(bluetooth ? [BLUETOOTH_SAID[bluetooth]] : []), ...devices, "Open devices"].join(" ");
}
