import { useEffect, useId, useRef, useState } from "react";
import {
  useCompletedRides,
  useDoneByWorkout,
  type CompletedRides,
} from "../../app/CompletedRidesContext";
import { useEngine } from "../../app/EngineContext";
import { useProfile } from "../../app/ProfileContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import type { Destination, WorkoutsTab } from "../../app/navigation";
import { categoryOfWorkout, type Category } from "../../domain/category";
import { formatDay, formatMinutes, formatRideDay } from "../../domain/dates";
import { workoutFtp } from "../../domain/ftp";
import { viewOf, type ListView, type SortOrder } from "../../domain/listOrder";
import { byLatestActivity, doneDay } from "../../domain/plannedDone";
import {
  isIntervals,
  isRamp,
  totalSeconds,
  zoneOfStep,
  zonesOfEnds,
  type Block,
} from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import { PrimaryButton, SecondaryButton } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { EmptyBlocksArt, EmptyRideArt } from "../../ui/icons";
import { Message } from "../../ui/Message";
import { AddDeviceSheet } from "../devices/AddDeviceSheet";
import { deviceName } from "../devices/deviceTexts";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { FirstLaunch } from "./FirstLaunch";
import { ListControls } from "./ListControls";
import { SortSheet } from "./SortSheet";
import { WorkoutRow, type ThumbPart } from "./WorkoutRow";
import styles from "./WorkoutsView.module.css";
import { ViewTitle } from "../../ui/ViewTitle";

const TABS: { tab: WorkoutsTab; label: string }[] = [
  { tab: "planned", label: "Planned" },
  { tab: "completed", label: "Completed" },
];

/** Under the Sort sheet's choices: what a list's dates are. */
const SORT_NOTES: Record<WorkoutsTab, string> = {
  planned:
    "Planned workouts are dated by their latest activity: last done, or created if never done.",
  completed: "Completed workouts are dated by the day they were ridden.",
};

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
  /** The category chip and the order of each list. */
  listViews: Record<WorkoutsTab, ListView>;
  onListView: (tab: WorkoutsTab, view: ListView) => void;
  /**
   * Pick mode: the Planned list alone, to choose the Ride ready view's workout. No tabs; a
   * tap on a workout chooses it (`onOpenWorkout`) instead of opening its view.
   */
  picking?: boolean;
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
  listViews,
  onListView,
  picking = false,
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
  // Followed just above: the hook does not follow them a second time.
  const done = useDoneByWorkout({ follow: false });
  // Newest first, by latest activity (last done, else created). Until the rides are read,
  // by creation.
  const planned = byLatestActivity(workouts, done ?? new Map());
  const doneOf = (workoutId: string) => {
    const ridden = done?.get(workoutId);
    return ridden === undefined ? undefined : doneDay(ridden);
  };
  const saved = planned.find((workout) => workout.id === savedWorkout);
  const { ftp } = profile;
  const [settingFtp, setSettingFtp] = useState(false);
  /** The first launch's "Connect your trainer" opened the Add device sheet. */
  const [addingTrainer, setAddingTrainer] = useState(false);
  const devices = useEngine().state?.devices ?? null;
  /** The list whose Sort sheet is open. */
  const [sorting, setSorting] = useState<WorkoutsTab | null>(null);
  const showCategory = (list: WorkoutsTab) => (category: Category | null) =>
    onListView(list, { ...listViews[list], category });
  const showSorted = (list: WorkoutsTab) => (sort: SortOrder) =>
    onListView(list, { ...listViews[list], sort });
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

  // The Planned list, under its tab or, in Pick mode, on its own.
  const plannedBody = firstLaunch ? (
    <FirstLaunch
      onSetFtp={() => setSettingFtp(true)}
      trainerStep={
        devices?.available
          ? {
              onConnect: () => setAddingTrainer(true),
              trainer: devices.trainer && deviceName("trainer", devices.trainer),
            }
          : null
      }
    />
  ) : ftp !== null && planned.length > 0 ? (
    <>
      <ListControls
        view={listViews.planned}
        onCategory={showCategory("planned")}
        onSort={() => setSorting("planned")}
      />
      <FilteredList
        label="Planned workouts"
        items={planned.map((workout) => {
          // A workout with a custom FTP is shown at it, the others at the Profile's.
          const atFtp = workoutFtp(workout.ftp, ftp);
          return { ...workout, atFtp, category: categoryOfWorkout(workout.blocks, atFtp) };
        })}
        view={listViews.planned}
        row={(workout) => (
          <li key={workout.id}>
            <WorkoutRow
              name={workout.name}
              category={workout.category}
              duration={formatMinutes(totalSeconds(workout.blocks))}
              shape={plannedShape(workout.blocks, workout.atFtp)}
              dates={[`Created ${formatDay(workout.created)}`]}
              done={doneOf(workout.id)}
              isNew={workout.id === savedWorkout}
              onOpen={() => onOpenWorkout(workout.id)}
              focusId={`workout-${workout.id}`}
            />
          </li>
        )}
      />
      <Message
        text={saved ? "Saved" : null}
        detail={saved ? `${saved.name} is in Planned` : undefined}
      />
    </>
  ) : (
    <EmptyState
      art={<EmptyBlocksArt />}
      title="No planned workouts yet"
      text="Build a workout from power zones, or import a .zwo file."
      action={<PrimaryButton onClick={() => onGo("builder")}>Open the Builder</PrimaryButton>}
    />
  );

  const sheets = (
    <>
      {sorting ? (
        <SortSheet
          current={listViews[sorting].sort}
          note={SORT_NOTES[sorting]}
          onChoose={showSorted(sorting)}
          onClose={() => setSorting(null)}
        />
      ) : null}
      {settingFtp ? (
        <EditFtpSheet current={null} onSave={saveFtp} onClose={() => setSettingFtp(false)} />
      ) : null}
      {addingTrainer ? <AddDeviceSheet onClose={() => setAddingTrainer(false)} /> : null}
    </>
  );

  if (picking) {
    return (
      <>
        <div className={styles.pickHead}>
          <h1 className={styles.pickTitle} tabIndex={-1}>
            Choose a workout
          </h1>
          <p className={styles.pickText}>Tap a planned workout to ride it.</p>
        </div>
        <div ref={plannedPanelRef} className={styles.panel}>
          {plannedBody}
        </div>
        {sheets}
      </>
    );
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
          {item === "planned" ? (
            plannedBody
          ) : (
            <CompletedPanel
              completed={completed}
              view={listViews.completed}
              onCategory={showCategory("completed")}
              onSort={() => setSorting("completed")}
              onRetry={reload}
              onGo={onGo}
              onOpenRide={onOpenRide}
            />
          )}
        </div>
      ))}

      {sheets}
    </>
  );
}

