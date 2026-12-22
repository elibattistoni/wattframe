import { useEffect, useRef, useState } from "react";
import { useDoneByWorkout } from "../../app/CompletedRidesContext";
import { useEngine } from "../../app/EngineContext";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { useWorkouts } from "../../app/WorkoutsContext";
import { categoryOfWorkout } from "../../domain/category";
import { formatDay, formatMinutes } from "../../domain/dates";
import { workoutFtp } from "../../domain/ftp";
import { byLatestActivity, doneDay } from "../../domain/plannedDone";
import { totalSeconds } from "../../domain/workout";
import { ZONES } from "../../domain/zones";
import { SecondaryButton } from "../../ui/Button";
import { ChevronRightIcon } from "../../ui/icons";
import { Message } from "../../ui/Message";
import { MetaParts } from "../../ui/MetaParts";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import type { BluetoothState } from "../../platform/devices";
import type { Workout } from "../../storage/workoutFiles";
import { ProfileGraph } from "../workouts/ProfileGraph";
import { planRequest, START_REFUSED, startFailed, type RideWorkout } from "./planStart";
import type { BeforeStart } from "./RideAlertsSheet";
import { PlayIcon } from "./rideIcons";
import { checkTrainer, START_HINT, TrainerNotice } from "./TrainerCheck";
import shared from "./RideReadyView.module.css";
import styles from "./PlannedPanel.module.css";

/** How many workouts "Choose a workout" offers. */
const RECENT = 3;

/** The key of a problem told for the workout of "Ride again": no workout id looks like it. */
const RIDE_AGAIN = "ride-again";

export interface PlannedPanelProps {
  /** The workout chosen for this tab, by id. One that is no longer there counts as none. */
  workoutId: string | null;
  /**
   * The workout "Ride again" took from a completed ride: shown and ridden in place of the
   * chosen one, until another is chosen.
   */
  rideAgain?: RideWorkout | null;
  /** "Pick another" and "All planned workouts": the Planned list in Pick mode. */
  onPick: () => void;
  /** A tap on one of the recent workouts. */
  onChoose: (id: string) => void;
  /** No planned workouts at all: the Builder makes one. */
  onBuild: () => void;
}

interface PlannedPanelOwnProps extends PlannedPanelProps {
  /**
   * The last ride was ended with "End and save", or ended by itself: "partly" says that the
   * phone could not store all of it. A ride saved whole opens in its own view instead.
   */
  saved?: "whole" | "partly" | null;
  /** The rider tapped Start: what the view said about the last ride is old news. */
  onStart?: () => void;
  /** The Ride alerts gate both tabs share (`RideReadyView`): whether the ride may start. */
  beforeStart: BeforeStart;
  /** "Connect" while the trainer is not connected: the Devices sheet. */
  onOpenDevices: () => void;
  /** The phone's Bluetooth; null until read. */
  bluetooth: BluetoothState | null;
  /**
   * The tab is the one shown. Both tabs stay mounted: the hidden one does not read the
   * completed rides for the recent workouts' "Done …".
   */
  shown?: boolean;
}

/**
 * The "Planned workout" tab of the Ride ready view: the chosen workout, its graph and
 * "Start workout"; with none chosen, the most recent planned workouts to choose from.
 * Watts come from the FTP: without one no workout can be shown, so none counts as chosen.
 */
