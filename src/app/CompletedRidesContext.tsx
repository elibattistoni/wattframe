import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { doneByWorkout, type Done } from "../domain/plannedDone";
import { infoWithName } from "../domain/rideDetail";
import { rideName, summarizeRide, type RideSummary } from "../domain/rideSummary";
import { plannedWorkoutId } from "../features/ride/planStart";
import { engine, type RecordedRide, type WattFrameEnginePlugin } from "../platform/engine";
import type { FileStore } from "../storage/fileStore";
import {
  isSummary,
  loadRideSummaries,
  renameRideSummary,
  saveRideSummaries,
} from "../storage/rideSummaries";
import { useProfile } from "./ProfileContext";

/** The completed rides as the Completed list shows them, newest first. */
export type CompletedRides =
  { status: "loading" } | { status: "failed" } | { status: "ready"; rides: RideSummary[] };

interface CompletedRidesValue {
  completed: CompletedRides;
  /** Reads the rides again. */
  reload: () => void;
  /**
   * Reads the rides now and again every time a ride ends, until the returned function is
   * called: the Workouts view does while it is open, since a planned ride can end by itself
   * while the rider looks at the list.
   */
  follow: () => () => void;
  /** One recorded ride, whole; null if there is none by that id. Rejects if it cannot be read. */
  readRide: (id: string) => Promise<RecordedRide | null>;
  /**
   * Gives a completed ride a new name, kept in its `info`, and reads the list again. False if
   * the ride is not there any more. Rejects if the name could not be written: the old one
   * stays.
   */
  renameRide: (ride: RecordedRide, name: string) => Promise<boolean>;
  /**
   * Removes a completed ride and reads the list again. Rejects if it could not be removed: it
   * is then still whole.
   */
  deleteRide: (id: string) => Promise<void>;
}

/** Where the recorded rides come from: the engine, or a fake in tests. */
export type RideSource = Pick<WattFrameEnginePlugin, "listRides" | "readRide">;

/** What the views change of the recorded rides. */
export type RideChanges = Pick<WattFrameEnginePlugin, "setRideInfo" | "deleteRide">;

/**
 * The engine, or a fake in tests, as the provider uses it: the rides, the end of a ride, and
 * the app coming back to the front (events sent while Android paused the web view are lost).
 */
export type CompletedSource = RideSource &
  RideChanges & {
    addListener(event: "rideEnded", listener: () => void): Promise<PluginListenerHandle>;
    onFront(listener: () => void): Promise<PluginListenerHandle>;
  };

const nothingToRemove: PluginListenerHandle = { remove: () => Promise.resolve() };

const engineSource: CompletedSource = {
  listRides: () => engine.listRides(),
  readRide: (request) => engine.readRide(request),
  setRideInfo: (request) => engine.setRideInfo(request),
  deleteRide: (request) => engine.deleteRide(request),
  addListener: (event, listener) => engine.addListener(event, listener),
  onFront: (listener) =>
    Capacitor.isNativePlatform()
      ? CapacitorApp.addListener("resume", listener)
      : Promise.resolve(nothingToRemove),
};

/**
 * The FTP for a ride recorded without one, when the rider has none either. The app asks for
 * an FTP before the first ride, so it is not expected; it is the simulated heart rate's.
 */
export const LAST_RESORT_FTP = 200;

const CompletedRidesContext = createContext<CompletedRidesValue | null>(null);

interface CompletedRidesProviderProps {
  store: FileStore;
  source?: CompletedSource;
  children: React.ReactNode;
}

/**
 * Holds the completed rides for the views. The engine lists them; what the list shows of
 * each is kept in `ride-summaries.json` (`storage/rideSummaries.ts`) and worked out from the
 * recording only for a ride that has no summary yet.
 */
