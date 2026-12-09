import { createContext, use, useCallback, useRef, useState } from "react";
import type { FileStore } from "../storage/fileStore";
import { loadWorkouts, saveNewWorkout, type Workout } from "../storage/workoutFiles";

interface WorkoutsContextValue {
  /** The planned workouts, in the order they were saved. */
  workouts: Workout[];
  /**
   * Writes a workout to the phone, then lists it. A workout with an id that is listed
   * already replaces it. Rejects if it could not be written.
   */
  addWorkout: (workout: Workout) => Promise<void>;
  /**
   * After a write failed, reads the list from the phone again: the write may have reached
   * it all the same. Does nothing otherwise, and nothing if the phone cannot be read.
   */
  refresh: () => Promise<void>;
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

  /** Reads the list from the phone if a failed write left it unknown. */
  const settle = useCallback(async () => {
    if (!unsure.current) return;
    const now = await loadWorkouts(store);
    saved.current = now;
    setWorkouts(now);
    unsure.current = false;
  }, [store]);

  const refresh = useCallback((): Promise<void> => {
    const read = lastSave.current.then(settle).catch(() => undefined);
    lastSave.current = read;
    return read;
  }, [settle]);

  function addWorkout(workout: Workout): Promise<void> {
    const write = lastSave.current.then(async () => {
      try {
        await settle();
        await saveNewWorkout(store, workout, saved.current);
      } catch (error) {
        unsure.current = true;
        throw error;
      }
      const next = [...saved.current.filter((item) => item.id !== workout.id), workout];
      saved.current = next;
      setWorkouts(next);
    });
    // A save that failed does not hold up the next one.
    lastSave.current = write.catch(() => undefined);
    return write;
  }

  return <WorkoutsContext value={{ workouts, addWorkout, refresh }}>{children}</WorkoutsContext>;
}

export function useWorkouts(): WorkoutsContextValue {
  const value = use(WorkoutsContext);
  if (!value) throw new Error("useWorkouts needs a WorkoutsProvider above it");
  return value;
}
