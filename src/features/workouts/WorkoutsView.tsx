import { useEffect, useId, useRef, useState } from "react";
import { useCompletedRides, type CompletedRides } from "../../app/CompletedRidesContext";
import { useProfile } from "../../app/ProfileContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import type { Destination, WorkoutsTab } from "../../app/navigation";
import { categoryOfWorkout } from "../../domain/category";
import { formatDay, formatMinutes, formatRideDay } from "../../domain/dates";
import { totalSeconds, zoneOfBlock } from "../../domain/workout";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { EmptyBlocksArt, EmptyRideArt } from "../../ui/icons";
import { Message } from "../../ui/Message";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { FirstLaunch } from "./FirstLaunch";
import { WorkoutRow } from "./WorkoutRow";
import styles from "./WorkoutsView.module.css";
import { ViewTitle } from "../../ui/ViewTitle";

const TABS: { tab: WorkoutsTab; label: string }[] = [
  { tab: "planned", label: "Planned" },
  { tab: "completed", label: "Completed" },
];

interface WorkoutsViewProps {
  tab: WorkoutsTab;
  /** The id of the workout that was just saved in the Builder, if the rider came from there. */
  savedWorkout: string | null;
  onShowTab: (tab: WorkoutsTab) => void;
  onGo: (destination: Destination) => void;
  /** Opens a planned workout's own view. */
  onOpenWorkout: (id: string) => void;
  /** Opens a completed ride's own view. */
  onOpenRide: (id: string) => void;
}

/**
 * The Workouts view: the Planned list, with the workouts saved from the Builder, and the
 * Completed list, with the rides the engine recorded.
 */
