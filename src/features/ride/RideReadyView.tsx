import { useId, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { formatRange, ZONES, zoneRanges, type Zone } from "../../domain/zones";
import type { StartResult } from "../../platform/engine";
import type { RideReadyMode } from "../../storage/rideFile";
import { Message } from "../../ui/Message";
import { ZoneFill } from "../../ui/ZoneBadge";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { freeRideInfo, freeTarget, WARM_UP, warmUpWatts, type FreeStart } from "./freeStart";
import { PlayIcon, WarmUpShape } from "./rideIcons";
import styles from "./RideReadyView.module.css";

const TABS: { mode: RideReadyMode; label: string }[] = [
  { mode: "plan", label: "Planned workout" },
  { mode: "free", label: "Free ride" },
];

/** What the rider is told when a start was refused. Not on the design. */
const REFUSED: Record<Exclude<StartResult, "started" | "already_riding">, string> = {
  not_in_front: "The ride did not start because WattFrame left the screen. Start it again.",
  trainer_not_ready: "The trainer is not ready yet. Try again in a moment.",
  invalid_setup: "The ride could not start. Try again.",
};

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null ? (error as { code?: unknown }).code : null;
}

/** "56–75% FTP": a zone's range when there is no FTP to turn it into watts. */
function percentRange(zone: Zone): string {
  const index = ZONES.indexOf(zone);
  const from = index <= 0 ? 0 : (ZONES[index - 1]?.upTo ?? 0) + 1;
  return zone.upTo === null ? `Over ${from - 1}% FTP` : `${from}–${zone.upTo}% FTP`;
}

interface RideReadyViewProps {
  /**
   * The ride shown before was ended with "End and save": "whole" says "Ride saved";
   * "partly" says that the phone could not store all of it (the engine counted write
   * errors). Temporary, until the completed workout view (R0.2 slice 7) takes that place.
   */
  saved?: "whole" | "partly" | null;
  /** The rider tapped Start: what the view said about the last ride is old news. */
  onStart?: () => void;
}

/**
 * The Ride ready view: the screen before every ride. Two tabs, "Planned workout" and
 * "Free ride"; it opens on the one chosen last. In free mode the rider picks how the ride
 * starts (the warm-up, or steady in a zone) and starts it. Without an FTP, Start asks for
 * one first: every watt target comes from it.
 */