export function CompletedRidesProvider({
  store,
  source = engineSource,
  children,
}: CompletedRidesProviderProps) {
  const { profile } = useProfile();
  const fallbackFtp = profile.ftp ?? LAST_RESORT_FTP;
  const [completed, setCompleted] = useState<CompletedRides>({ status: "loading" });
  // Of two reads, the one that began last is shown.
  const begun = useRef(0);
  // Reads run one after another, so an older one never writes the kept summaries over a
  // newer one's.
  const lastRead = useRef<Promise<unknown>>(Promise.resolve());
  // New names the kept summaries could not be given: each read puts them in, until one saves.
  const renamed = useRef(new Map<string, string>());

  const reload = useCallback(() => {
    const order = ++begun.current;
    const show = (next: CompletedRides) => {
      if (order === begun.current) setCompleted(next);
    };
    const read = lastRead.current.then(() =>
      // A read that a newer one has already replaced is not done at all.
      order === begun.current ? loadCompleted(store, source, fallbackFtp, renamed.current) : null,
    );
    lastRead.current = read.catch(() => undefined);
    read.then(
      (rides) => {
        if (rides) show({ status: "ready", rides });
      },
      () => show({ status: "failed" }),
    );
  }, [store, source, fallbackFtp]);

  const follow = useCallback(() => {
    // A listener is removed only once its handle arrives: until then a call from it, made
    // for a view that has gone or with an FTP that has changed, is ignored.
    let following = true;
    const again = () => {
      if (following) reload();
    };
    // Listening first: a ride that ends while the rides are read is read again after.
    const handles = [source.addListener("rideEnded", again), source.onFront(again)];
    reload();
    return () => {
      following = false;
      for (const handle of handles) void handle.then((h) => h.remove());
    };
  }, [source, reload]);

  const readRide = useCallback(
    (id: string) => source.readRide({ id }).then((answer) => answer.ride),
    [source],
  );

  const renameRide = useCallback(
    async (ride: RecordedRide, name: string) => {
      const info = infoWithName(ride.info, name);
      if (info === null) throw new Error("the ride's info would be too long");
      const { done } = await source.setRideInfo({ id: ride.id, info });
      if (done) {
        // The kept summary matches its ride by start and time ridden, not by name: it gets the
        // new one. After any read in progress, so that one cannot write the old name back.
        const named = rideName({ info, mode: ride.mode });
        // The kept summary would match its ride with the old name: if it cannot be given the
        // new one, the reads put it in until it is saved. A name given later replaces it, also
        // when it is saved at once: an older pending name must never be put back over it.
        const change = lastRead.current
          .then(() => renameRideSummary(store, ride.id, named))
          .then(
            () => void renamed.current.delete(ride.id),
            () => void renamed.current.set(ride.id, named),
          );
        lastRead.current = change;
        await change;
      }
      reload();
      return done;
    },
    [source, store, reload],
  );

  const deleteRide = useCallback(
    async (id: string) => {
      const { done } = await source.deleteRide({ id });
      if (!done) throw new Error("the ride could not be removed");
      // Its kept summary is dropped by this read: the engine no longer lists the ride.
      reload();
    },
    [source, reload],
  );

  return (
    <CompletedRidesContext value={{ completed, reload, follow, readRide, renameRide, deleteRide }}>
      {children}
    </CompletedRidesContext>
  );
}

/**
 * The completed rides, newest first. Rejects if the engine cannot list them. A ride that
 * cannot be read, or whose recording cannot be summed up (a value no ride can have), is left
 * out this time and tried again at the next read: one ride never hides the others. Kept
 * summaries that cannot be read or written cost only time: they are worked out again.
 *
 * [renamed] holds new names that the kept summaries could not be given (a write that
 * failed): they are put in, and the map is emptied once the summaries are saved with them.
 */
