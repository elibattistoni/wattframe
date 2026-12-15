import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import styles from "./App.module.css";
import { CompletedRidesProvider, useCompletedRides } from "./app/CompletedRidesContext";
import { DraftProvider } from "./app/DraftContext";
import { EngineProvider, useEngine } from "./app/EngineContext";
import { initialNavState, navReducer, systemBack, type Destination } from "./app/navigation";
import { ProfileProvider, useProfile } from "./app/ProfileContext";
import { RideSettingsProvider, useRideSettings } from "./app/RideSettingsContext";
import { useWorkouts, WorkoutsProvider } from "./app/WorkoutsContext";
import { workoutFtp } from "./domain/ftp";
import { BuilderView } from "./features/builder/BuilderView";
import { DevicePill } from "./features/devices/DevicePill";
import { cadenceUnavailable } from "./features/devices/deviceStatus";
import { useBluetooth } from "./features/devices/useBluetooth";
import { ProfileView } from "./features/profile/ProfileView";
import { InterruptedRides } from "./features/ride/InterruptedRideSheet";
import { RideView } from "./features/ride/RideView";
import { CompletedWorkoutView } from "./features/workouts/CompletedWorkoutView";
import { PlannedWorkoutView } from "./features/workouts/PlannedWorkoutView";
import { WorkoutsView } from "./features/workouts/WorkoutsView";
import { addBackHandler, leaveApp, listenToSystemBack } from "./platform/systemBack";
import { emptyDraft, type Draft } from "./storage/draftFile";
import type { FileStore } from "./storage/fileStore";
import type { Profile } from "./storage/profileFile";
import { defaultRideSettings, type RideSettings } from "./storage/rideFile";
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
  /** What the Ride ready view remembers, read from the phone. */
  initialRideSettings?: RideSettings;
}

const noWorkouts: Workout[] = [];

/** How long the note ("Use Pause to stop the ride") stays after system back during a ride. */
export const BACK_NOTE_MS = 3000;

