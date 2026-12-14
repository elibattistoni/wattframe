import {
  DEFAULT_PLAN_METRICS,
  DEFAULT_RIDE_METRICS,
  normalizeRideMetrics,
  type RideMetricId,
} from "../domain/rideMetrics";
import type { FileStore } from "./fileStore";

/** The two tabs of the Ride ready view. */
export type RideReadyMode = "plan" | "free";

/** What the ride screens remember between starts of the app. */
export interface RideSettings {
  /** The tab the rider chose last: the view opens on it. */
  mode: RideReadyMode;
  /**
   * The values a free ride shows besides the power and "In zone": at most four (see
   * `rideMetrics`).
   */
  metrics: RideMetricId[];
  /** The values a planned ride shows besides the power and "Block ends in": at most four. */
  planMetrics: RideMetricId[];
  /** "Block change alerts" on Profile: the sound and the screen edge before a block change. */
  blockAlerts: boolean;
  /**
   * Whether the Ride alerts sheet had its turn (Continue or Not now): it comes once, before
   * the first ride on a real trainer (R0.3 slice 11).
   */
  rideAlertsAsked: boolean;
}

/** The first time, the view opens on the Planned workout tab, as on the design. */
export const defaultRideSettings: RideSettings = {
  mode: "plan",
  metrics: [...DEFAULT_RIDE_METRICS],
  planMetrics: [...DEFAULT_PLAN_METRICS],
  blockAlerts: true,
  rideAlertsAsked: false,
};

const FILE = "ride.json";
/** Raise it when the shape of the file changes, and convert older files when reading. */
const VERSION = 1;

function parse(text: string): RideSettings | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { version, mode, metrics, planMetrics, blockAlerts, rideAlertsAsked } = data as Record<
    string,
    unknown
  >;
  if (version !== VERSION) return null;
  if (mode !== "plan" && mode !== "free") return null;
  // `metrics`, `planMetrics`, `blockAlerts` and `rideAlertsAsked` were added without raising the version: a file
  // without them has the defaults. A value that is not usable as it is (a list that is not a
  // list, an id this version does not know or the mode does not offer, one twice, over four)
  // is cleaned rather than refused: the tab chosen last must survive it.
  return {
    mode,
    metrics: Array.isArray(metrics)
      ? normalizeRideMetrics(metrics, "free")
      : [...DEFAULT_RIDE_METRICS],
    planMetrics: Array.isArray(planMetrics)
      ? normalizeRideMetrics(planMetrics, "plan")
      : [...DEFAULT_PLAN_METRICS],
    // Only a choice to turn them off turns them off: anything else leaves them on.
    blockAlerts: blockAlerts !== false,
    // Only a sheet that had its turn counts: anything else shows it before the next ride.
    rideAlertsAsked: rideAlertsAsked === true,
  };
}

const isRideSettings = (text: string) => parse(text) !== null;

/**
 * Reads the settings. No file, or one the app cannot use (the store sets it aside), means
 * the defaults. Rejects if the phone's storage cannot be read at all.
 */
export async function loadRideSettings(store: FileStore): Promise<RideSettings> {
  const text = await store.read(FILE, isRideSettings);
  return (text === null ? null : parse(text)) ?? defaultRideSettings;
}

export async function saveRideSettings(store: FileStore, settings: RideSettings): Promise<void> {
  await store.write(
    FILE,
    JSON.stringify({
      version: VERSION,
      mode: settings.mode,
      metrics: normalizeRideMetrics(settings.metrics, "free"),
      planMetrics: normalizeRideMetrics(settings.planMetrics, "plan"),
      blockAlerts: settings.blockAlerts,
      rideAlertsAsked: settings.rideAlertsAsked,
    }),
    isRideSettings,
  );
}
