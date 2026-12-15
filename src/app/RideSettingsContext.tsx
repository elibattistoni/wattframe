import { createContext, use, useRef, useState } from "react";
import type { FreeStart } from "../features/ride/freeStart";
import { engine } from "../platform/engine";
import type { FileStore } from "../storage/fileStore";
import {
  MAX_RIDE_METRICS,
  shownRideMetrics,
  toggleRideMetric,
  type RideMetricId,
  type RideMetricMode,
} from "../domain/rideMetrics";
import { saveRideSettings, type RideReadyMode, type RideSettings } from "../storage/rideFile";

interface RideSettingsContextValue {
  settings: RideSettings;
  /**
   * Shows the tab at once and writes it to the phone. A write that fails is not reported:
   * the next start of the app opens on the tab saved before, which loses nothing.
   */
  chooseMode: (mode: RideReadyMode) => void;
  /**
   * Turns a value shown on the Ride view of a free or a planned ride on or off, at once, and
   * writes it. At four on, a fifth does not turn on. Each change starts from the one before
   * it, so two taps before the screen draws again both count. [noCadence]: Cadence cannot be
   * shown now, so a value turned on may take its place among the four.
   */
  toggleMetric: (mode: RideMetricMode, id: RideMetricId, on: boolean, noCadence?: boolean) => void;
  /** Turns Cadence off in both modes: a sensor was added where nothing measured it before. */
  forgetCadence: () => void;
  /**
   * Turns the block change alerts (sound and screen edge) on or off, at once, and writes it.
   * The engine is told at once too: it times the alerts, also while the web view sleeps. A
   * call that fails is not reported; the next start carries the choice again.
   */
  setBlockAlerts: (on: boolean) => void;
  /** The Ride alerts sheet had its turn (Continue or Not now): it does not come again. */
  markRideAlertsAsked: () => void;
  /**
   * How a free ride starts, as chosen on the Free ride tab. Kept here, while the app is
   * open, so it survives the Ride ready view closing (Pick mode, another destination);
   * not written to the phone.
   */
  freeStart: FreeStart;
  chooseFreeStart: (start: FreeStart) => void;
}

const RideSettingsContext = createContext<RideSettingsContextValue | null>(null);

interface RideSettingsProviderProps {
  store: FileStore;
  /** The settings read from the phone before the app is shown. */
  initial: RideSettings;
  children: React.ReactNode;
}

/**
 * What the ride screens remember: the tab the Ride ready view opens on, the values shown while
 * riding, whether block change alerts are on, whether the Ride alerts sheet had its turn.
 */
export function RideSettingsProvider({ store, initial, children }: RideSettingsProviderProps) {
  const [settings, setSettings] = useState(initial);
  const [freeStart, chooseFreeStart] = useState<FreeStart>("warm-up");
  // What is saved or on its way to be saved: each change starts from it, so two changes in
  // a row (before the screen draws again) do not undo each other.
  const latest = useRef(initial);
  // Writes run one after another, so the last choice is the one on the phone.
  const lastWrite = useRef<Promise<unknown>>(Promise.resolve());

  function change(changes: Partial<RideSettings>) {
    const next = { ...latest.current, ...changes };
    latest.current = next;
    setSettings(next);
    lastWrite.current = lastWrite.current
      .then(() => saveRideSettings(store, next))
      .catch(() => undefined);
  }

  function chooseMode(mode: RideReadyMode) {
    if (mode !== latest.current.mode) change({ mode });
  }

  function toggleMetric(mode: RideMetricMode, id: RideMetricId, on: boolean, noCadence = false) {
    const key = mode === "plan" ? "planMetrics" : "metrics";
    const before = latest.current[key];
    // Cadence gives up its place only when it is needed: otherwise the choice is kept.
    const needed = on && noCadence && before.length >= MAX_RIDE_METRICS;
    const after = toggleRideMetric(shownRideMetrics(before, needed), id, on, mode);
    if (after.length === before.length && after.every((other, i) => other === before[i])) return;
    change({ [key]: after });
  }

  function forgetCadence() {
    const { metrics, planMetrics } = latest.current;
    if (!metrics.includes("cadence") && !planMetrics.includes("cadence")) return;
    change({
      metrics: shownRideMetrics(metrics, true),
      planMetrics: shownRideMetrics(planMetrics, true),
    });
  }

  function setBlockAlerts(on: boolean) {
    if (on === latest.current.blockAlerts) return;
    change({ blockAlerts: on });
    engine.setBlockAlerts({ on }).catch(() => undefined);
  }

  function markRideAlertsAsked() {
    if (!latest.current.rideAlertsAsked) change({ rideAlertsAsked: true });
  }

  return (
    <RideSettingsContext
      value={{
        settings,
        chooseMode,
        toggleMetric,
        forgetCadence,
        setBlockAlerts,
        markRideAlertsAsked,
        freeStart,
        chooseFreeStart,
      }}
    >
      {children}
    </RideSettingsContext>
  );
}

export function useRideSettings(): RideSettingsContextValue {
  const value = use(RideSettingsContext);
  if (!value) throw new Error("useRideSettings needs a RideSettingsProvider above it");
  return value;
}