interface FilteredListProps<T> {
  label: string;
  /** Newest first. */
  items: readonly T[];
  view: ListView;
  row: (item: T) => React.ReactNode;
}

/** A list as its chip and order ask, or a line that says the chip leaves nothing. */
function FilteredList<T extends { name: string; category: Category }>({
  label,
  items,
  view,
  row,
}: FilteredListProps<T>) {
  const shown = viewOf(items, view);
  if (shown.length === 0) {
    const category = ZONES.find((zone) => zone.id === view.category)?.name ?? "";
    return <p className={styles.none}>No {category} workouts</p>;
  }
  return (
    <ul aria-label={label} className={styles.list}>
      {shown.map(row)}
    </ul>
  );
}

interface CompletedPanelProps {
  completed: CompletedRides;
  view: ListView;
  onCategory: (category: Category | null) => void;
  onSort: () => void;
  onRetry: () => void;
  onGo: (destination: Destination) => void;
  onOpenRide: (id: string) => void;
}

/** The Completed tab: the recorded rides, newest first, or why there are none to show. */
function CompletedPanel({
  completed,
  view,
  onCategory,
  onSort,
  onRetry,
  onGo,
  onOpenRide,
}: CompletedPanelProps) {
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
    <>
      <ListControls view={view} onCategory={onCategory} onSort={onSort} />
      <FilteredList
        label="Completed workouts"
        items={completed.rides}
        view={view}
        row={(ride) => (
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
        )}
      />
    </>
  );
}

/** Keep each ramp intact, even when it crosses several zones. */
function plannedShape(blocks: readonly Block[], ftp: number): ThumbPart[] {
  return blocks.flatMap<ThumbPart>((block) => {
    const { start, end } = zonesOfEnds(block, ftp);
    if (isIntervals(block)) {
      const round = block.steps.map((step) => ({ ...step, zone: zoneOfStep(step, ftp).id }));
      return Array.from({ length: block.repeats }, () => round).flat();
    }
    if (!isRamp(block)) return { zone: start.id, seconds: block.seconds, power: block.power };
    const { type, from, to, seconds } = block;
    return { zone: start.id, seconds, ramp: { type, from, to, endZone: end.id } };
  });
}