export function PlannedPanel({
  workoutId,
  rideAgain = null,
  onPick,
  onChoose,
  onBuild,
  saved = null,
  onStart,
  beforeStart,
  onOpenDevices,
  bluetooth,
  shown = true,
}: PlannedPanelOwnProps) {
  const { profile, saveFtp } = useProfile();
  const { workouts } = useWorkouts();
  const { state, refresh, startRide, starting } = useEngine();
  const { blockAlerts } = useRideSettings().settings;
  const { ftp } = profile;
  const chosen: RideWorkout | undefined =
    ftp === null ? undefined : (rideAgain ?? workouts.find((workout) => workout.id === workoutId));
  // What a problem is told for: the chosen workout. One from "Ride again" is no planned
  // workout of the list, and the only one of its kind at a time.
  const chosenKey =
    chosen === undefined ? null : chosen === rideAgain ? RIDE_AGAIN : (chosen.id ?? RIDE_AGAIN);
  // Why the last start did not happen, for the workout it was for: choosing another one
  // makes it old news.
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const trainer = checkTrainer(state, bluetooth);

  async function start() {
    // While a start is on its way a tap does nothing: its answer belongs to the workout it
    // was sent for, maybe not the one chosen now (EngineProvider still sends one start).
    if (starting || !chosen || chosenKey === null || ftp === null || trainer !== "usable") return;
    const workout = chosen;
    const key = chosenKey;
    setProblem(null);
    // Before the first ride on a real trainer, the Ride alerts sheet (Android 13 and later).
    const allowed = beforeStart();
    if (allowed !== true && !(await allowed)) return;
    onStart?.();
    try {
      const { result } = await startRide(planRequest(workout, ftp, blockAlerts));
      // A ride that was already running is shown, not started again. Either way the view
      // follows the engine: it reads the state now rather than wait for an update.
      if (result === "started" || result === "already_riding") refresh();
      else setProblem({ id: key, text: START_REFUSED[result] });
    } catch (error) {
      setProblem({ id: key, text: startFailed(error) });
    }
  }
  const shownProblem =
    chosenKey !== null && problem !== null && problem.id === chosenKey ? problem.text : null;
  const [settingFtp, setSettingFtp] = useState(false);

  // Saving the FTP replaces "Set your FTP", the button that opened the sheet, with the
  // recent list: the browser has nothing to return the focus to, so the title gets it.
  // After "Not now" the button is still there and the browser returns the focus itself.
  const chooseTitleRef = useRef<HTMLHeadingElement>(null);
  const wasSettingFtp = useRef(false);
  useEffect(() => {
    if (wasSettingFtp.current && !settingFtp && ftp !== null) {
      chooseTitleRef.current?.focus();
    }
    wasSettingFtp.current = settingFtp;
  }, [settingFtp, ftp]);

  // A workout chosen from the recent list replaces the list, and the button that had the
  // focus with it: the focus goes to the chosen workout's name.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusChosen = useRef(false);
  useEffect(() => {
    if (!focusChosen.current || !chosen) return;
    focusChosen.current = false;
    titleRef.current?.focus();
  }, [chosen]);

  function chooseRecent(id: string) {
    focusChosen.current = true;
    onChoose(id);
  }

  return (
    <>
      {chosen && ftp !== null ? (
        <Chosen
          workout={chosen}
          // A workout with a custom FTP is ridden at it, the others at the Profile's.
          ftp={workoutFtp(chosen.ftp, ftp)}
          onPick={onPick}
          titleRef={titleRef}
        />
      ) : (
        <NoneChosen
          shown={shown}
          ftp={ftp}
          onChoose={chooseRecent}
          onPick={onPick}
          onBuild={onBuild}
          onSetFtp={() => setSettingFtp(true)}
          titleRef={chooseTitleRef}
        />
      )}

      <div className={shared.startBar}>
        {/* Not on the design: a saved ride opens in its own view; this is when it could not be stored whole. */}
        <Message
          text={
            saved === "partly" ? "The ride ended, but the phone could not store all of it" : null
          }
          tone="problem"
          placement="bar"
        />
        {shownProblem ? (
          <p role="alert" className={shared.problem}>
            {shownProblem}
          </p>
        ) : null}
        <TrainerNotice state={state} onOpenDevices={onOpenDevices} bluetooth={bluetooth} />
        <p className={shared.hint}>{chosen ? START_HINT[trainer] : "Choose a workout to start."}</p>
        <button
          type="button"
          className={shared.start}
          disabled={!chosen || trainer !== "usable"}
          // While the start is on its way the button keeps its look and the focus.
          aria-disabled={starting || undefined}
          onClick={() => void start()}
        >
          <PlayIcon />
          Start workout
        </button>
      </div>

      {settingFtp ? (
        <EditFtpSheet current={null} onSave={saveFtp} onClose={() => setSettingFtp(false)} />
      ) : null}
    </>
  );
}

interface ChosenProps {
  workout: RideWorkout;
  /** The FTP its watts come from. */
  ftp: number;
  onPick: () => void;
  titleRef: React.Ref<HTMLHeadingElement>;
}

function Chosen({ workout, ftp, onPick, titleRef }: ChosenProps) {
  const category = ZONES.find((zone) => zone.id === categoryOfWorkout(workout.blocks, ftp));
  return (
    <section className={styles.chosen} aria-label="Selected workout">
      <div className={styles.head}>
        <div className={styles.names}>
          <h2 ref={titleRef} className={`${shared.title} ${styles.name}`} tabIndex={-1}>
            {workout.name}
          </h2>
          <p className={styles.meta}>
            <span className={styles.dot} data-zone={category?.id} aria-hidden="true" />
            <MetaParts
              parts={[
                category?.name ?? "",
                formatMinutes(totalSeconds(workout.blocks)),
                `FTP ${ftp} W`,
              ]}
            />
          </p>
        </div>
        <button type="button" className={styles.pick} onClick={onPick}>
          <span className={styles.pickBox}>Pick another</span>
        </button>
      </div>
      <div className={styles.graph}>
        <ProfileGraph blocks={workout.blocks} ftp={ftp} />
      </div>
    </section>
  );
}

