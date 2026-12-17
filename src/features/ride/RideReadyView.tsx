import { useId, useRef, useState } from "react";
import { useEngine } from "../../app/EngineContext";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { formatRange, ZONES, zoneRanges, type Zone } from "../../domain/zones";
import type { BluetoothState } from "../../platform/devices";
import type { RideReadyMode } from "../../storage/rideFile";
import { Message } from "../../ui/Message";
import { ZoneFill } from "../../ui/ZoneBadge";
import { EditFtpSheet } from "../profile/EditFtpSheet";
import { PlannedPanel, type PlannedPanelProps } from "./PlannedPanel";
import { useRideAlertsGate, type BeforeStart } from "./RideAlertsSheet";
import { freeRideInfo, freeTarget, WARM_UP, warmUpWatts, type FreeStart } from "./freeStart";
import { withTexts } from "./noticeTexts";
import { START_REFUSED, startFailed } from "./planStart";
import { PlayIcon, WarmUpShape } from "./rideIcons";
import { checkTrainer, START_HINT, TrainerNotice } from "./TrainerCheck";
import styles from "./RideReadyView.module.css";

const TABS: { mode: RideReadyMode; label: string }[] = [
  { mode: "plan", label: "Planned workout" },
  { mode: "free", label: "Free ride" },
];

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
  /** The "Planned workout" tab: the workout chosen and the ways to choose another. */
  plan: PlannedPanelProps;
  /** "Connect" while the trainer is not connected: the Devices sheet. */
  onOpenDevices: () => void;
  /** The phone's Bluetooth; null until read. */
  bluetooth: BluetoothState | null;
}

/**
 * The Ride ready view: the screen before every ride. Two tabs, "Planned workout" and
 * "Free ride"; it opens on the one chosen last. In free mode the rider picks how the ride
 * starts (the warm-up, or steady in a zone) and starts it. Without an FTP, Start asks for
 * one first: every watt target comes from it.
 */
export function RideReadyView({
  saved = null,
  onStart,
  plan,
  onOpenDevices,
  bluetooth,
}: RideReadyViewProps) {
  const id = useId();
  const { settings, chooseMode } = useRideSettings();
  const { state } = useEngine();
  // One Ride alerts gate for both tabs, its sheet above them: a start on its way in one tab
  // blocks Start in the other, and a sheet never opens inside the hidden tab.
  // Until the state is read, the simulated trainer, as on a phone without a real one.
  const rideAlerts = useRideAlertsGate(state?.devices.simulated ?? true);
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
          {/* What the view says about the last ride is said once, on the tab shown. */}
          {item === "free" ? (
            <FreeRidePanel
              saved={item === mode ? saved : null}
              onStart={onStart}
              beforeStart={rideAlerts.beforeStart}
              onOpenDevices={onOpenDevices}
              bluetooth={bluetooth}
            />
          ) : (
            <PlannedPanel
              {...plan}
              saved={item === mode ? saved : null}
              onStart={onStart}
              beforeStart={rideAlerts.beforeStart}
              onOpenDevices={onOpenDevices}
              bluetooth={bluetooth}
              shown={item === mode}
            />
          )}
        </div>
      ))}
      {rideAlerts.sheet}
    </>
  );
}

function FreeRidePanel({
  saved,
  onStart,
  beforeStart,
  onOpenDevices,
  bluetooth,
}: Pick<RideReadyViewProps, "saved" | "onStart" | "onOpenDevices" | "bluetooth"> & {
  beforeStart: BeforeStart;
}) {
  const name = useId();
  const { profile, saveFtp } = useProfile();
  const { state, refresh, startRide, starting } = useEngine();
  const { ftp } = profile;
  // Kept in the context: it survives a look at the Planned list in Pick mode.
  const { freeStart: choice, chooseFreeStart: setChoice, settings } = useRideSettings();
  const [settingFtp, setSettingFtp] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The trainer must be connected before a ride can start. The simulated one is connected
  // when the app starts; a real one by the rider. Until the state is read, the engine decides.
  const trainer = checkTrainer(state, bluetooth);
  const ranges = ftp === null ? null : zoneRanges(ftp);
  const warmUp = ftp === null ? null : warmUpWatts(ftp);

  function choose(next: FreeStart) {
    setChoice(next);
    setProblem(null);
  }

  async function start() {
    // While a start is on its way a tap does nothing: its answer belongs to the start that
    // was sent, maybe from the other tab (EngineProvider still sends one start).
    if (starting || trainer !== "usable") return;
    if (ftp === null) {
      setSettingFtp(true);
      return;
    }
    setProblem(null);
    // Before the first ride on a real trainer, the Ride alerts sheet (Android 13 and later).
    const allowed = beforeStart();
    if (allowed !== true && !(await allowed)) return;
    onStart?.();
    try {
      const { result } = await startRide({
        mode: "free",
        target: withTexts(freeTarget(choice, ftp), ftp),
        texts: { title: "Free ride" },
        ftp,
        info: freeRideInfo(),
        // A free ride has no block changes; the engine keeps the choice for the next ride.
        blockAlerts: settings.blockAlerts,
      });
      // A ride that was already running is shown, not started again. Either way the view
      // follows the engine: it reads the state now rather than wait for an update.
      if (result === "started" || result === "already_riding") refresh();
      else setProblem(START_REFUSED[result]);
    } catch (error) {
      setProblem(startFailed(error));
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
        <TrainerNotice state={state} onOpenDevices={onOpenDevices} bluetooth={bluetooth} />
        <p className={styles.hint}>{START_HINT[trainer]}</p>
        <button
          type="button"
          className={styles.start}
          disabled={trainer !== "usable"}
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
