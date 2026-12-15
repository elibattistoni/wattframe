import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import type { BluetoothState } from "../../platform/devices";
import type { RideEnded } from "../../platform/engine";
import { ViewTitle } from "../../ui/ViewTitle";
import type { PlannedPanelProps } from "./PlannedPanel";
import { RideReadyView } from "./RideReadyView";
import { RidingView } from "./RidingView";
import styles from "./RideView.module.css";

/**
 * The Ride destination. What it shows follows the engine, not the taps that led here: while
 * a ride exists (running, paused or on hold) it shows that ride, wherever it was started;
 * otherwise the Ride ready view. A ride that is still running when the view opens is shown,
 * never started a second time.
 *
 * When the ride it showed ends, the Ride ready view opens on the tab of the mode that was
 * ridden. After "End and save", or a planned workout that ended by itself, the ride's own
 * view takes its place ([onSaved]: the Completed workout view, with its message); without
 * [onSaved] it says "Ride saved". When the engine could not write all of the ride it stays,
 * and says the phone could not store all of it; after "Discard ride" it says nothing.
 */
interface RideViewProps {
  /** After "End and save": the saved ride's view opens. */
  onSaved?: (rideId: string) => void;
  /** The Ride ready view's "Planned workout" tab. */
  plan: PlannedPanelProps;
  /** The Devices sheet: "Connect" before a ride, "Devices" on a paused ride or one on hold. */
  onOpenDevices: () => void;
  /** The phone's Bluetooth: no real device is there without it. Null until read. */
  bluetooth: BluetoothState | null;
}

export function RideView({ onSaved, plan, onOpenDevices, bluetooth }: RideViewProps) {
  const { state } = useEngine();
  const { settings, chooseMode } = useRideSettings();
  const riding = state !== null && state.state !== "none";

  // The ride on screen, to recognise its end in `lastEnded`: the engine keeps the last end
  // there, so an end whose event the view missed is found as well.
  const rideId = riding ? state.rideId : null;
  const lastEnded = state?.lastEnded ?? null;
  const [shownRide, setShownRide] = useState(rideId);
  const [ending, setEnding] = useState<RideEnded | null>(null);
  if (rideId !== shownRide) {
    setShownRide(rideId);
    if (rideId !== null) setEnding(null);
    else if (lastEnded !== null && lastEnded.rideId === shownRide) setEnding(lastEnded);
  }
  // A ride saved whole is shown in its own view; the Ride ready view is not shown meanwhile.
  const landing = onSaved !== undefined && ending !== null && savedOf(ending) === "whole";
  useEffect(() => {
    if (ending) chooseMode(ending.mode);
    // Once for each end; chooseMode changes with every tab chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending]);
  // Before the screen is drawn: the shell, which no longer sees a ride, would otherwise show
  // its bottom bar for a moment on the way to the ride's view.
  useLayoutEffect(() => {
    if (landing) onSaved(ending.rideId);
    // Once for each end; onSaved is a new function at each render of the shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending]);

  const viewRef = useRef<HTMLDivElement>(null);
  // Show the reason for a hold even from deep in the history. Once on hold the
  // rider can scroll again without engine updates pulling the view back up.
  const freeRideOnHold = state?.mode === "free" && state.state === "hold";
  useLayoutEffect(() => {
    if (!freeRideOnHold) return;
    const main = viewRef.current?.closest("main");
    if (main) main.scrollTop = 0;
  }, [freeRideOnHold]);

  // When the ride starts, ends or is replaced by another, the control that had the focus is gone with the view it
  // was on. The focus moves to the title of the view that took its place, unless the rider
  // has moved it elsewhere meanwhile. After an end, once the tab of the mode ridden is shown.
  const wasShown = useRef(rideId);
  const focusPending = useRef(false);
  useEffect(() => {
    // A ride that starts, ends, or takes the place of another one.
    if (wasShown.current !== rideId) {
      wasShown.current = rideId;
      focusPending.current = true;
    }
    if (!focusPending.current) return;
    if (!riding && ending !== null && settings.mode !== ending.mode) return;
    focusPending.current = false;
    const view = viewRef.current;
    const focused = document.activeElement;
    if (!view || (focused && focused !== document.body && !view.contains(focused))) return;
    // A short screen can be scrolled down to Start. A new free ride opens at its title.
    const main = view.closest("main");
    if (main && riding && state.mode === "free") main.scrollTop = 0;
    const title = [...view.querySelectorAll<HTMLElement>("h2")].find(
      (heading) => !heading.closest("[hidden]"),
    );
    title?.focus({ preventScroll: true });
  }, [rideId, riding, state?.mode, settings.mode, ending]);

  return (
    <>
      <ViewTitle>Ride</ViewTitle>
      <div
        ref={viewRef}
        className={styles.view}
        data-free={(riding && state.mode === "free") || undefined}
      >
        {riding ? (
          // Another ride is another view: its sheets and its stepper do not carry over.
          <RidingView
            key={state.rideId}
            state={state}
            bluetooth={bluetooth}
            onOpenDevices={onOpenDevices}
          />
        ) : landing ? null : (
          <RideReadyView
            saved={savedOf(ending)}
            onStart={() => setEnding(null)}
            plan={plan}
            onOpenDevices={onOpenDevices}
            bluetooth={bluetooth}
          />
        )}
      </div>
    </>
  );
}

/**
 * What the Ride ready view says about the ride that just ended. A ride ended with "End and
 * save" is saved, and so is a planned workout that ended by itself after its last step;
 * a discarded one is not.
 */
function savedOf(ending: RideEnded | null): "whole" | "partly" | null {
  if (ending?.reason !== "user_end" && ending?.reason !== "complete") return null;
  return ending.writeErrors === 0 ? "whole" : "partly";
}
