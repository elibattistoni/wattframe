import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { Step } from "../domain/workout";

/**
 * The session engine: the native part of the app that runs a ride (`engine/`, Kotlin).
 *
 * On the phone every call crosses to the engine's thread and answers with the state right
 * after it. In a browser there is no engine: a scripted stand-in (`engineStandIn.ts`) takes
 * its place, loaded only there, so the Ride views run in `npm run dev` and the browser tests.
 *
 * The interface never depends on having seen every update: Android may pause the web view
 * at any time. It reads the state whenever it comes to the front (see `followEngine`).
 * See docs/architecture.md, "The engine plugin".
 */

export type RideState = "none" | "running" | "paused" | "hold";
/**
 * `control_unavailable`: the trainer is connected but the app may not set its resistance.
 * Only a real trainer causes it.
 */
export type HoldReason =
  "trainer_disconnected" | "trainer_silent" | "interrupted" | "control_unavailable";
export type RideMode = "plan" | "free";
export type LinkState = "idle" | "ready" | "reconnecting";
/**
 * `interrupted`: the app was stopped during the ride and the rider saved what was recorded
 * (`finishInterrupted`). Only a recorded ride's end has it: `rideEnded` never does.
 */
export type EndReason = "complete" | "user_end" | "discarded" | "interrupted";
/**
 * `not_in_front`: the app left the front before the start arrived; nothing was started.
 * `starting`: the trainer is asked for control first. The ride begins when it is granted; the
 * `startSettled` event says how it ended, and the state's `starting` is true meanwhile.
 * `control_unavailable`: the trainer cannot be given a target power, or refused the app
 * control. Only a real trainer causes `starting` and `control_unavailable`.
 */
export type StartResult =
  | "started"
  | "starting"
  | "already_riding"
  | "invalid_setup"
  | "trainer_not_ready"
  | "control_unavailable"
  | "not_in_front";

/** How a start that answered `starting` ended. */
export type SettledResult = "started" | "trainer_not_ready" | "control_unavailable";

/** The kinds of device the rider connects. */
export type DeviceKind = "trainer" | "heart_rate" | "cadence";

/** Where the ride's cadence comes from: the trainer's own, or a sensor's for a trainer that sends none. */
export type CadenceSource = "trainer" | "sensor";

/**
 * A real device the rider connected, remembered across launches. `id` is its Bluetooth
 * address, `name` what it advertised (null if nothing).
 */
export interface RememberedDevice {
  id: string;
  name: string | null;
  state: LinkState;
  /**
   * The trainer only (null for a heart rate monitor or cadence sensor): `idle` (not connected, not trying),
   * `connecting` (an attempt or its setup), `waiting` (between two attempts during a ride),
   * `ready`.
   */
  phase: "idle" | "connecting" | "waiting" | "ready" | null;
  /**
   * Why the last attempt failed or the connection went; null if nothing did. Trainer:
   * `cannot_connect` (Bluetooth off, no permission), `no_answer`, `lost`, `not_a_trainer`.
   * Heart rate monitor: `cannot_start`, `timeout`, `lost`, `no_heart_rate`.
   * Cadence sensor: `cannot_start`, `timeout`, `lost`, `no_cadence` (it measures no crank).
   */
  problem: string | null;
  /**
   * The trainer only, while it is ready: whether it sends cadence. Null otherwise (not
   * connected, or another kind): what a trainer can do is read on each connection.
   */
  sendsCadence: boolean | null;
  /**
   * The trainer only, while it is ready: whether the app can set its resistance with a target
   * power (ERG). Null otherwise.
   */
  targetPower: boolean | null;
}