export function RideReadyView({ saved = null, onStart }: RideReadyViewProps) {
  const id = useId();
  const { settings, chooseMode } = useRideSettings();
  const mode = settings.mode;
  const tabRefs = useRef(new Map<RideReadyMode, HTMLButtonElement>());

  // Arrow keys move between the tabs, as in any tab list.
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const other: RideReadyMode = mode === "plan" ? "free" : "plan";
    chooseMode(other);
    tabRefs.current.get(other)?.focus();
    event.preventDefault();
  }

  return (
    <>
      {/* The key handler is on the tab list; the tabs inside it take the focus. */}
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
      <div role="tablist" aria-label="Ride mode" className={styles.tabs} onKeyDown={onKeyDown}>
        {TABS.map(({ mode: item, label }) => (
          <button
            key={item}
            ref={(element) => {
              if (element) tabRefs.current.set(item, element);
              else tabRefs.current.delete(item);
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${item}`}
            aria-selected={item === mode}
            aria-controls={`${id}-panel-${item}`}
            tabIndex={item === mode ? 0 : -1}
            className={styles.tab}
            onClick={() => chooseMode(item)}
          >
            {label}
          </button>
        ))}
      </div>

      {/*
       * Both panels stay mounted and the other one is hidden, as in the Workouts view: the
       * chosen start, and a start on its way, survive a look at the other tab. Focusable, as
       * the ARIA tabs pattern asks when a panel starts with text.
       */}
      {TABS.map(({ mode: item }) => (
        <div
          key={item}
          role="tabpanel"
          id={`${id}-panel-${item}`}
          aria-labelledby={`${id}-tab-${item}`}
          hidden={item !== mode}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className={styles.panel}
        >
          {item === "free" ? <FreeRidePanel saved={saved} onStart={onStart} /> : <PlannedPanel />}
        </div>
      ))}
    </>
  );
}

/** Until planned workouts can be ridden (R0.2 slice 11). The text is not on the design. */
function PlannedPanel() {
  return (
    <div className={styles.intro}>
      <h2 className={styles.title} tabIndex={-1}>
        Planned workout
      </h2>
      <p className={styles.text}>
        Riding a planned workout comes in a later version. For now, choose Free ride.
      </p>
    </div>
  );
}

function FreeRidePanel({ saved, onStart }: RideReadyViewProps) {
  const name = useId();
  const { profile, saveFtp } = useProfile();
  const { state, refresh, startRide, starting } = useEngine();
  const { ftp } = profile;
  const [choice, setChoice] = useState<FreeStart>("warm-up");
  const [settingFtp, setSettingFtp] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The trainer must be connected before a ride can start. In R0.2 it is simulated and
  // connected when the app starts; until the state is read, the engine decides.
  const trainerReady = state === null || state.trainer === "ready";
  const ranges = ftp === null ? null : zoneRanges(ftp);
  const warmUp = ftp === null ? null : warmUpWatts(ftp);

  function choose(next: FreeStart) {
    setChoice(next);
    setProblem(null);
  }

  async function start() {
    // A start already on its way is not sent again (see EngineProvider): a second tap
    // waits for the same answer.
    if (!trainerReady) return;
    if (ftp === null) {
      setSettingFtp(true);
      return;
    }
    setProblem(null);
    onStart?.();
    try {
      const { result } = await startRide({
        mode: "free",
        target: freeTarget(choice, ftp),
        ftp,
        info: freeRideInfo(),
      });
      // A ride that was already running is shown, not started again. Either way the view
      // follows the engine: it reads the state now rather than wait for an update.
      if (result === "started" || result === "already_riding") refresh();
      else setProblem(REFUSED[result]);
    } catch (error) {
      setProblem(
        errorCode(error) === "RECORDING_FAILED"
          ? "The phone could not store the ride, so it did not start. Try again."
          : "The ride could not start. Try again.",
      );
    }
  }

  return (
    <>
      <div className={styles.intro}>
        <h2 className={styles.title} tabIndex={-1}>
          Free ride
        </h2>
        <p className={styles.text}>
          No plan: pick a zone whenever you like while riding. Each change is added to your ride
          history.
        </p>
        {/* Not on the design: until real devices arrive (R0.3) every ride is simulated. */}
        <p className={styles.note}>
          For now WattFrame rides with a simulated trainer and heart rate monitor.
        </p>
      </div>

      <div className={styles.footer}>
        <fieldset className={styles.choices}>
          <legend className={styles.label}>Start with</legend>
          <label className={`${styles.tile} ${styles.wide}`}>
            <input
              type="radio"
              name={name}
              className="visually-hidden"
              checked={choice === "warm-up"}
              onChange={() => choose("warm-up")}
            />
            <WarmUpShape />
            <span>
              <strong className={styles.tileName}>Warm-up</strong>{" "}
              <span className={styles.tileDetail}>
                Power ramps up · {WARM_UP.seconds / 60} min,{" "}
                {warmUp === null
                  ? `${WARM_UP.fromPercent}→${WARM_UP.toPercent}% FTP`
                  : `${warmUp.from}→${warmUp.to} W`}
              </span>
            </span>
          </label>
          <span className={styles.label}>Steady in a zone</span>
          <div className={styles.grid}>
            {ZONES.map((zone, index) => {
              const range = ranges?.[index];
              return (
                <label key={zone.id} className={styles.tile}>
                  <input
                    type="radio"
                    name={name}
                    className="visually-hidden"
                    checked={choice === zone.id}
                    onChange={() => choose(zone.id)}
                  />
                  <ZoneFill zone={zone} />
                  <span>
                    <strong className={styles.tileName}>{zone.name}</strong>{" "}
                    <span className={styles.tileDetail}>
                      {range ? `${formatRange(range)} W` : percentRange(zone)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      </div>

      {/* Pinned to the bottom of the view: on a short phone the tiles scroll, Start stays. */}
      <div className={styles.startBar}>
        {/* Not on the design: the completed workout view (R0.2 slice 7) will replace it. */}
        <Message
          text={
            saved === "whole"
              ? "Ride saved"
              : saved === "partly"
                ? "The ride ended, but the phone could not store all of it"
                : null
          }
          tone={saved === "partly" ? "problem" : "done"}
          placement="bar"
        />
        {problem ? (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        ) : null}
        <p className={styles.hint}>
          {trainerReady
            ? "Start pedalling first. Resistance builds over 3 seconds."
            : "Waiting for the trainer to connect."}
        </p>
        <button
          type="button"
          className={styles.start}
          disabled={!trainerReady}
          // While the start is on its way the button keeps its look and the focus.
          aria-disabled={starting || undefined}
          onClick={() => void start()}
        >
          <PlayIcon />
          Start free ride
        </button>
      </div>

      {settingFtp ? (
        <EditFtpSheet current={null} onSave={saveFtp} onClose={() => setSettingFtp(false)} />
      ) : null}
    </>
  );
}