interface NoneChosenProps {
  shown: boolean;
  ftp: number | null;
  onChoose: (id: string) => void;
  onPick: () => void;
  onBuild: () => void;
  onSetFtp: () => void;
  titleRef: React.Ref<HTMLHeadingElement>;
}

function NoneChosen({
  shown,
  ftp,
  onChoose,
  onPick,
  onBuild,
  onSetFtp,
  titleRef,
}: NoneChosenProps) {
  const { workouts } = useWorkouts();
  // Null until the completed rides are read: the rows then say when each was created. They
  // are read only while the recent workouts can be seen.
  const done = useDoneByWorkout({ follow: shown && ftp !== null && workouts.length > 0 });
  // Newest first, as the Planned list opens: by latest activity (last done, else created).
  const recent = byLatestActivity(workouts, done ?? new Map()).slice(0, RECENT);
  const recentIds = recent.map((workout) => workout.id).join(" ");

  // The rows can change when the rides are read: a workout ridden lately comes into the
  // three. If the row that had the focus is gone with it, the focus goes to the title
  // rather than to nowhere.
  const sectionRef = useRef<HTMLElement>(null);
  const focusedRow = useRef<string | null>(null);
  useEffect(() => {
    const id = focusedRow.current;
    if (id === null || recentIds.split(" ").includes(id)) return;
    focusedRow.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      sectionRef.current?.querySelector<HTMLElement>("h2")?.focus();
    }
  }, [recentIds]);
  const dateOf = (workout: Workout) => {
    if (done === null) return `Created ${formatDay(workout.created)}`;
    const ridden = done.get(workout.id);
    return ridden === undefined ? "Never done" : doneDay(ridden);
  };

  return (
    <section ref={sectionRef} className={styles.none} aria-labelledby="ride-choose-title">
      <h2 ref={titleRef} id="ride-choose-title" className={styles.chooseTitle} tabIndex={-1}>
        Choose a workout
      </h2>
      {recent.length > 0 && ftp === null ? (
        // Not on the design: the profile was lost but the workouts were not. Their watts
        // need an FTP before one can be chosen.
        <>
          <p className={shared.text}>
            Set your FTP to ride a planned workout: its watts come from it.
          </p>
          <SecondaryButton onClick={onSetFtp}>Set your FTP</SecondaryButton>
        </>
      ) : ftp === null || recent.length === 0 ? (
        // Not on the design: with nothing to choose from, the way to make a workout.
        <>
          <p className={shared.text}>No planned workouts yet. Build one in the Builder.</p>
          <SecondaryButton onClick={onBuild}>Open the Builder</SecondaryButton>
        </>
      ) : (
        <>
          <p className={shared.text}>
            Your most recent planned workouts. The full list is in Workouts.
          </p>
          <ul className={styles.recent} aria-label="Recent planned workouts">
            {recent.map((workout) => {
              const category = ZONES.find(
                (zone) =>
                  zone.id === categoryOfWorkout(workout.blocks, workoutFtp(workout.ftp, ftp)),
              );
              return (
                <li key={workout.id}>
                  <button
                    type="button"
                    className={styles.row}
                    onClick={() => onChoose(workout.id)}
                    onFocus={() => (focusedRow.current = workout.id)}
                    // A row taken away may blur with no element to go to: it is still known.
                    onBlur={(event) => {
                      if (event.relatedTarget !== null) focusedRow.current = null;
                    }}
                  >
                    <span className={styles.rowText}>
                      <span className={styles.rowName}>{workout.name}</span>
                      <span className={styles.rowMeta}>
                        <span className={styles.dot} data-zone={category?.id} aria-hidden="true" />
                        <MetaParts
                          parts={[
                            category?.name ?? "",
                            formatMinutes(totalSeconds(workout.blocks)),
                          ]}
                        />
                      </span>
                    </span>
                    <span className={styles.rowDate}>{dateOf(workout)}</span>
                    <ChevronRightIcon size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className={styles.all} onClick={onPick}>
            All planned workouts
            <ChevronRightIcon size={18} />
          </button>
        </>
      )}
    </section>
  );
}