/** The devices, as the engine sees them (R0.3 slice 7). */
export interface Devices {
  /** Whether this build connects real devices at all: debug builds, until the loss states work. */
  available: boolean;
  /**
   * Whether rides use the simulated trainer and heart rate: no real trainer is remembered.
   * Rides are then recorded with the source `simulated`. Once a trainer is remembered, rides
   * use only it: a start without it connected is refused, never ridden on the simulated one.
   */
  simulated: boolean;
  trainer: RememberedDevice | null;
  heartRate: RememberedDevice | null;
  /**
   * The cadence sensor (WF-20). Its cadence is used only for a trainer that sends none, and
   * only with the real trainer: while the simulated one rides, a connected sensor is unused.
   */
  cadence: RememberedDevice | null;
}

/** Everything the interface needs to draw a ride, at one moment. Times in milliseconds. */
export interface EngineState {
  /** The ride being recorded: the name of its folder. Null when there is none. */
  rideId: string | null;
  state: RideState;
  holdReason: HoldReason | null;
  mode: RideMode | null;
  /** Time since Start. It never stops. */
  sessionMs: number;
  /** Time ridden. It stands still while paused or on hold. */
  workoutMs: number;
  /** Length of a planned workout; null in free mode and without a ride. */
  totalMs: number | null;
  stepIndex: number;
  stepCount: number;
  /** What the interface gave the step: the block's index in a plan, a label in free mode. */
  stepLabel: string;
  stepElapsedMs: number;
  /** Null where a step has no end: a steady free target, or a ramp that ended. */
  stepRemainingMs: number | null;
  /** What the workout asks for now. */
  targetW: number | null;
  /** What the trainer last confirmed. */
  appliedW: number | null;
  /** Measured values. Missing is null, never 0. */
  powerW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  trainer: LinkState;
  heartRate: LinkState | null;
  /**
   * The cadence sensor the ride uses: `idle` when there is none in use (none remembered, or
   * the simulated trainer rides). Null in a build without real devices.
   */
  cadenceSensor: LinkState | null;
  /** Where `cadenceRpm` comes from; null until the trainer was first ready. */
  cadenceSource: CadenceSource | null;
  /** Seconds recorded, and seconds the engine did not run (not filled in). */
  rows: number;
  missedSeconds: number;
  /** Rows and events that could not be written. The ride went on. */
  writeErrors: number;
  /** A start waits for the trainer to grant control (`starting`): there is no ride yet. */
  starting: boolean;
  /**
   * The rider's Resume waits for the trainer to grant control: the ride is still paused or on
   * hold, and runs once it is granted. Refused, it is on hold with `control_unavailable`.
   */
  resuming: boolean;
  /**
   * The last Resume of a ride already on hold for control was refused control, so the ride is
   * as it was before it. Until the next Resume, or until the trainer is lost.
   */
  refusedAgain: boolean;
  /** The devices. */
  devices: Devices;
  /**
   * How the last ride ended, or null if none has ended since the app started. The same as
   * the last `rideEnded` event: a view that missed the event finds it here.
   */
  lastEnded: RideEnded | null;
}

/** How a ride ended. Sent once per ride, before the update that says there is no ride. */
export interface RideEnded {
  rideId: string;
  reason: EndReason;
  mode: RideMode;
  /** The time of day the ride ended, in milliseconds since 1970. */
  endedWallMs: number;
  sessionMs: number;
  workoutMs: number;
  rows: number;
  missedSeconds: number;
  writeErrors: number;
}

/**
 * A target the rider chooses in free mode. Without `toWatts`: steady, with no end. With it:
 * a ramp from `watts` to `toWatts` over `seconds`, which then holds `toWatts`.
 */
export interface FreeTarget {
  watts: number;
  toWatts?: number;
  seconds?: number;
  /** Kept with the step in the recording, for the interface only (a zone, for example). */
  label?: string;
  /** What the ride notification says of it. Left out: a general text. */
  texts?: StepTexts;
}

/**
 * What the ride notification says of one step (R0.3 slice 12). The engine shows it as given,
 * also while the web view is asleep, cut at 200 characters.
 */
export interface StepTexts {
  /** While the step is ridden. */
  line: string;
  /** Free mode: once its ramp has ended. Left out: `line` stays. */
  held?: string;
  /** The warning 5 s before the step begins: its title and its text. Left out: no warning. */
  alertTitle?: string;
  alertText?: string;
}

