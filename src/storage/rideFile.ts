import type { FileStore } from "./fileStore";

/** The two tabs of the Ride ready view. */
export type RideReadyMode = "plan" | "free";

/** What the Ride ready view remembers between starts of the app. */
export interface RideSettings {
  /** The tab the rider chose last: the view opens on it. */
  mode: RideReadyMode;
}

/**
 * Until planned workouts can be ridden (R0.2 slice 12), the view opens on Free ride: on the
 * Planned workout tab, Start workout only says that riding one comes next.
 */
export const defaultRideSettings: RideSettings = { mode: "free" };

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
  const { version, mode } = data as Record<string, unknown>;
  if (version !== VERSION) return null;
  if (mode !== "plan" && mode !== "free") return null;
  return { mode };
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
    JSON.stringify({ version: VERSION, mode: settings.mode }),
    isRideSettings,
  );
}
