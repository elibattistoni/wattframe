import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useProfile } from "../../app/ProfileContext";
import { useRideSettings } from "../../app/RideSettingsContext";
import { shownRideMetrics } from "../../domain/rideMetrics";
import { formatDuration, percentOfFtp, zoneOfWatts } from "../../domain/workout";
import type { BluetoothState } from "../../platform/devices";
import { engine, type EngineState } from "../../platform/engine";
import { SmallButton, StepButton } from "../../ui/Button";
import { ZoneTag } from "../../ui/ZoneBadge";
import { cadenceUnavailable, markOf, trainerAway } from "../devices/deviceStatus";
import { PauseIcon, PlayIcon, StopIcon } from "./rideIcons";
import { HoldNotice, StrapNotice } from "./RideNotice";
import { PausedSheet, PauseOrEndSheet } from "./RideSheets";
import {
  modeName,
  REFUSED_AGAIN,
  RESUME_TEXTS,
  rideTime,
  TRAINER_NOT_CONNECTED,
} from "./rideTexts";
import { useRideCommand } from "./useRideCommand";
import { useTargetStep } from "./useTargetStep";
import { followZone, inZoneMs, type ZoneClock } from "./zoneClock";
import { choiceTarget, currentChoice, RAMP_LABELS, type RideChoice } from "./rideChoices";
import { PlannedRide } from "./PlannedRide";
import { RideSoFar } from "./RideSoFar";
import { energyKj, followTotals, zoneAverageW, type RideTotals } from "./rideTotals";
import { ShownWhileRidingButton, ShownWhileRidingSheet } from "./ShownWhileRidingSheet";
import { RideTiles } from "./RideTiles";
import { ZoneChangeSheet } from "./ZoneChangeSheet";
import styles from "./RidingView.module.css";

/** Before a "·" in a hint, so that a hint on two lines breaks after the dot, not before. */
const NBSP = "\u00a0";

/** A measured value, or "—" when it is missing: never 0 for a value that did not come. */
function Measured({ value, unit }: { value: number | null; unit: string }) {
  if (value === null) return <>—</>;
  return (
    <>
      {value}
      <span className={styles.unit}>{unit}</span>
    </>
  );
}

interface RidingViewProps {
  state: EngineState;
  /** The phone's Bluetooth; null until read. Without it no real device is there. */
  bluetooth: BluetoothState | null;
  /** Opens the Devices sheet over the ride. */
  onOpenDevices: () => void;
}

/**
 * The Ride view while a ride exists. In plan mode the workout takes the top of the view
 * (`PlannedRide`, board 3); the buttons, the notices and the sheets are the same.
 *
 * Both modes have the sliders icon of "Shown while riding", each with its own choice of
 * values. In free mode (board 2 of "Ride v1"): the power very large, with the target and its
 * zone; "In zone" and the values the rider chose; the full-width Pause; "Ride in" (the ±5 W stepper and the zone tiles).
 *
 * There is no End button: Pause opens "Pause or end?". A ride paused by the rider shows the
 * Paused sheet, which nothing dismisses. A ride on hold (the app was interrupted, or the
 * trainer was lost) is not paused by the rider: it says why, and offers Resume and End and
 * save on the view itself. A lost heart rate monitor stops nothing: a notice says so.
 */