export function WorkoutsView({
  tab,
  savedWorkout,
  onShowTab,
  onGo,
  onOpenWorkout,
  onOpenRide,
}: WorkoutsViewProps) {
  const id = useId();
  const { profile, saveFtp } = useProfile();
  const { workouts, refresh } = useWorkouts();
  // A save that failed may have reached the phone all the same: the list is read again.
  useEffect(() => void refresh(), [refresh]);
  // Rides are recorded and removed elsewhere (the Ride views): read every time the view
  // opens, and again whenever a ride ends while it is open.
  const { completed, reload, follow } = useCompletedRides();
  useEffect(() => follow(), [follow]);
  // Newest first. The list is kept in the order of saving, so of two workouts saved in
  // the same instant the later one comes first as well.
  const planned = [...workouts].reverse().sort((a, b) => b.created.localeCompare(a.created));
  const saved = planned.find((workout) => workout.id === savedWorkout);
  const { ftp } = profile;
  const [settingFtp, setSettingFtp] = useState(false);
  // A new rider: until the FTP is set, the Planned list shows the welcome.
  const firstLaunch = profile.ftp === null;
  const tabRefs = useRef(new Map<WorkoutsTab, HTMLButtonElement>());
  const plannedPanelRef = useRef<HTMLDivElement>(null);
  const wasSettingFtp = useRef(false);
  const counts: Record<WorkoutsTab, number | null> = {
    planned: workouts.length,
    // Not known until the rides are read.
    completed: completed.status === "ready" ? completed.rides.length : null,
  };

  // Saving the first FTP replaces the welcome, and with it the button that opened the sheet:
  // the browser has nothing to return the focus to. The list that took its place gets it.
  // After "Not now" the button is still there and the browser returns the focus itself.
  useEffect(() => {
    if (wasSettingFtp.current && !settingFtp && !firstLaunch) {
      plannedPanelRef.current?.focus({ preventScroll: true });
    }
    wasSettingFtp.current = settingFtp;
  }, [settingFtp, firstLaunch]);

  // Arrow keys move between the tabs, as in any tab list.
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const other: WorkoutsTab = tab === "planned" ? "completed" : "planned";
    onShowTab(other);
    tabRefs.current.get(other)?.focus();
    event.preventDefault();
  }

  return (
    <>
      <ViewTitle>Workouts</ViewTitle>
      {/* The key handler is on the tab list; the tabs inside it take the focus. */}
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
      <div role="tablist" aria-label="Workouts" className={styles.tabs} onKeyDown={onKeyDown}>
        {TABS.map(({ tab: item, label }) => (
          <button
            key={item}
            ref={(element) => {
              if (element) tabRefs.current.set(item, element);
              else tabRefs.current.delete(item);
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${item}`}
            aria-selected={item === tab}
            aria-controls={`${id}-panel-${item}`}
            tabIndex={item === tab ? 0 : -1}
            className={styles.tab}
            onClick={() => onShowTab(item)}
          >
            {label}
            {counts[item] === null ? null : (
              <>
                {" "}
                <span className={styles.count}>{counts[item]}</span>
              </>
            )}
          </button>
        ))}
      </div>

      {TABS.map(({ tab: item }) => (
        // Focusable, as the ARIA tabs pattern asks when a panel starts with text:
        // the Tab key then stops on the panel before its button.
        <div
          key={item}
          ref={item === "planned" ? plannedPanelRef : undefined}
          role="tabpanel"
          id={`${id}-panel-${item}`}
          aria-labelledby={`${id}-tab-${item}`}
          hidden={item !== tab}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className={styles.panel}
        >
          {item === "planned" && firstLaunch ? (
            <FirstLaunch onSetFtp={() => setSettingFtp(true)} />
          ) : item === "planned" && ftp !== null && planned.length > 0 ? (
            <>
              <ul aria-label="Planned workouts" className={styles.list}>
                {planned.map((workout) => (
                  <li key={workout.id}>
                    <WorkoutRow
                      name={workout.name}
                      category={categoryOfWorkout(workout.blocks, ftp)}
                      duration={formatMinutes(totalSeconds(workout.blocks))}
                      shape={workout.blocks.map((block) => ({
                        zone: zoneOfBlock(block, ftp).id,
                        seconds: block.seconds,
                      }))}
                      dates={[`Created ${formatDay(workout.created)}`]}
                      isNew={workout.id === savedWorkout}
                      onOpen={() => onOpenWorkout(workout.id)}
                      focusId={`workout-${workout.id}`}
                    />
                  </li>
                ))}
              </ul>
              <Message
                text={saved ? "Saved" : null}
                detail={saved ? `${saved.name} is in Planned` : undefined}
              />
            </>
          ) : item === "planned" ? (
            <EmptyState
              art={<EmptyBlocksArt />}
              title="No planned workouts yet"
              text="Build a workout from power zones, or import a .zwo file."
              action={
                <PrimaryButton onClick={() => onGo("builder")}>Open the Builder</PrimaryButton>
              }
            />
          ) : (
            <CompletedPanel
              completed={completed}
              onRetry={reload}
              onGo={onGo}
              onOpenRide={onOpenRide}
            />
          )}
        </div>
      ))}

      {settingFtp ? (
        <EditFtpSheet current={null} onSave={saveFtp} onClose={() => setSettingFtp(false)} />
      ) : null}
    </>
  );
}

interface CompletedPanelProps {
  completed: CompletedRides;
  onRetry: () => void;
  onGo: (destination: Destination) => void;
  onOpenRide: (id: string) => void;
}

/** The Completed tab: the recorded rides, newest first, or why there are none to show. */
function CompletedPanel({ completed, onRetry, onGo, onOpenRide }: CompletedPanelProps) {
  // While the rides are read the tab stays empty: a phone lists them in a moment, and the
  // Empty state would be wrong if there are some.
  if (completed.status === "loading") return null;
  if (completed.status === "failed") {
    return (
      <EmptyState
        art={<EmptyRideArt />}
        title="Rides could not be read"
        text="Your rides are still on the phone. Try again in a moment."
        action={<SecondaryButton onClick={onRetry}>Try again</SecondaryButton>}
      />
    );
  }
  if (completed.rides.length === 0) {
    return (
      <EmptyState
        art={<EmptyRideArt />}
        title="No completed rides yet"
        text="Every ride you finish is saved here, planned or free."
        action={<PrimaryButton onClick={() => onGo("ride")}>Go to Ride</PrimaryButton>}
      />
    );
  }
  return (
    <ul aria-label="Completed workouts" className={styles.list}>
      {completed.rides.map((ride) => (
        <li key={ride.id}>
          <WorkoutRow
            name={ride.name}
            category={ride.category}
            duration={formatMinutes(ride.seconds)}
            shape={ride.shape}
            dates={[formatRideDay(ride.startedWallMs)]}
            onOpen={() => onOpenRide(ride.id)}
            focusId={`ride-${ride.id}`}
          />
        </li>
      ))}
    </ul>
  );
}