export async function loadCompleted(
  store: FileStore,
  source: RideSource,
  fallbackFtp: number,
  renamed: Map<string, string> = new Map(),
): Promise<RideSummary[]> {
  const { rides } = await source.listRides();
  const kept = await loadRideSummaries(store).catch(() => new Map<string, RideSummary>());
  const summaries: RideSummary[] = [];
  // Only a ride with its own FTP is kept: the others follow the rider's FTP.
  const toKeep: RideSummary[] = [];
  let changed = false;
  for (const entry of rides) {
    const saved = entry.ftp === null ? undefined : kept.get(entry.id);
    // The same id and the same start to the millisecond and time ridden: the same ride. An id
    // can come back (a ride deleted, another started in the same second). Only a planned
    // ride has a workout: a kept summary that gives one to a free ride is worked out again.
    const known =
      saved &&
      saved.startedWallMs === entry.startedWallMs &&
      saved.seconds === Math.round(entry.end.workoutMs / 1000) &&
      (saved.workoutId === null || entry.mode === "plan")
        ? saved
        : undefined;
    const newName = renamed.get(entry.id);
    let summary =
      known && newName !== undefined && known.name !== newName
        ? { ...known, name: newName }
        : known;
    if (summary !== known) changed = true;
    if (!summary) {
      const ride = await source.readRide({ id: entry.id }).then(
        (answer) => answer.ride,
        () => null,
      );
      if (!ride) continue;
      summary = summed(ride, fallbackFtp) ?? undefined;
      if (!summary) continue;
      changed ||= entry.ftp !== null;
    }
    summaries.push(summary);
    if (entry.ftp !== null) toKeep.push(summary);
  }
  // Summaries of rides that are gone, or that no longer match their ride, are dropped.
  const saved =
    changed || toKeep.length !== kept.size
      ? await saveRideSummaries(store, toKeep).then(
          () => true,
          () => false,
        )
      : true;
  if (saved) renamed.clear();
  return summaries;
}

const isFinite_ = (value: unknown) => typeof value === "number" && Number.isFinite(value);

/**
 * Whether the rows hold what a summary reads, as the engine writes them: one state, power
 * (or none) and workout time per second. Anything else came from a damaged recording, and
 * would show a ride in zones it was never ridden in.
 */
function usableRows(rows: RecordedRide["rows"]): boolean {
  const { state, powerW, workoutMs } = rows as Partial<RecordedRide["rows"]>;
  return (
    Array.isArray(state) &&
    Array.isArray(powerW) &&
    Array.isArray(workoutMs) &&
    powerW.length === state.length &&
    workoutMs.length === state.length &&
    state.every((value) => typeof value === "string") &&
    powerW.every((value) => value === null || isFinite_(value)) &&
    workoutMs.every(isFinite_)
  );
}

/** The ride's summary, or null if its recording holds what no summary can show. */
function summed(ride: RecordedRide, fallbackFtp: number): RideSummary | null {
  if (typeof ride.rows !== "object" || ride.rows === null || !usableRows(ride.rows)) return null;
  try {
    const workoutId = ride.mode === "plan" ? plannedWorkoutId(ride.info) : null;
    const summary = summarizeRide(ride, fallbackFtp, workoutId);
    return isSummary(summary) ? summary : null;
  } catch {
    return null;
  }
}

export function useCompletedRides(): CompletedRidesValue {
  const value = use(CompletedRidesContext);
  if (!value) throw new Error("useCompletedRides needs a CompletedRidesProvider above it");
  return value;
}

/**
 * How often each planned workout was ridden, and when last, from the completed rides; null
 * until they are read, or when they cannot be. With [follow] the view reads them as it opens
 * and whenever a ride ends; the Workouts view leaves it out, as it follows them already.
 */
export function useDoneByWorkout({ follow: following = true } = {}): Map<string, Done> | null {
  const { completed, follow } = useCompletedRides();
  useEffect(() => (following ? follow() : undefined), [following, follow]);
  return useMemo(
    () => (completed.status === "ready" ? doneByWorkout(completed.rides) : null),
    [completed],
  );
}