/** The app: what every view shares, around the shell. */
export function App({
  store,
  initialProfile,
  initialDraft = emptyDraft,
  initialWorkouts = noWorkouts,
  initialRideSettings = defaultRideSettings,
}: AppProps) {
  return (
    <ProfileProvider store={store} initial={initialProfile}>
      <WorkoutsProvider store={store} initial={initialWorkouts}>
        <CompletedRidesProvider store={store}>
          <DraftProvider store={store} initial={initialDraft}>
            <RideSettingsProvider store={store} initial={initialRideSettings}>
              <EngineProvider>
                <Shell />
              </EngineProvider>
            </RideSettingsProvider>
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
  const { workouts } = useWorkouts();
  const { ftp } = useProfile().profile;
  const { chooseMode, forgetCadence } = useRideSettings();
  // The planned workout whose view fills the screen. Its watts need an FTP.
  const open =
    nav.destination === "workouts" && ftp !== null
      ? workouts.find((workout) => workout.id === nav.openWorkout)
      : undefined;

  // The completed ride whose view fills the screen.
  const openRide = nav.destination === "workouts" ? nav.openRide : null;

  // A workout that is open but no longer there (deleted, or unreadable after a re-read):
  // the list shows instead.
  useEffect(() => {
    if (nav.openWorkout !== null && open === undefined) dispatch({ type: "workoutDeleted" });
  }, [nav.openWorkout, open]);

  // While a ride exists (running, paused or on hold) the Ride view fills the screen: no
  // bottom bar, and no other view. A ride found when the app starts, or started from
  // elsewhere, brings the Ride view; when the ride ends the Ride ready view is there.
  const engineState = useEngine().state;
  const rideOn = engineState !== null && engineState.state !== "none";
  useEffect(() => {
    if (rideOn && (nav.destination !== "ride" || nav.openWorkout !== null || nav.picking)) {
      dispatch({ type: "go", destination: "ride" });
    }
  }, [rideOn, nav.destination, nav.openWorkout, nav.picking]);

  // A cadence sensor added where nothing measured cadence: Cadence is offered again, switched
  // off. The rider turns it on in "Shown while riding".
  // Only for the trainer that was seen to send none: while another one connects, the engine's
  // cadence source is still the one of the trainer before it.
  const noCadence = cadenceUnavailable(engineState);
  const sensorAdded = engineState !== null && engineState.devices.cadence !== null;
  const trainerId = engineState?.devices.trainer?.id ?? null;
  const trainerReady = engineState?.devices.trainer?.state === "ready";
  const withoutCadence = useRef<string | null>(null);
  const onSensorAdded = useEffectEvent(forgetCadence);
  useEffect(() => {
    if (sensorAdded) {
      if (withoutCadence.current !== null && withoutCadence.current === trainerId) onSensorAdded();
      withoutCadence.current = null;
    } else if (trainerReady) {
      withoutCadence.current = noCadence ? trainerId : null;
    }
  }, [noCadence, sensorAdded, trainerId, trainerReady]);

  // The Devices sheet, over whatever view is open: the status pill opens it, the Ride ready
  // view's Connect, and Devices on a paused ride or one on hold.
  const [devicesOpen, setDevicesOpen] = useState(false);
  // Read once for both, so the pill and Start never disagree about Bluetooth.
  const phone = useBluetooth();

  // System back during a ride does nothing to it: a short note says how to stop.
  const [backNote, setBackNote] = useState(0);
  useEffect(() => {
    if (backNote === 0) return;
    const timer = setTimeout(() => setBackNote(0), BACK_NOTE_MS);
    return () => clearTimeout(timer);
  }, [backNote]);

  // Android's back, when nothing above the views (a sheet) has handled it.
  const onSystemBack = useEffectEvent(() => {
    if (rideOn) setBackNote((count) => count + 1);
    else if (systemBack(nav) === "leave") leaveApp();
    else dispatch({ type: "back" });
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
  // the title of the new view, so a keyboard or a screen reader continues from there; back
  // from a workout's view, to that workout's row in the list. Not at the start, and not
  // when only the Workouts tab changes.
  const viewRef = useRef<HTMLElement>(null);
  const shown = `${nav.destination}/${open?.id ?? ""}/${openRide ?? ""}/${nav.picking ? "pick" : ""}`;
  const shownBefore = useRef(shown);
  // The row to return to, when the list did not have it yet: a ride just saved is listed
  // once the Completed list has read it again.
  const rowPending = useRef<string | null>(null);
  useEffect(() => {
    if (shownBefore.current === shown) return;
    shownBefore.current = shown;
    rowPending.current = null;
    const view = viewRef.current;
    if (view === null) return;
    const focusId = nav.focusWorkout
      ? `workout-${nav.focusWorkout}`
      : nav.focusRide
        ? `ride-${nav.focusRide}`
        : null;
    const row = focusId ? view.querySelector<HTMLElement>(`[data-focus="${focusId}"]`) : null;
    if (row !== null) {
      // The row may be far down the list: it is scrolled into view.
      row.focus();
      return;
    }
    // A new view starts at its top, not where the list was scrolled to.
    view.scrollTop = 0;
    view.querySelector("h1")?.focus({ preventScroll: true });
    rowPending.current = focusId;
  }, [shown, nav.focusWorkout, nav.focusRide]);

  // When the Completed list has read the rides again, the row it lacked gets the focus, if
  // the focus is still on the title the shell gave it.
  const { completed } = useCompletedRides();
  useEffect(() => {
    const focusId = rowPending.current;
    const view = viewRef.current;
    if (focusId === null || view === null) return;
    const row = view.querySelector<HTMLElement>(`[data-focus="${focusId}"]`);
    if (row === null) return;
    rowPending.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || active === view.querySelector("h1")) {
      row.focus();
    }
  }, [completed]);

  return (
    <div className={styles.shell}>
      <TopBar
        back={
          open
            ? { label: "Workouts", onClick: () => dispatch({ type: "closeWorkout" }) }
            : openRide !== null
              ? { label: "Workouts", onClick: () => dispatch({ type: "closeRide" }) }
              : nav.picking
                ? { label: "Ride", onClick: () => dispatch({ type: "cancelPick" }) }
                : undefined
        }
      >
        <DevicePill
          search={phone}
          open={devicesOpen}
          onOpen={() => setDevicesOpen(true)}
          onClose={() => setDevicesOpen(false)}
          onManage={() => {
            setDevicesOpen(false);
            go("profile");
          }}
        />
      </TopBar>
      <main ref={viewRef} className={styles.view}>
        {open && ftp !== null ? (
          <PlannedWorkoutView
            // Another workout is another view: its sheets do not carry over.
            key={open.id}
            workout={open}
            // A workout with a custom FTP is shown at it; the others follow the Profile.
            ftp={workoutFtp(open.ftp, ftp)}
            onOpenBuilder={() => go("builder")}
            onDeleted={() => dispatch({ type: "workoutDeleted" })}
            onStart={() => {
              chooseMode("plan");
              dispatch({ type: "startWorkout", id: open.id });
            }}
          />
        ) : openRide !== null ? (
          <CompletedWorkoutView
            // Another ride is another view: its sheets and its read do not carry over.
            key={openRide}
            id={openRide}
            justSaved={nav.rideJustSaved}
            onGone={() => dispatch({ type: "rideDeleted" })}
            onDeleted={() => dispatch({ type: "rideDeleted" })}
            onRideAgain={(workout) => {
              chooseMode("plan");
              dispatch({ type: "rideAgain", workout });
            }}
            onOpenWorkout={(id) => dispatch({ type: "openWorkout", id })}
            onOpenBuilder={() => go("builder")}
          />
        ) : nav.destination === "workouts" ? (
          <WorkoutsView
            tab={nav.workoutsTab}
            savedWorkout={nav.savedWorkout}
            onShowTab={(tab) => dispatch({ type: "showWorkoutsTab", tab })}
            onGo={go}
            onOpenWorkout={(id) => dispatch({ type: "openWorkout", id })}
            onOpenRide={(id) => dispatch({ type: "openRide", id })}
            listViews={nav.listViews}
            onListView={(tab, view) => dispatch({ type: "setListView", tab, view })}
          />
        ) : null}
        {nav.destination === "builder" ? (
          <BuilderView
            onSaved={(id) => dispatch({ type: "workoutSaved", id })}
            onOpenWorkout={(id) => dispatch({ type: "openWorkout", id })}
          />
        ) : null}
        {nav.destination === "ride" && nav.picking ? (
          <WorkoutsView
            tab="planned"
            savedWorkout={null}
            onShowTab={() => undefined}
            onGo={go}
            onOpenWorkout={(id) => dispatch({ type: "workoutPicked", id })}
            // Pick mode shows the Planned list only.
            onOpenRide={() => undefined}
            listViews={{ ...nav.listViews, planned: nav.pickListView }}
            onListView={(_, view) => dispatch({ type: "setPickListView", view })}
            picking
          />
        ) : nav.destination === "ride" ? (
          <RideView
            onSaved={(id) => dispatch({ type: "rideSaved", id, how: "ended" })}
            onOpenDevices={() => setDevicesOpen(true)}
            bluetooth={phone?.bluetooth ?? null}
            plan={{
              workoutId: nav.rideWorkout,
              rideAgain: nav.rideAgain,
              onPick: () => dispatch({ type: "pickWorkout" }),
              onChoose: (id) => dispatch({ type: "workoutPicked", id }),
              onBuild: () => go("builder"),
            }}
          />
        ) : null}
        {nav.destination === "profile" ? <ProfileView /> : null}
      </main>
      {rideOn ? (
        // Always on the page during a ride, so a screen reader hears the note when it comes.
        <div role="status" className={styles.backNote}>
          {backNote > 0 ? (
            <p>
              {engineState?.state === "hold"
                ? "Use End and save to stop the ride"
                : "Use Pause to stop the ride"}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* At launch: a ride the app's stop cut short, to save or discard (board 22). */}
      <InterruptedRides onSaved={(id) => dispatch({ type: "rideSaved", id, how: "interrupted" })} />
      {/* A workout's or a ride's view fills the screen; its own footer holds its button. */}
      {open || openRide !== null || rideOn ? null : (
        <BottomBar current={nav.destination} onGo={go} />
      )}
    </div>
  );
}