/** What the ride notification says of a ride: its name and, for a plan, one entry per step. */
export interface RideTexts {
  title: string;
  steps: readonly StepTexts[];
}

/**
 * What every start may carry. `blockAlerts`: whether the engine sends block change alerts
 * during the ride (the Profile switch); left out, they are on. Later changes go through
 * `setBlockAlerts`.
 */
interface StartOptions {
  ftp?: number;
  /** Kept with the ride as given (the workout as built, its name). The engine never reads it. */
  info?: string;
  blockAlerts?: boolean;
}

export type StartRequest =
  | (StartOptions & {
      mode: "plan";
      /** The workout as `expand()` gives it. A step must start where the one before ends. */
      steps: readonly Step[];
      /** As many entries as `steps`. Left out: the notification has general texts. */
      texts?: RideTexts;
    })
  | (StartOptions & { mode: "free"; target: FreeTarget; texts?: Pick<RideTexts, "title"> });

export interface StartAnswer {
  result: StartResult;
  state: EngineState;
}

/** A start that is over: it began, or was refused. Never `starting`. */
export interface SettledStartAnswer {
  result: Exclude<StartResult, "starting">;
  state: EngineState;
}

/** How a start that answered `starting` ended: once per such start, after its answer. */
export interface StartSettled {
  result: SettledResult;
  /**
   * The start it is about: the ride id its `starting` answer gave. Not the state's: the
   * state is the one of now, where a later start may already wait or ride.
   */
  rideId: string | null;
  state: EngineState;
}

export interface CommandAnswer {
  /** Whether the command changed anything: Pause on a paused ride does not. */
  done: boolean;
  state: EngineState;
}

/** How a recorded ride ended: the same as `RideEnded`, without the ride's id and mode. */
export type RecordedEnd = Omit<RideEnded, "rideId" | "mode">;

/** A completed ride as the list of rides gives it: read from its header and end only. */
export interface RideEntry {
  /** The name of its folder: its start time in UTC, as `20261208-204512`. */
  id: string;
  mode: RideMode;
  /** The time of day the ride started, in milliseconds since 1970. */
  startedWallMs: number;
  /** Where power and cadence came from: `simulated` in R0.2. */
  source: string;
  /** The FTP the ride was ridden at; null if the rider had none. */
  ftp: number | null;
  end: RecordedEnd;
}

/**
 * A ride that did not end properly (the app was stopped during it), as `listInterrupted`
 * gives it: read from its header only.
 */
export interface InterruptedEntry extends Omit<RideEntry, "end"> {
  end: null;
}

/** A step of a recorded ride, and where it began on the workout clock. */
export interface RecordedStep {
  index: number;
  startMs: number;
  /** 0 for a steady free target, which has no end. */
  durationMs: number;
  startW: number;
  endW: number;
  /** What the interface gave the step: the block's index in a plan, a label in free mode. */
  label: string;
}

/**
 * The rows of a recorded ride, one per second of the session clock, as one list per column:
 * row `i` is the `i`-th value of every list. A missing value is null, never 0.
 */
export interface RecordedRows {
  wallMs: number[];
  /** Never "none": a row is written only during a ride. */
  state: Exclude<RideState, "none">[];
  holdReason: (HoldReason | null)[];
  workoutMs: number[];
  stepIndex: number[];
  targetW: number[];
  appliedW: (number | null)[];
  powerW: (number | null)[];
  cadenceRpm: (number | null)[];
  heartRateBpm: (number | null)[];
}

export interface RecordedEvent {
  wallMs: number;
  sessionMs: number;
  workoutMs: number;
  /** "pause", "hold", "target", a link error... */
  type: string;
  detail: string;
}

