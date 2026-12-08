import { useEffect, useEffectEvent, useReducer } from "react";
import styles from "./App.module.css";
import { initialNavState, navReducer, systemBack, type Destination } from "./app/navigation";
import { BuilderView } from "./features/builder/BuilderView";
import { ProfileView } from "./features/profile/ProfileView";
import { RideView } from "./features/ride/RideView";
import { WorkoutsView } from "./features/workouts/WorkoutsView";
import { addBackHandler, leaveApp, listenToSystemBack } from "./platform/systemBack";
import { BottomBar } from "./ui/BottomBar";
import { TopBar } from "./ui/TopBar";

/** The shell: top bar, the current view, bottom bar. */
export function App() {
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

  return (
    <div className={styles.shell}>
      <TopBar />
      <main className={styles.view}>
        {nav.destination === "workouts" ? (
          <WorkoutsView
            tab={nav.workoutsTab}
            onShowTab={(tab) => dispatch({ type: "showWorkoutsTab", tab })}
            onGo={go}
          />
        ) : null}
        {nav.destination === "builder" ? <BuilderView /> : null}
        {nav.destination === "ride" ? <RideView /> : null}
        {nav.destination === "profile" ? <ProfileView /> : null}
      </main>
      <BottomBar current={nav.destination} onGo={go} />
    </div>
  );
}
