import { useEffect, useState } from "react";
import { App } from "../App";
import type { FileStore } from "../storage/fileStore";
import { loadProfile, type Profile } from "../storage/profileFile";
import { PrimaryButton } from "../ui/Button";
import styles from "./Startup.module.css";

/** How long the first read may take before the app says that something is wrong. */
export const SLOW_AFTER_MS = 5000;

type State = { status: "reading" } | { status: "failed" } | { status: "ready"; profile: Profile };

/**
 * Reads the rider's data, then shows the app, so no view has a loading state.
 * If the data cannot be read, or the read takes too long, the app is not shown with an
 * empty profile: it would look like a new rider's, and saving would replace data that may
 * be fine. The rider gets a message and "Try again" instead. (Not on the design.)
 */
export function Startup({ store }: { store: FileStore }) {
  const [state, setState] = useState<State>({ status: "reading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const slow = setTimeout(() => {
      if (current) setState((now) => (now.status === "reading" ? { status: "failed" } : now));
    }, SLOW_AFTER_MS);
    loadProfile(store).then(
      // A slow read that ends well after all still opens the app.
      (profile) => current && setState({ status: "ready", profile }),
      () => current && setState({ status: "failed" }),
    );
    return () => {
      current = false;
      clearTimeout(slow);
    };
  }, [store, attempt]);

  if (state.status === "ready") return <App store={store} initialProfile={state.profile} />;
  if (state.status === "reading") return null;

  return (
    <main className={styles.failed}>
      <h1 className={styles.title}>WattFrame can’t read its data</h1>
      <p className={styles.text}>
        Nothing was changed or deleted. Try again; if it keeps happening, close the app and open it
        again.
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