/** A recorded ride, whole. */
export interface RecordedRide extends Omit<RideEntry, "end"> {
  /** What the interface kept with the ride when it started, as it gave it. */
  info: string | null;
  /** Null for a ride that did not end properly. */
  end: RecordedEnd | null;
  steps: RecordedStep[];
  rows: RecordedRows;
  events: RecordedEvent[];
  /** Lines that were cut off or damaged, and left out. */
  droppedLines: number;
  /**
   * Files that are missing or could not be read whole: what they held is not here, so a
   * summary of the ride is incomplete. Empty when everything was read.
   */
  unreadableFiles: string[];
}

/** The codes of a refused call: `error.code`. */
export type EngineErrorCode = "BAD_REQUEST" | "RECORDING_FAILED" | "ENGINE_ERROR";

export interface WattFrameEnginePlugin {
  getState(): Promise<EngineState>;
  startRide(request: StartRequest): Promise<StartAnswer>;
  pause(): Promise<CommandAnswer>;
  resume(): Promise<CommandAnswer>;
  /** "End and save". */
  end(): Promise<CommandAnswer>;
  /** "Discard ride": the ride ends and nothing of it is kept. */
  discard(): Promise<CommandAnswer>;
  /** Free mode only. */
  changeTarget(target: FreeTarget): Promise<CommandAnswer>;
  /**
   * The rider turned block change alerts on or off ("Block change alerts" on Profile). It
   * holds from now on, ride or no ride, until the next call or the next start. The engine
   * times the alerts itself, so it needs the choice also while the web view is asleep; a
   * change whose moment passed while they were off gets no alert later. `done` is false if
   * they already were. The engine's `blockAlert` event is not followed here yet: the alert
   * over other apps (R0.3 slice 13) listens to it.
   */
  setBlockAlerts(request: { on: boolean }): Promise<CommandAnswer>;
  /**
   * The rider's Connect. With `id` (the address from the device search, and its `name`), that
   * device, which is then remembered in place of the one of its kind; without, the remembered
   * one again, with no search. A trainer takes the simulated one's place. `done` is false if
   * nothing could be connected: no real devices in this build, nothing remembered, or a
   * change of trainer while a ride exists or a start waits. Nothing connects by itself.
   */
  connectDevice(request: {
    kind: DeviceKind;
    id?: string;
    name?: string | null;
  }): Promise<CommandAnswer>;
  /**
   * The rider's Disconnect: the connection goes, nothing is tried again, the device stays
   * remembered. During a ride, a disconnected trainer holds the ride.
   */
  disconnectDevice(request: { kind: DeviceKind }): Promise<CommandAnswer>;
  /**
   * The rider's Forget: disconnects the device and forgets it. Forgetting the trainer brings
   * the simulated one back; refused (`done` false) while a ride exists or a start waits.
   */
  forgetDevice(request: { kind: DeviceKind }): Promise<CommandAnswer>;
  /**
   * The completed rides, newest first: each ended properly and was not discarded. The ride
   * being recorded is never listed, nor one that did not end properly.
   */
  listRides(): Promise<{ rides: RideEntry[] }>;
  /**
   * A recorded ride, whole. Null if there is none by that id, or it is the ride being
   * recorded. An id the engine did not make is refused (`BAD_REQUEST`).
   */
  readRide(request: { id: string }): Promise<{ ride: RecordedRide | null }>;
  /**
   * What the ride being recorded holds so far, read from its files as they are now: its
   * steps and rows up to the last whole second, with no end. Null when there is no ride.
   */
  readRideSoFar(): Promise<{ ride: RecordedRide | null }>;
  /**
   * Replaces what the interface kept with a completed ride (its `info`) with `info`, as
   * given: a new name, for example. `done` is false, and nothing changed, if there is no
   * such ride or it is the ride being recorded. Rejects (`ENGINE_ERROR`) if it could not be
   * written: the old `info` is then still there. At most 64 KB, as for a start.
   */
  setRideInfo(request: { id: string; info: string }): Promise<{ done: boolean }>;
  /**
   * Removes a completed ride and everything recorded of it. `done` is true also if there was
   * no such ride, and false if it is the ride being recorded or could not be removed (it is
   * then still whole).
   */
  deleteRide(request: { id: string }): Promise<{ done: boolean }>;
  /**
   * The rides that did not end properly (the app was stopped during them), newest first.
   * The ride being recorded is never one. Read one whole with `readRide`.
   */
  listInterrupted(): Promise<{ rides: InterruptedEntry[] }>;
  /**
   * "Save what was recorded": writes the end of a ride that did not end properly, from what
   * was recorded (reason `interrupted`); nothing recorded changes. It is then a completed
   * ride. `done` is true also if it had already ended and was kept, false if there is no such
   * ride, it is the ride being recorded, or it was discarded. Rejects (`ENGINE_ERROR`) if the
   * end could not be written: the ride is then as it was.
   */
  finishInterrupted(request: { id: string }): Promise<{ done: boolean }>;
  /**
   * "Discard ride" for a ride that did not end properly: removes it. `done` is true also if
   * there was no such ride, false if it is the ride being recorded, it ended (a completed
   * ride is removed with `deleteRide`), or it could not be removed.
   */
  discardInterrupted(request: { id: string }): Promise<{ done: boolean }>;
  /**
   * The ride whose "Workout complete" notification the rider tapped to come here, by id, or
   * null. Given once: ask at launch and whenever the app comes to the front.
   */
  takeOpenedRide(): Promise<{ rideId: string | null }>;
  addListener(
    event: "update",
    listener: (state: EngineState) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: "rideEnded",
    listener: (ended: RideEnded) => void,
  ): Promise<PluginListenerHandle>;
  /**
   * A start that answered `starting` began or was refused. Not kept for a later listener, and
   * lost while the web view is paused: `startAndSettle` also reads the state.
   */
  addListener(
    event: "startSettled",
    listener: (settled: StartSettled) => void,
  ): Promise<PluginListenerHandle>;
}

