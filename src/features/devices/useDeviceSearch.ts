import { useEffect, useEffectEvent, useRef, useState } from "react";
import { devices, followDevices, type DevicesState } from "../../platform/devices";

export interface DeviceSearch {
  /** The search's state as last heard; null until the first answer. */
  state: DevicesState | null;
  /** The plugin could not be reached at all: the sheet offers to try again. */
  broken: boolean;
  /**
   * What the rider's last Open Android settings or Turn on Bluetooth could not do, while the
   * screen it was tapped on still shows; null if nothing failed. A refusal in Android's own
   * Bluetooth dialog is not a failure.
   */
  actionProblem: string | null;
  /** Starts the search again: after it finished or failed, or after `broken`. */
  again: () => void;
  /** Android's own "turn on Bluetooth" dialog. */
  turnOnBluetooth: () => void;
  /** The app's page in Android's settings, to allow Nearby devices. */
  openSettings: () => void;
}

const SETTINGS_FAILED = "Couldn’t open Android settings. Open them from the phone’s Settings app.";
const BLUETOOTH_FAILED = "Couldn’t ask Android to turn on Bluetooth. Turn it on in Quick Settings.";

/**
 * The rider's search for devices, for as long as the Add device sheet is open: it starts when
 * the sheet opens (the rider tapped Add device or Connect your trainer, so asking for Nearby
 * devices here is the rider's own request) and stops, clearing the list, when it closes.
 *
 * Only the latest start counts: the answer or failure of an earlier one (a Search again, or
 * the sheet closed meanwhile) changes nothing.
 *
 * This is the only caller of `startSearch` outside the wrapper (`devices.permission.test.ts`).
 */
export function useDeviceSearch(): DeviceSearch {
  const [state, setState] = useState<DevicesState | null>(null);
  const [broken, setBroken] = useState(false);
  /** The failed action's text, with the screen (status) it was tapped on. */
  const [failedAction, setFailedAction] = useState<{
    on: DevicesState["status"];
    text: string;
  } | null>(null);
  /** The highest version shown: answers and changes can arrive out of order. */
  const shown = useRef(-1);
  /** Counts the starts; a start's answer counts only while it is the latest. */
  const latest = useRef(0);

  const show = (next: DevicesState) => {
    if (next.version < shown.current) return;
    shown.current = next.version;
    setState(next);
  };

  /** Starts a search whose answer counts only while no later start or closing came. */
  const begin = () => {
    const mine = ++latest.current;
    devices.startSearch().then(
      (answer) => {
        if (mine === latest.current) show(answer);
      },
      () => {
        if (mine === latest.current) setBroken(true);
      },
    );
  };

  // Once per opening of the sheet; `useEffectEvent` keeps the effect from running again.
  const opened = useEffectEvent(() => {
    const stop = followDevices(show);
    begin();
    return stop;
  });
  const closed = useEffectEvent((stop: () => void) => {
    // The sheet is gone: a late answer of its start changes nothing.
    latest.current++;
    stop();
    devices.stopSearch().catch(() => {
      // Nothing to tell: the sheet is gone, and the search ends by itself after 30 s.
    });
  });
  useEffect(() => {
    const stop = opened();
    return () => closed(stop);
  }, []);

  return {
    state,
    broken,
    actionProblem:
      failedAction !== null && state?.status === failedAction.on ? failedAction.text : null,
    again: () => {
      setBroken(false);
      setFailedAction(null);
      begin();
    },
    turnOnBluetooth: () => {
      setFailedAction(null);
      const failed = () => setFailedAction({ on: "bluetooth_off", text: BLUETOOTH_FAILED });
      devices.turnOnBluetooth().then((answer) => show(answer.state), failed);
    },
    openSettings: () => {
      setFailedAction(null);
      const failed = () => setFailedAction({ on: "needs_permission", text: SETTINGS_FAILED });
      devices.openSettings().then((answer) => {
        show(answer.state);
        if (!answer.done) failed();
      }, failed);
    },
  };
}
