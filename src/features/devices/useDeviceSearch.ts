import { useEffect, useRef, useState } from "react";
import { devices, followDevices, type DevicesState } from "../../platform/devices";

export interface DeviceSearch {
  /** The search's state as last heard; null until the first answer. */
  state: DevicesState | null;
  /** The plugin could not be reached at all: the sheet offers to try again. */
  broken: boolean;
  /** Starts the search again: after it finished or failed, or after `broken`. */
  again: () => void;
  /** Android's own "turn on Bluetooth" dialog. */
  turnOnBluetooth: () => void;
  /** The app's page in Android's settings, to allow Nearby devices. */
  openSettings: () => void;
}

/**
 * The rider's search for devices, for as long as the Add device sheet is open: it starts when
 * the sheet opens (the rider tapped Add device or Connect your trainer, so asking for Nearby
 * devices here is the rider's own request) and stops, clearing the list, when it closes.
 *
 * This is the only caller of `startSearch` outside the wrapper (`devices.permission.test.ts`).
 */
export function useDeviceSearch(): DeviceSearch {
  const [state, setState] = useState<DevicesState | null>(null);
  const [broken, setBroken] = useState(false);
  /** The highest version shown: answers and changes can arrive out of order. */
  const shown = useRef(-1);

  const show = (next: DevicesState) => {
    if (next.version < shown.current) return;
    shown.current = next.version;
    setState(next);
  };

  const start = () => {
    setBroken(false);
    devices.startSearch().then(show, () => setBroken(true));
  };

  useEffect(() => {
    const stop = followDevices(show);
    devices.startSearch().then(show, () => setBroken(true));
    return () => {
      stop();
      devices.stopSearch().catch(() => {
        // Nothing to tell: the sheet is gone, and the search ends by itself after 30 s.
      });
    };
    // Once per opening of the sheet: `show` uses only a ref and a state setter.
  }, []);

  return {
    state,
    broken,
    again: start,
    turnOnBluetooth: () => {
      devices.turnOnBluetooth().then(
        (answer) => show(answer.state),
        () => setBroken(true),
      );
    },
    openSettings: () => {
      devices.openSettings().then(
        (answer) => show(answer.state),
        () => setBroken(true),
      );
    },
  };
}
