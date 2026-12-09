import { useEffect, useEffectEvent, useReducer, useRef } from "react";
import styles from "./App.module.css";
import { CompletedRidesProvider } from "./app/CompletedRidesContext";
import { DraftProvider } from "./app/DraftContext";
import { initialNavState, navReducer, systemBack, type Destination } from "./app/navigation";
import { ProfileProvider } from "./app/ProfileContext";
import { WorkoutsProvider } from "./app/WorkoutsContext";
import { BuilderView } from "./features/builder/BuilderView";
import { ProfileView } from "./features/profile/ProfileView";
import { RideView } from "./features/ride/RideView";
import { WorkoutsView } from "./features/workouts/WorkoutsView";
import { addBackHandler, leaveApp, listenToSystemBack } from "./platform/systemBack";
import { emptyDraft, type Draft } from "./storage/draftFile";
import type { FileStore } from "./storage/fileStore";
import type { Profile } from "./storage/profileFile";
import type { Workout } from "./storage/workoutFiles";
import { BottomBar } from "./ui/BottomBar";
import { TopBar } from "./ui/TopBar";

interface AppProps {
  /** Where the app keeps its files. */
  store: FileStore;
  /** The profile read from the phone before the app is shown. */
  initialProfile: Profile;
  /** The Builder's workout read from the phone; empty if there is none. */
  initialDraft?: Draft;
  /** The planned workouts read from the phone. */
  initialWorkouts?: Workout[];
}

const noWorkouts: Workout[] = [];

/** The app: what every view shares, around the shell. */
export function App({
  store,
  initialProfile,
  initialDraft = emptyDraft,
  initialWorkouts = noWorkouts,
}: AppProps) {
  return (
    <ProfileProvider store={store} initial={initialProfile}>
      <WorkoutsProvider store={store} initial={initialWorkouts}>
        <CompletedRidesProvider store={store}>
          <DraftProvider store={store} initial={initialDraft}>
            <Shell />
          </DraftProvider>
        </CompletedRidesProvider>
      </WorkoutsProvider>
    </ProfileProvider>
  );
}

/** The shell: top bar, the current view, bottom bar. */
function Shell() {
  const [nav, dispatch] = useReducer(navReducer, initialNavState);
  const go = (destination: Destination) => dispatch({ type: "go", destination });

  // Android's back, when nothing above the views (a sheet) has handled it.
  const onSystemBack = useEffectEvent(() => {
    const next = systemBack(nav);
    if (next === "leave") leaveApp();
    else go(next.destination);
  });

  useEffect(() => {
    const removeHandler = addBackHandler(() => {
      onSystemBack();
      return true;
    });
    const stopListening = listenToSystemBack();
    return () => {
      stopListening();
      removeHandler();
    };
  }, []);

  // When the view changes, the control that had the focus may be gone. The focus moves to
  // the title of the new view, so a keyboard or a screen reader continues from there.
  // Not at the start, and not when only the Workouts tab changes.
  const viewRef = useRef<HTMLElement>(null);
  const shownDestination = useRef(nav.destination);
  useEffect(() => {
    if (shownDestination.current === nav.destination) return;
    shownDestination.current = nav.destination;
    viewRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [nav.destination]);

  return (
    <div className={styles.shell}>
      <TopBar />
      <main ref={viewRef} className={styles.view}>
        {nav.destination === "workouts" ? (
          <WorkoutsView
            tab={nav.workoutsTab}
            savedWorkout={nav.savedWorkout}
            onShowTab={(tab) => dispatch({ type: "showWorkoutsTab", tab })}
            onGo={go}
          />
        ) : null}
        {nav.destination === "builder" ? (
          <BuilderView onSaved={(id) => dispatch({ type: "workoutSaved", id })} />
        ) : null}
        {nav.destination === "ride" ? <RideView /> : null}
        {nav.destination === "profile" ? <ProfileView /> : null}
      </main>
      <BottomBar current={nav.destination} onGo={go} />
    </div>
  );
}
