import { useEffect, useState } from "react";
import { App } from "../App";
import { loadDraft, type Draft } from "../storage/draftFile";
import type { FileStore } from "../storage/fileStore";
import { loadProfile, type Profile } from "../storage/profileFile";
import { defaultRideSettings, loadRideSettings, type RideSettings } from "../storage/rideFile";
import { loadWorkouts, type Workout } from "../storage/workoutFiles";
import { PrimaryButton } from "../ui/Button";
import styles from "./Startup.module.css";

/** How long the first read may take before the app says that something is wrong. */
export const SLOW_AFTER_MS = 5000;

type State =
  | { status: "reading" }
  /** The read is still running after SLOW_AFTER_MS. */
  | { status: "slow" }
  | { status: "failed" }
  | {
      status: "ready";
      profile: Profile;
      draft: Draft;
      workouts: Workout[];
      rideSettings: RideSettings;
    };

/**
 * Reads the rider's data, then shows the app, so no view has a loading state.
 * If the data cannot be read, or the read takes too long, the app is not shown with an
 * empty profile: it would look like a new rider's, and saving would replace data that may
 * be fine. The rider gets a message instead. (Not on the design.)
 *
 * A read that failed can be tried again. A read that is still running cannot: the store
 * does one thing at a time, so a second read would only wait behind the first. The app
 * opens by itself if that read ends well; otherwise the way out is to restart the app.
 */
export function Startup({ store }: { store: FileStore }) {
  const [state, setState] = useState<State>({ status: "reading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const slow = setTimeout(() => {
      if (current) setState((now) => (now.status === "reading" ? { status: "slow" } : now));
    }, SLOW_AFTER_MS);
    Promise.all([
      loadProfile(store),
      loadDraft(store),
      loadWorkouts(store),
      // A preference, not the rider's data: if it cannot be read, the Ride ready view opens on
      // Free ride and the app opens as usual. The file is left as it is.
      loadRideSettings(store).catch(() => defaultRideSettings),
    ]).then(
      ([profile, draft, workouts, rideSettings]) =>
        current && setState({ status: "ready", profile, draft, workouts, rideSettings }),
      () => current && setState({ status: "failed" }),
    );
    return () => {
      current = false;
      clearTimeout(slow);
    };
  }, [store, attempt]);

  if (state.status === "ready") {
    return (
      <App
        store={store}
        initialProfile={state.profile}
        initialDraft={state.draft}
        initialWorkouts={state.workouts}
        initialRideSettings={state.rideSettings}
      />
    );
  }
  if (state.status === "reading") return null;

  if (state.status === "slow") {
    return (
      <main className={styles.failed}>
        <h1 className={styles.title}>WattFrame is still reading its data</h1>
        <p className={styles.text}>
          This is taking longer than it should. Nothing was deleted. If nothing changes, close the
          app and open it again.
        </p>
      </main>
    );
  }

  return (
    <main className={styles.failed}>
      <h1 className={styles.title}>WattFrame can’t read its data</h1>
      <p className={styles.text}>
        Nothing was deleted. Try again; if it keeps happening, close the app and open it again.
      </p>
      <PrimaryButton
        onClick={() => {
          setState({ status: "reading" });
          setAttempt((count) => count + 1);
        }}
      >
        Try again
      </PrimaryButton>
    </main>
  );
}
