import { useEffect, useState } from "react";
import { followDevices, type DevicesState } from "../../platform/devices";

/**
 * The phone's Bluetooth and the Nearby devices permission, followed by the shell for the status
 * pill and the Ride ready view; null until first read. It only reads: it never starts a search, so it never
 * opens Android's Nearby devices dialog.
 */
export function useBluetooth(): DevicesState | null {
  const [state, setState] = useState<DevicesState | null>(null);
  useEffect(() => followDevices(setState), []);
  return state;
}