export function RidingView({ state, bluetooth, onOpenDevices }: RidingViewProps) {
  const { ftp } = useProfile().profile;
  const running = state.state === "running";
  const hold = state.state === "hold";
  const zone = ftp !== null && state.targetW !== null ? zoneOfWatts(state.targetW, ftp) : null;

  // Energy and the average power in the zone are added up here: the engine does not give them.
  const [totals, setTotals] = useState<RideTotals | null>(null);
  // A state older than the last one seen (a read that raced an event) is not a new moment: it
  // moves neither the zone clock nor the totals, or an earlier zone would undo the later one.
  const stale = totals !== null && totals.rideId === state.rideId && state.workoutMs < totals.atMs;

  // "In zone" counts from when the target entered its zone: kept from one state to the next.
  const [clock, setClock] = useState<ZoneClock | null>(null);
  const nextClock = ftp === null ? null : stale ? clock : followZone(clock, state, ftp);
  if (nextClock !== clock) setClock(nextClock);

  // "Pause or end?" is for a running ride: once paused, the Paused sheet takes its place;
  // a ride that went on hold meanwhile closes it.
  const [asking, setAsking] = useState(false);
  if (asking && !running) setAsking(false);

  // When the ride's state changes, the control that had the focus may be gone (Pause gives
  // way to Resume on hold; the Paused sheet closes after Resume). The focus then moves to
  // the control that took its place, unless the rider has it somewhere else.
  const mainControl = useRef<HTMLButtonElement>(null);
  const stateBefore = useRef(state.state);
  useEffect(() => {
    if (stateBefore.current === state.state) return;
    stateBefore.current = state.state;
    const focused = document.activeElement;
    // A button that was disabled meanwhile (the sliders icon, when the ride goes on hold) may
    // still be the active element: the focus is as good as lost.
    const lost =
      focused === null ||
      focused === document.body ||
      (focused instanceof HTMLButtonElement && focused.disabled);
    if (lost) {
      mainControl.current?.focus({ preventScroll: true });
    }
  }, [state.state]);

  const focusMain = useCallback(() => mainControl.current?.focus({ preventScroll: true }), []);

  const nextTotals = stale ? totals : followTotals(totals, state, nextClock?.sinceMs ?? null);
  if (nextTotals !== totals) setTotals(nextTotals);

  /** "Shown while riding": a rider's choice of values, and the sheet that changes it. */
  const { settings } = useRideSettings();
  const metrics = shownRideMetrics(settings.metrics, cadenceUnavailable(state));
  const [choosing, setChoosing] = useState(false);
  // Like "Pause or end?", the sheet is for a running ride: a pause or a hold closes it, so
  // it never covers the Paused sheet, nor the hold reason with Resume and End and save.
  if (choosing && !running) setChoosing(false);

  const holdCommand = useRideCommand(state);
  const problem = holdCommand.problem ?? (hold && state.refusedAgain ? REFUSED_AGAIN : null);

  // One notice at a time: why the ride is on hold matters more than a lost strap. On a paused
  // ride nothing "continues": the status pill and the missing pulse show it. A ride on the
  // simulated trainer has a simulated pulse: a real strap is not part of it.
  const strapLost =
    running && !state.devices.simulated && markOf(state, "heart_rate", bluetooth) === "lost";
  const notice = (
    <div className={styles.notice}>
      {hold ? <HoldNotice state={state} bluetooth={bluetooth} /> : null}
      {/* On the page all along, so a screen reader hears the notice when it comes. */}
      <div role="status">{strapLost ? <StrapNotice bluetooth={bluetooth} /> : null}</div>
    </div>
  );
  const target = targetLine(state, bluetooth);

  const actions = (
    <div className={styles.actions}>
      {problem ? (
        <div className={styles.refused}>
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
          {problem === TRAINER_NOT_CONNECTED && state.devices.available ? (
            <SmallButton onClick={onOpenDevices}>Devices</SmallButton>
          ) : null}
        </div>
      ) : null}
      {hold ? (
        <>
          <button
            ref={mainControl}
            type="button"
            className={`${styles.button} ${styles.primary}`}
            disabled={holdCommand.busy}
            // The trainer is being asked for control: the ride runs if it grants it.
            aria-disabled={state.resuming || undefined}
            onClick={() => {
              if (!state.resuming) void holdCommand.run(() => engine.resume(), RESUME_TEXTS);
            }}
          >
            <PlayIcon />
            Resume
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.end}`}
            disabled={holdCommand.busy}
            onClick={() =>
              void holdCommand.run(() => engine.end(), {
                failed: "The ride could not be ended. Try again.",
              })
            }
          >
            <StopIcon />
            End and save
          </button>
        </>
      ) : (
        <button
          ref={mainControl}
          type="button"
          className={styles.button}
          aria-haspopup="dialog"
          onClick={() => {
            if (running) setAsking(true);
          }}
        >
          <PauseIcon />
          Pause
        </button>
      )}
    </div>
  );
  const sheets = (
    <>
      {asking && running ? (
        <PauseOrEndSheet state={state} onClose={() => setAsking(false)} />
      ) : null}
      {state.state === "paused" ? (
        <PausedSheet state={state} bluetooth={bluetooth} onOpenDevices={onOpenDevices} />
      ) : null}
      {choosing ? (
        <ShownWhileRidingSheet
          mode={state.mode === "plan" ? "plan" : "free"}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );

  if (state.mode === "plan") {
    // Below Pause, a planned ride lists its completed blocks: the view fills the first
    // screen with the section, and the rest follows it.
    return (
      <PlannedRide
        state={state}
        notice={notice}
        showGraph={!hold && !strapLost}
        target={target}
        energyKj={energyKj(nextTotals)}
        onChooseShown={running ? () => setChoosing(true) : null}
        className={styles.ride}
        actions={actions}
        sheets={sheets}
        focusMain={focusMain}
      />
    );
  }

  const ride = (
    <section className={styles.ride}>
      <>
        <div className={styles.head}>
          <h2 className={styles.title} tabIndex={-1}>
            {modeName(state)}
          </h2>
          <span className={styles.recording}>
            <span className={styles.dot} aria-hidden="true" />
            Recording
          </span>
          <ShownWhileRidingButton
            className={styles.sliders}
            disabled={!running}
            onClick={() => setChoosing(true)}
          />
        </div>

        {notice}

        <div className={styles.top}>
          <dl className={styles.power}>
            <dt className={styles.label}>Power</dt>
            <dd>
              <span className={styles.powerValue}>{state.powerW ?? "—"}</span>
              {state.powerW === null ? null : <span className={styles.powerUnit}>W</span>}
            </dd>
          </dl>
          <div className={styles.aside}>
            <p className={styles.target}>{target}</p>
            {zone && !hold ? <ZoneTag zone={zone} /> : null}
          </div>
        </div>

        <dl className={styles.metrics}>
          <div>
            <dt className={styles.label}>In zone</dt>
            <dd className={styles.metric}>
              {nextClock ? formatDuration(Math.floor(inZoneMs(nextClock, state) / 1000)) : "—"}
            </dd>
          </div>
          {metrics.includes("heartRate") ? (
            <div>
              <dt className={styles.label}>Heart rate</dt>
              <dd className={styles.metric}>
                <Measured value={state.heartRateBpm} unit="bpm" />
              </dd>
            </div>
          ) : null}
          {metrics.includes("cadence") ? (
            <div>
              <dt className={styles.label}>Cadence</dt>
              <dd className={styles.metric}>
                <Measured
                  value={state.cadenceRpm === null ? null : Math.round(state.cadenceRpm)}
                  unit="rpm"
                />
              </dd>
            </div>
          ) : null}
          {metrics.includes("elapsed") ? (
            <div>
              <dt className={styles.label}>Elapsed time</dt>
              <dd className={styles.metric}>{rideTime(state)}</dd>
            </div>
          ) : null}
          {metrics.includes("avgPowerInZone") ? (
            <div>
              <dt className={styles.label}>Average power in zone</dt>
              <dd className={styles.metric}>
                <Measured value={zoneAverageW(nextTotals)} unit="W" />
              </dd>
            </div>
          ) : null}
          {metrics.includes("energy") ? (
            <div>
              <dt className={styles.label}>Energy</dt>
              <dd className={styles.metric}>
                <Measured value={energyKj(nextTotals)} unit="kJ" />
              </dd>
            </div>
          ) : null}
        </dl>
      </>

      {actions}

      {!hold && ftp !== null ? <RideIn state={state} ftp={ftp} /> : null}

      {sheets}
    </section>
  );

  if (ftp === null) return ride;
  // RideView gives the first child a full screen, with history below it even on hold.
  return (
    <>
      {ride}
      <RideSoFar state={state} ftp={ftp} />
    </>
  );
}

/**
 * "Target 170 W"; on hold, what Resume will apply: the trainer no longer holds it (it was
 * lost, the engine released it, or another app took it). While the trainer is away, that
 * nothing comes from it.
 */
function targetLine(state: EngineState, bluetooth: BluetoothState | null): React.ReactNode {
  const watts = state.targetW === null ? "—" : `${state.targetW} W`;
  if (state.state === "hold" && trainerAway(state, bluetooth)) return "No data from trainer";
  if (state.state === "hold") {
    return (
      <>
        <strong>{watts}</strong> after Resume
      </>
    );
  }
  return (
    <>
      Target <strong>{watts}</strong>
    </>
  );
}

/**
 * "Ride in" (free mode): the ±5 W stepper and the tiles. A step that crosses a zone limit
 * changes the zone without asking; a tile asks first ("Change zone?"). When a warm-up or a
 * cool-down has run its course, it says so: the engine holds its last power.
 */
function RideIn({ state, ftp }: { state: EngineState; ftp: number }) {
  const title = useId();
  const target = useTargetStep(state, ftp);
  const running = state.state === "running";
  /** The tile whose "Change zone?" is open. */
  const [asking, setAsking] = useState<RideChoice | null>(null);
  // Like "Pause or end?", the sheet is for a running ride: a pause closes it.
  if (asking !== null && !running) setAsking(null);

  const rampRunning = state.stepRemainingMs !== null;
  const current =
    target.watts === null ? null : currentChoice(state.stepLabel, rampRunning, target.watts, ftp);
  const isRamp =
    state.stepLabel === RAMP_LABELS["warm-up"] || state.stepLabel === RAMP_LABELS["cool-down"];
  const rampDone = isRamp && !rampRunning && state.targetW !== null;

  return (
    <section aria-labelledby={title} className={styles.rideIn}>
      <div className={styles.rideInHead}>
        <h3 id={title} className={styles.label}>
          Ride in
        </h3>
        <span className={styles.hint}>
          Swipe{NBSP}· tap to choose{NBSP}· confirm to apply
        </span>
      </div>
      <div className={styles.stepper}>
        <StepButton
          label="Decrease target by 5 watts"
          symbol="−"
          onClick={target.lower}
          disabled={!target.canLower}
        />
        {/*
         * Not a live region: during a warm-up the target changes every second, and a
         * screen reader would read each one. The buttons' names say what a tap does.
         */}
        <div className={styles.stepValue}>
          <span className={styles.stepWatts}>
            {target.watts === null ? "—" : `${target.watts} W`}
          </span>
          <span className={styles.stepDetail}>
            {target.watts === null ? "Target" : `Target · ${percentOfFtp(target.watts, ftp)}% FTP`}
          </span>
        </div>
        <StepButton
          label="Increase target by 5 watts"
          symbol="+"
          onClick={target.raise}
          disabled={!target.canRaise}
        />
      </div>
      <p role="status" className={styles.rampDone} data-ramp={isRamp || undefined}>
        {rampDone
          ? `${state.stepLabel === RAMP_LABELS["warm-up"] ? "Warm-up" : "Cool-down"} done · holding ${state.targetW} W`
          : null}
      </p>
      {target.problem ? (
        <p role="alert" className={styles.problem}>
          {target.problem}
        </p>
      ) : null}
      {current !== null ? (
        <RideTiles
          current={current}
          centre={asking ?? current}
          ftp={ftp}
          disabled={!running}
          onChoose={(choice) => {
            if (running) setAsking(choice);
          }}
        />
      ) : null}
      {asking !== null && current !== null && target.watts !== null && state.targetW !== null ? (
        <ZoneChangeSheet
          choice={asking}
          from={{ choice: current, watts: target.watts }}
          to={choiceTarget(asking, state.targetW, ftp)}
          onConfirm={() =>
            target.choose((fromW) => {
              const { target: next, settlesAt } = choiceTarget(asking, fromW, ftp);
              return { target: next, settlesAt };
            })
          }
          onClose={() => setAsking(null)}
        />
      ) : null}
    </section>
  );
}
