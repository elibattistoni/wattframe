import styles from "./App.module.css";

/** Slice 0: one screen that proves the build, the fonts and the tokens. */
export function App() {
  return (
    <main className={styles.screen}>
      <h1 className={styles.name}>WattFrame</h1>
      <p className={styles.line}>Build a workout. Ride it. Nothing else on the screen.</p>
      <p className={styles.version}>Version {__APP_VERSION__}</p>
    </main>
  );
}
