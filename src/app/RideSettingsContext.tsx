import { createContext, use, useRef, useState } from "react";
import type { FreeStart } from "../features/ride/freeStart";
import type { FileStore } from "../storage/fileStore";
import { saveRideSettings, type RideReadyMode, type RideSettings } from "../storage/rideFile";

interface RideSettingsContextValue {
  settings: RideSettings;
  /**
   * Shows the tab at once and writes it to the phone. A write that fails is not reported:
   * the next start of the app opens on the tab saved before, which loses nothing.
   */
  chooseMode: (mode: RideReadyMode) => void;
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

/** What the Ride ready view remembers: the tab it opens on. */
export function RideSettingsProvider({ store, initial, children }: RideSettingsProviderProps) {
  const [settings, setSettings] = useState(initial);
  const [freeStart, chooseFreeStart] = useState<FreeStart>("warm-up");
  // Writes run one after another, so the last choice is the one on the phone.
  const lastWrite = useRef<Promise<unknown>>(Promise.resolve());

  function chooseMode(mode: RideReadyMode) {
    if (mode === settings.mode) return;
    const next = { ...settings, mode };
    setSettings(next);
    lastWrite.current = lastWrite.current
      .then(() => saveRideSettings(store, next))
      .catch(() => undefined);
  }

  return (
    <RideSettingsContext value={{ settings, chooseMode, freeStart, chooseFreeStart }}>
      {children}
    </RideSettingsContext>
  );
}

export function useRideSettings(): RideSettingsContextValue {
  const value = use(RideSettingsContext);
  if (!value) throw new Error("useRideSettings needs a RideSettingsProvider above it");
  return value;
}
