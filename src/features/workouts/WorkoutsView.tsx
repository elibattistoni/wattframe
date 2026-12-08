import { useEffect, useId, useRef, useState } from "react";
import { useProfile } from "../../app/ProfileContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import type { Destination, WorkoutsTab } from "../../app/navigation";
import { categoryOfWorkout } from "../../domain/category";
import { formatDay, formatMinutes } from "../../domain/dates";
import { totalSeconds, zoneOfBlock } from "../../domain/workout";
import { PrimaryButton } from "../../ui/Button";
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
}

/**
 * The Workouts view: the Planned list, with the workouts saved from the Builder, and the
 * Completed list, which stays empty until rides are recorded.
 */
export function WorkoutsView({ tab, savedWorkout, onShowTab, onGo }: WorkoutsViewProps) {
  const id = useId();
  const { profile, saveFtp } = useProfile();
  const { workouts } = useWorkouts();
  // Newest first. The list is kept in the order of saving, so of two workouts saved in
  // the same instant the later one comes first as well.
  const planned = [...workouts].reverse().sort((a, b) => b.created.localeCompare(a.created));
  const saved = planned.find((workout) => workout.id === savedWorkout);
  // A screen reader announces a status line that changes, not one that arrives with its
  // text: the list comes with an empty message, and the text follows a frame later.
  const [listShown, setListShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setListShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const { ftp } = profile;
  const [settingFtp, setSettingFtp] = useState(false);
  // A new rider: until the FTP is set, the Planned list shows the welcome.
  const firstLaunch = profile.ftp === null;
  const tabRefs = useRef(new Map<WorkoutsTab, HTMLButtonElement>());
  const plannedPanelRef = useRef<HTMLDivElement>(null);
  const wasSettingFtp = useRef(false);
  const counts: Record<WorkoutsTab, number> = { planned: workouts.length, completed: 0 };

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
            {label} <span className={styles.count}>{counts[item]}</span>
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
                    />
                  </li>
                ))}
              </ul>
              <Message
                text={saved && listShown ? "Saved" : null}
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
            <EmptyState
              art={<EmptyRideArt />}
              title="No completed rides yet"
              text="Every ride you finish is saved here, planned or free."
              action={<PrimaryButton onClick={() => onGo("ride")}>Go to Ride</PrimaryButton>}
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