/**
 * The stand-in, made once. Capacitor calls the `web` factory for every call that arrives
 * before the first one has loaded it: without this, the first listener and the first read
 * (`followEngine` makes both at once) would each get a stand-in of their own, and a ride
 * started on one would never reach the listener on the other.
 */
let standIn: Promise<WattFrameEnginePlugin> | null = null;

export const engine = registerPlugin<WattFrameEnginePlugin>("WattFrameEngine", {
  web: () => (standIn ??= import("./engineStandIn").then((module) => new module.EngineStandIn())),
});

/** How often `startAndSettle` reads the state while a start waits for the trainer. */
export const SETTLE_POLL_MS = 1_000;

/**
 * Starts a ride and answers once it has begun or was refused. A start that answered
 * `starting` (the trainer is asked for control first, R0.3) is waited for: the answer is then
 * `started`, `trainer_not_ready` or `control_unavailable`. The engine settles such a start
 * within a few seconds (its 3 s answer timeout). The `startSettled` event ends the wait; the
 * state, read every second meanwhile, ends it too if the event was lost (the web view was
 * paused): a start that is no longer waiting began if its ride exists or has ended. One that
 * was refused waits one more read for the event, which says why (the engine sends it a turn
 * after the state changed); without it, the answer is `trainer_not_ready`. Only the event of
 * this start counts, by its ride id: an earlier start's may still come.
 */
