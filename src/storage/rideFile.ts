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
}

/**
 * Until planned workouts can be ridden (R0.2 slice 12), the view opens on Free ride: on the
 * Planned workout tab, Start workout only says that riding one comes next.
 */
export const defaultRideSettings: RideSettings = {
  mode: "free",
  metrics: [...DEFAULT_RIDE_METRICS],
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
  const { version, mode, metrics } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (mode !== "plan" && mode !== "free") return null;
  // `metrics` was added without raising the version: a file without it has the defaults. A
  // list that is not usable as it is (not a list, an id this version does not know, one
  // twice, over four) is cleaned rather than refused: the tab chosen last must survive it.
  if (metrics === undefined) return { mode, metrics: [...DEFAULT_RIDE_METRICS] };
  if (!Array.isArray(metrics)) return { mode, metrics: [...DEFAULT_RIDE_METRICS] };
  return { mode, metrics: normalizeRideMetrics(metrics) };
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
    }),
    isRideSettings,
  );
}
