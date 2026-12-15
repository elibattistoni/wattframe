import type { BluetoothState } from "./devices";
import type { DeviceKind } from "./engine";

/**
 * What can go wrong during a ride, played in a browser (`npm run dev` and the browser tests).
 * There is no Bluetooth there, so a script says what happens by sending this event to the
 * window; both stand-ins listen. Never used on the phone. For example, in the console:
 *
 *   dispatchEvent(new CustomEvent("wattframe.standIn", { detail: { lose: "trainer" } }))
 */
export const STAND_IN_EVENT = "wattframe.standIn";

export interface StandInEvent {
  /** A connected device goes; during a ride it stays away until `back`. */
  lose?: DeviceKind;
  /** A lost device connects again. */
  back?: DeviceKind;
  /**
   * `lose`: another app takes the trainer's control, and a Resume gets it back. `refuse`: the
   * same, and every Resume is refused until `grant`.
   */
  control?: "lose" | "refuse" | "grant";
  /** Bluetooth goes off (every connection with it) or on (a ride's devices come back). */
  bluetooth?: BluetoothState;
}

export function onStandInEvent(handler: (event: StandInEvent) => void): void {
  if (typeof window === "undefined") return;
  window.addEventListener(STAND_IN_EVENT, (event) => {
    const detail: unknown = (event as CustomEvent).detail;
    if (typeof detail === "object" && detail !== null) handler(detail);
  });
}

export function sendStandInEvent(detail: StandInEvent): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STAND_IN_EVENT, { detail }));
}