export async function startAndSettle(request: StartRequest): Promise<SettledStartAnswer> {
  const events: StartSettled[] = [];
  let wake: (() => void) | null = null;
  const handle = engine.addListener("startSettled", (event) => {
    events.push(event);
    wake?.();
  });
  // Without the listener the reads of the state still settle the start.
  handle.catch(() => undefined);
  try {
    const answer = await engine.startRide(request);
    if (answer.result !== "starting") return { result: answer.result, state: answer.state };
    const rideId = answer.state.rideId;
    const settled = () =>
      rideId === null ? undefined : events.find((event) => event.rideId === rideId);
    const pause = () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, SETTLE_POLL_MS);
      }).finally(() => {
        wake = null;
        clearTimeout(timer);
      });
    };
    let refusedOnce = false;
    for (;;) {
      if (settled() === undefined) await pause();
      const before = settled();
      if (before) return { result: before.result, state: before.state };
      const state = await engine.getState();
      // The event may have come during the read.
      const during = settled();
      if (during) return { result: during.result, state: during.state };
      const began =
        rideId !== null &&
        ((state.rideId === rideId && state.state !== "none") || state.lastEnded?.rideId === rideId);
      if (began) return { result: "started", state };
      // Still this start that waits; another start waiting by now means this one is over.
      if (state.starting && state.rideId === rideId) continue;
      if (refusedOnce) return { result: "trainer_not_ready", state };
      refusedOnce = true;
    }
  } finally {
    handle.then((h) => h.remove()).catch(() => undefined);
  }
}

/**
 * Calls [onState] with the engine's state: now, at every update, and every time the app
 * comes back to the front (updates sent while the web view was paused are lost). Returns
 * the function that stops it.
 */
export function followEngine(onState: (state: EngineState) => void): () => void {
  return engineFollower(onState).stop;
}

export interface EngineFollower {
  /** Stops following: no state is passed on after it. */
  stop: () => void;
  /**
   * Reads the state again, in the same order as everything else: after a command, so the
   * view shows what the command did without waiting for an update the engine may not send.
   */
  read: () => void;
}

/**
 * When the engine made [state], compared with [last], as far as what they say can tell:
 * - `before` or `after`: the same ride, with a lower or a higher `sessionMs`. That clock never
 *   stops (unlike `workoutMs`, which stands still while paused or on hold), so it orders any
 *   two states of one ride.
 * - `before`: a ride that [last] says has ended. The engine sets `lastEnded` before the update
 *   that says there is no ride, a ride never comes back once ended, and an id is never given
 *   out twice while the app runs.
 * - `after`: a state that says the ride of [last] has ended, with no ride or with the next.
 * - null: anything else (no ride, another ride, an equal clock). The order they began in
 *   decides.
 */
function madeWhen(state: EngineState, last: EngineState): "before" | "after" | null {
  if (typeof last.rideId === "string" && state.lastEnded?.rideId === last.rideId) return "after";
  const ride = state.rideId;
  if (typeof ride !== "string") return null;
  if (ride === last.lastEnded?.rideId) return "before";
  if (ride !== last.rideId || state.sessionMs === last.sessionMs) return null;
  return state.sessionMs < last.sessionMs ? "before" : "after";
}

/** `followEngine`, with a way to read the state again. */
export function engineFollower(onState: (state: EngineState) => void): EngineFollower {
  let following = true;
  // Every read and every update gets a number, in the order they began. Where what the states
  // say cannot order them (see `madeWhen`), a state is passed on only if nothing that began
  // after it has been passed on: of two reads the later one wins. Where it can, it decides:
  // an update made before a read's answer may cross it on the bridge and arrive after it, and
  // an answer made after an update may arrive after it although its read began first.
  let begun = 0;
  let shown = 0;
  let last: EngineState | null = null;
  const show = (order: number, state: EngineState) => {
    if (!following) return;
    const made = last === null ? null : madeWhen(state, last);
    if (made === "before" || (made === null && order < shown)) return;
    shown = Math.max(shown, order);
    last = state;
    onState(state);
  };
  const handles: Promise<PluginListenerHandle>[] = [];
  const read = () => {
    const order = ++begun;
    engine.getState().then(
      (state) => show(order, state),
      () => {
        // The next update or the next return to the front reads it again.
      },
    );
  };

  handles.push(engine.addListener("update", (state) => show(++begun, state)));
  if (Capacitor.isNativePlatform()) {
    handles.push(
      CapacitorApp.addListener("resume", () => {
        if (following) read();
      }),
    );
  }
  read();

  return {
    stop: () => {
      following = false;
      for (const handle of handles) void handle.then((h) => h.remove());
    },
    read: () => {
      if (following) read();
    },
  };
}
