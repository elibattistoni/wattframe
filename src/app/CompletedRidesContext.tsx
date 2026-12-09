import { createContext, use, useCallback, useRef, useState } from "react";
import { summarizeRide, type RideSummary } from "../domain/rideSummary";
import { engine, type WattFrameEnginePlugin } from "../platform/engine";
import type { FileStore } from "../storage/fileStore";
import { loadRideSummaries, saveRideSummaries } from "../storage/rideSummaries";
import { useProfile } from "./ProfileContext";

/** The completed rides as the Completed list shows them, newest first. */
export type CompletedRides =
  { status: "loading" } | { status: "failed" } | { status: "ready"; rides: RideSummary[] };

interface CompletedRidesValue {
  completed: CompletedRides;
  /** Reads the rides again: the Workouts view does when it opens. */
  reload: () => void;
}

/** Where the recorded rides come from: the engine, or a fake in tests. */
export type RideSource = Pick<WattFrameEnginePlugin, "listRides" | "readRide">;

/**
 * The FTP for a ride recorded without one, when the rider has none either. The app asks for
 * an FTP before the first ride, so it is not expected; it is the simulated heart rate's.
 */
const LAST_RESORT_FTP = 200;

const CompletedRidesContext = createContext<CompletedRidesValue | null>(null);

interface CompletedRidesProviderProps {
  store: FileStore;
  source?: RideSource;
  children: React.ReactNode;
}

/**
 * Holds the completed rides for the views. The engine lists them; what the list shows of
 * each is kept in `ride-summaries.json` (`storage/rideSummaries.ts`) and worked out from the
 * recording only for a ride that has no summary yet.
 */
export function CompletedRidesProvider({
  store,
  source = engine,
  children,
}: CompletedRidesProviderProps) {
  const { profile } = useProfile();
  const fallbackFtp = profile.ftp ?? LAST_RESORT_FTP;
  const [completed, setCompleted] = useState<CompletedRides>({ status: "loading" });
  // Of two reads, the one that began last is shown.
  const begun = useRef(0);

  const reload = useCallback(() => {
    const order = ++begun.current;
    const show = (next: CompletedRides) => {
      if (order === begun.current) setCompleted(next);
    };
    loadCompleted(store, source, fallbackFtp).then(
      (rides) => show({ status: "ready", rides }),
      () => show({ status: "failed" }),
    );
  }, [store, source, fallbackFtp]);

  return <CompletedRidesContext value={{ completed, reload }}>{children}</CompletedRidesContext>;
}

/**
 * The completed rides, newest first. Rejects if the engine cannot list them. A ride that
 * cannot be read is left out this time, and tried again at the next read. Kept summaries
 * that cannot be read or written cost only time: they are worked out again.
 */
export async function loadCompleted(
  store: FileStore,
  source: RideSource,
  fallbackFtp: number,
): Promise<RideSummary[]> {
  const { rides } = await source.listRides();
  const kept = await loadRideSummaries(store).catch(() => new Map<string, RideSummary>());
  const summaries: RideSummary[] = [];
  // Only a ride with its own FTP is kept: the others follow the rider's FTP.
  const toKeep: RideSummary[] = [];
  let changed = false;
  for (const entry of rides) {
    const known = entry.ftp === null ? undefined : kept.get(entry.id);
    let summary = known;
    if (!summary) {
      const ride = await source.readRide({ id: entry.id }).then(
        (answer) => answer.ride,
        () => null,
      );
      if (!ride) continue;
      summary = summarizeRide(ride, fallbackFtp);
      changed ||= entry.ftp !== null;
    }
    summaries.push(summary);
    if (entry.ftp !== null) toKeep.push(summary);
  }
  // Summaries of rides that are gone are dropped.
  if (changed || toKeep.length !== kept.size) {
    await saveRideSummaries(store, toKeep).catch(() => undefined);
  }
  return summaries;
}

export function useCompletedRides(): CompletedRidesValue {
  const value = use(CompletedRidesContext);
  if (!value) throw new Error("useCompletedRides needs a CompletedRidesProvider above it");
  return value;
}
