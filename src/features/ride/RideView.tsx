import { useEffect, useRef } from "react";
import { useEngine } from "../../app/EngineContext";
import { ViewTitle } from "../../ui/ViewTitle";
import { RideReadyView } from "./RideReadyView";
import { RidingNow } from "./RidingNow";
import styles from "./RideView.module.css";

/**
 * The Ride destination. What it shows follows the engine, not the taps that led here: while
 * a ride exists (running, paused or on hold) it shows that ride, wherever it was started;
 * otherwise the Ride ready view. A ride that is still running when the view opens is shown,
 * never started a second time.
 */
export function RideView() {
  const { state } = useEngine();
  const riding = state !== null && state.state !== "none";

  // When the ride starts or ends, the control that had the focus is gone with the view it
  // was on. The focus moves to the title of the view that took its place, unless the rider
  // has moved it elsewhere meanwhile (to the bottom bar, for example).
  const viewRef = useRef<HTMLDivElement>(null);
  const wasRiding = useRef(riding);
  useEffect(() => {
    if (wasRiding.current === riding) return;
    wasRiding.current = riding;
    const view = viewRef.current;
    const focused = document.activeElement;
    if (!view || (focused && focused !== document.body && !view.contains(focused))) return;
    const title = [...view.querySelectorAll<HTMLElement>("h2")].find(
      (heading) => !heading.closest("[hidden]"),
    );
    title?.focus({ preventScroll: true });
  }, [riding]);

  return (
    <>
      <ViewTitle>Ride</ViewTitle>
      <div ref={viewRef} className={styles.view}>
        {riding ? <RidingNow state={state} /> : <RideReadyView />}
      </div>
    </>
  );
}
