import {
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
  /** The values shown on the Ride view besides the power: at most four (see `rideMetrics`). */
  metrics: RideMetricId[];
  /** "Block change alerts" on Profile: the sound and the screen edge before a block change. */
  blockAlerts: boolean;
}

/** The first time, the view opens on the Planned workout tab, as on the design. */
export const defaultRideSettings: RideSettings = {
  mode: "plan",
  metrics: [...DEFAULT_RIDE_METRICS],
  blockAlerts: true,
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
  const { version, mode, metrics, blockAlerts } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (mode !== "plan" && mode !== "free") return null;
  // `metrics` and `blockAlerts` were added without raising the version: a file without them
  // has the defaults. A value that is not usable as it is (metrics: not a list, an id this
  // version does not know, one twice, over four) is cleaned rather than refused: the tab
  // chosen last must survive it.
  return {
    mode,
    metrics: Array.isArray(metrics) ? normalizeRideMetrics(metrics) : [...DEFAULT_RIDE_METRICS],
    // Only a choice to turn them off turns them off: anything else leaves them on.
    blockAlerts: blockAlerts !== false,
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
      metrics: normalizeRideMetrics(settings.metrics),
      blockAlerts: settings.blockAlerts,
    }),
    isRideSettings,
  );
}
