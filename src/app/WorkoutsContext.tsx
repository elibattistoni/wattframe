import { createContext, use, useCallback, useRef, useState } from "react";
import type { FileStore } from "../storage/fileStore";
import {
  deleteWorkout as deleteWorkoutFile,
  loadWorkouts,
  saveWorkout as saveWorkoutFile,
  type Workout,
} from "../storage/workoutFiles";

interface WorkoutsContextValue {
  /** The planned workouts, in the order they were saved. */
  workouts: Workout[];
  /**
   * Writes a workout to the phone, then lists it. A workout with an id that is listed
   * already replaces it, in its place. Rejects if it could not be written.
   */
  saveWorkout: (workout: Workout) => Promise<void>;
  /** Takes a workout off the phone, then out of the list. Rejects if it is still listed. */
  deleteWorkout: (id: string) => Promise<void>;
  /**
   * After a write failed, reads the list from the phone again: the write may have reached
   * it all the same. Does nothing otherwise, and nothing if the phone cannot be read.
   */
  refresh: () => Promise<void>;
  /**
   * False after a write failed, until the list is read from the phone again: a workout
   * listed may be gone from the phone, or one not listed may be there.
   */
  confirmed: boolean;
}

const WorkoutsContext = createContext<WorkoutsContextValue | null>(null);

interface WorkoutsProviderProps {
  store: FileStore;
  /** The workouts read from the phone before the app is shown. */
  initial: Workout[];
  children: React.ReactNode;
}

/** Holds the planned workouts for every view. What is listed is always what is saved. */
export function WorkoutsProvider({ store, initial, children }: WorkoutsProviderProps) {
  const [workouts, setWorkouts] = useState(initial);
  // Saves run one after another: each starts from the list the one before it wrote.
  const saved = useRef(initial);
  const lastSave = useRef<Promise<unknown>>(Promise.resolve());
  /**
   * True after a write failed. A failed write can still have reached the phone (a file
   * renamed into place, then the check after it failed), so the list on the phone is not
   * known: the next write reads it again first, instead of writing an index without it,
   * and so does the Workouts view when it opens (`refresh`).
   */
  const unsure = useRef(false);
  /** `unsure`, for the views: whether the list shown is the one on the phone. */
  const [confirmed, setConfirmed] = useState(true);

  /** Reads the list from the phone if a failed write left it unknown. */
  const settle = useCallback(async () => {
    if (!unsure.current) return;
    const now = await loadWorkouts(store);
    saved.current = now;
    setWorkouts(now);
    unsure.current = false;
    setConfirmed(true);
  }, [store]);

  const refresh = useCallback((): Promise<void> => {
    const read = lastSave.current.then(settle).catch(() => undefined);
    lastSave.current = read;
    return read;
  }, [settle]);

  /**
   * Runs a write after the ones before it, on the list as the phone holds it, then shows
   * the list it leaves.
   */
  function change(write: (known: readonly Workout[]) => Promise<Workout[]>): Promise<void> {
    const run = lastSave.current.then(async () => {
      let next: Workout[];
      try {
        await settle();
        next = await write(saved.current);
      } catch (error) {
        unsure.current = true;
        setConfirmed(false);
        throw error;
      }
      saved.current = next;
      setWorkouts(next);
    });
    // A write that failed does not hold up the next one.
    lastSave.current = run.catch(() => undefined);
    return run;
  }

  const saveWorkout = (workout: Workout) =>
    change(async (known) => {
      await saveWorkoutFile(store, workout, known);
      return known.some((item) => item.id === workout.id)
        ? known.map((item) => (item.id === workout.id ? workout : item))
        : [...known, workout];
    });

  const deleteWorkout = (id: string) =>
    change(async (known) => {
      await deleteWorkoutFile(store, id, known);
      return known.filter((item) => item.id !== id);
    });

  return (
    <WorkoutsContext value={{ workouts, saveWorkout, deleteWorkout, refresh, confirmed }}>
      {children}
    </WorkoutsContext>
  );
}

export function useWorkouts(): WorkoutsContextValue {
  const value = use(WorkoutsContext);
  if (!value) throw new Error("useWorkouts needs a WorkoutsProvider above it");
  return value;
}
