import { WebPlugin } from "@capacitor/core";
import type {
  CommandAnswer,
  EndReason,
  EngineState,
  FreeTarget,
  HoldReason,
  RecordedRide,
  RecordedRows,
  RecordedStep,
  RideEnded,
  RideEntry,
  InterruptedEntry,
  RideMode,
  RideState,
  StartAnswer,
  StartRequest,
  WattFrameEnginePlugin,
} from "./engine";

/**
 * The engine in a browser, where there is none: `npm run dev` and the browser tests. It is
 * loaded only there (see `engine.ts`) and never runs on the phone.
 *
 * It keeps the engine's outward rules in a simple form: a ride runs one second at a time;
 * Pause and a hold stop the workout clock; a plan ends by itself after its last step; a free
 * ramp holds its last power. The trainer confirms every target at once and the rider follows
 * it within a few seconds. The page going out of sight puts a running
 * ride on hold, as the app leaving the front does on the phone, and nothing starts or
 * continues a ride while it is out of sight.
 *
 * It answers the same requests as the plugin and refuses the same bad ones with
 * `BAD_REQUEST` (`engine/core`, `bridge/Requests.kt`), so a view that works here sends what
 * the phone accepts. A value that is null counts as not given, as on the phone.
 *
 * It records each ride as the engine does, one row a second, and keeps the rides that ended
 * and were not discarded in the browser's local storage (`STORE_KEY`), so they are still
 * there after a reload, as on the phone. The browser tests put recorded rides there before
 * the page loads. That storage is the stand-in's own disk: the app never reads it.
 *
 * A ride is kept only once it ends, so a reload during a ride loses it rather than leaving
 * it interrupted. The browser tests put an interrupted ride (one with `end: null`) in the
 * storage instead; `listInterrupted`, `finishInterrupted` and `discardInterrupted` then
 * treat it as the engine treats a folder without an end file.
 */

const TICK_MS = 1000;
const MAX_TARGET_W = 2000;
const MAX_SECONDS = 24 * 60 * 60;
const MAX_STEPS = 2000;
const MAX_INFO_BYTES = 64 * 1024;
const MAX_LABEL_BYTES = 100;
const MAX_BLOCK = 2_147_483_647;
const REST_BPM = 62;

/** Where the stand-in keeps its recorded rides: a list of `RecordedRide`, as JSON. */
export const STORE_KEY = "wattframe.standIn.rides";

/** The form of a ride's id, as `SessionStore.isId` accepts it. */
const RIDE_ID = /^[0-9]{8}-[0-9]{6}(-[0-9]{1,3})?$/;

interface StandInStep {
  durationMs: number;
  startW: number;
  endW: number;
  label: string;
}

interface Ride {
  id: string;
  mode: RideMode;
  ftp: number;
  steps: StandInStep[];
  starts: number[];
  totalMs: number;
  state: RideState;
  holdReason: HoldReason | null;
  /** Times on the clock that never jumps (`performance.now`). */
  startedMono: number;
  lastMono: number;
  workoutMs: number;
  stepIndex: number;
  rows: number;
  /** What is recorded of it, as the engine's files hold it. */
  record: RecordedRide;
}

function emptyRows(): RecordedRows {
  return {
    wallMs: [],
    state: [],
    holdReason: [],
    workoutMs: [],
    stepIndex: [],
    targetW: [],
    appliedW: [],
    powerW: [],
    cadenceRpm: [],
    heartRateBpm: [],
  };
}

function recordedStep(index: number, startMs: number, step: StandInStep): RecordedStep {
  return {
    index,
    startMs,
    durationMs: step.durationMs,
    startW: step.startW,
    endW: step.endW,
    label: step.label,
  };
}

const ROW_COLUMNS = [
  "wallMs",
  "state",
  "holdReason",
  "workoutMs",
  "stepIndex",
  "targetW",
  "appliedW",
  "powerW",
  "cadenceRpm",
  "heartRateBpm",
] as const satisfies readonly (keyof RecordedRows)[];

const END_REASONS: readonly unknown[] = ["complete", "user_end", "discarded", "interrupted"];
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Whether a stored record is a ride the stand-in can hand out: a header, an end (or none),
 * and every column of rows of the same length. Each record is checked alone, as the engine
 * reads each folder alone: one damaged record hides only itself.
 */
function isRecordedRide(value: unknown): value is RecordedRide {
  if (typeof value !== "object" || value === null) return false;
  const ride = value as Record<string, unknown>;
  const end = ride.end as Record<string, unknown> | null | undefined;
  const rows = ride.rows as Record<string, unknown> | null | undefined;
  if (
    typeof ride.id !== "string" ||
    !RIDE_ID.test(ride.id) ||
    (ride.mode !== "plan" && ride.mode !== "free") ||
    !isNumber(ride.startedWallMs) ||
    typeof ride.source !== "string" ||
    (ride.ftp !== null && !isNumber(ride.ftp)) ||
    (ride.info !== null && typeof ride.info !== "string") ||
    !Array.isArray(ride.steps) ||
    !Array.isArray(ride.events) ||
    !isNumber(ride.droppedLines) ||
    !Array.isArray(ride.unreadableFiles)
  ) {
    return false;
  }
  if (end !== null) {
    if (typeof end !== "object" || !END_REASONS.includes(end.reason)) return false;
    const times = ["endedWallMs", "sessionMs", "workoutMs", "rows", "missedSeconds"] as const;
    if (!times.every((key) => isNumber(end[key])) || !isNumber(end.writeErrors)) return false;
  }
  if (typeof rows !== "object" || rows === null) return false;
  const length = Array.isArray(rows.wallMs) ? rows.wallMs.length : -1;
  return ROW_COLUMNS.every((key) => {
    const column = rows[key];
    return Array.isArray(column) && column.length === length;
  });
}

/** What local storage holds, as it is: damaged records too. Anything but a list reads as none. */
function loadStored(): unknown[] {
  return readStored() ?? [];
}

/**
 * What local storage holds, or null if it cannot be read or holds something other than a
 * list: then no ride can be said to be gone from it.
 */
function readStored(): unknown[] | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** The recorded rides kept in local storage: each damaged record hides only itself. */
function loadRides(): RecordedRide[] {
  return loadStored().filter(isRecordedRide);
}

/** The number after the dash of a ride that started in the same second as another: 1 without. */
function sameSecondNumber(id: string): number {
  return id.length > 15 ? Number(id.slice(16)) : 1;
}

/**
 * How an interrupted ride ended, from what was recorded, as `SessionStore.interruptedEnd`
 * works it out: at its last row or event (or its start), the session never shorter than the
 * workout. The stand-in records one row every second, the first one second after the start,
 * so none is missed. Null if a value it needs is not a number (a damaged record): nothing can
 * be worked out, and the record is left as it is.
 */
function interruptedEnd(ride: RecordedRide): NonNullable<RecordedRide["end"]> | null {
  const count = ride.rows.wallMs.length;
  const lastEvent: unknown = ride.events.at(-1);
  if (lastEvent !== undefined && (typeof lastEvent !== "object" || lastEvent === null)) return null;
  const event = lastEvent as
    Partial<Record<"wallMs" | "sessionMs" | "workoutMs", unknown>> | undefined;
  // 0 only where there is no row, or no event: a row or event there must have its times.
  const hasRow = count > 0;
  const lastRowWall: unknown = hasRow ? ride.rows.wallMs.at(-1) : 0;
  const lastRowWorkout: unknown = hasRow ? ride.rows.workoutMs.at(-1) : 0;
  const eventWall = event ? event.wallMs : 0;
  const eventSession = event ? event.sessionMs : 0;
  const eventWorkout = event ? event.workoutMs : 0;
  if (
    !isNumber(lastRowWall) ||
    !isNumber(lastRowWorkout) ||
    !isNumber(eventWall) ||
    !isNumber(eventSession) ||
    !isNumber(eventWorkout)
  ) {
    return null;
  }
  const workoutMs = Math.max(lastRowWorkout, eventWorkout);
  return {
    reason: "interrupted",
    endedWallMs: Math.max(ride.startedWallMs, lastRowWall, eventWall),
    sessionMs: Math.max(count * TICK_MS, eventSession, workoutMs),
    workoutMs,
    rows: count,
    missedSeconds: 0,
    writeErrors: 0,
  };
}

/** False if the records could not be kept: the storage is full, or not allowed. */
function saveStored(records: readonly unknown[]): boolean {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

class BadRequest extends Error {
  readonly code = "BAD_REQUEST";
}

/** What the plugin rejects with when the phone's storage fails. */
class EngineError extends Error {
  readonly code = "ENGINE_ERROR";
}

/** What a start rejects with when the ride cannot be recorded: nothing was started. */
class RecordingFailed extends Error {
  readonly code = "RECORDING_FAILED";
}

/** As the engine's `SessionStore`: at most this many rides get a name in one second. */
const MAX_SAME_SECOND = 100;

/** `{ id }`: only a name the engine makes, as `Requests.rideId` checks it. */
function rideIdOf(request: Record<string, unknown>): string {
  const id = request.id;
  if (!given(id)) throw new BadRequest("id is missing");
  if (typeof id !== "string") throw new BadRequest("id is not text");
  if (!RIDE_ID.test(id)) throw new BadRequest("id is not the name of a ride");
  return id;
}

/** Durations are measured on this clock: it never jumps when the computer's time is changed. */
const monoNow = () => performance.now();

function given(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** True or false, and nothing else. */
function flag(value: unknown, name: string): boolean {
  if (typeof value !== "boolean")
    throw new BadRequest(`${name} is not true or false: ${String(value)}`);
  return value;
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BadRequest(`${name} is not an object`);
  }
  return value as Record<string, unknown>;
}

function whole(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequest(`${name} is not a whole number from ${min} to ${max}: ${String(value)}`);
  }
  return value;
}

function text(value: unknown, name: string, maxBytes: number): string | null {
  if (!given(value)) return null;
  if (typeof value !== "string") throw new BadRequest(`${name} is not text`);
  if (new TextEncoder().encode(value).length > maxBytes) {
    throw new BadRequest(`${name} is longer than ${maxBytes} bytes`);
  }
  return value;
}

export function freeStep(value: unknown): StandInStep {
  const target = asObject(value, "target");
  const startW = whole(target.watts, "watts", 0, MAX_TARGET_W);
  const label = text(target.label, "label", MAX_LABEL_BYTES) ?? "";
  if (!given(target.toWatts)) {
    if (given(target.seconds)) throw new BadRequest("a steady target has no seconds");
    return { durationMs: 0, startW, endW: startW, label };
  }
  const seconds = whole(target.seconds, "seconds", 1, MAX_SECONDS);
  const endW = whole(target.toWatts, "toWatts", 0, MAX_TARGET_W);
  return { durationMs: seconds * 1000, startW, endW, label };
}

export function planSteps(value: unknown): StandInStep[] {
  if (!Array.isArray(value)) throw new BadRequest("steps is not a list");
  if (value.length === 0) throw new BadRequest("no steps");
  if (value.length > MAX_STEPS) throw new BadRequest(`more than ${MAX_STEPS} steps`);
  let expectedStart = 0;
  return value.map((item: unknown, i) => {
    const step = asObject(item, `step ${i}`);
    const start = whole(step.start, `step ${i} start`, 0, Number.MAX_SAFE_INTEGER);
    if (start !== expectedStart) {
      throw new BadRequest(`step ${i} starts at ${start} s, after ${expectedStart} s`);
    }
    const duration = whole(step.duration, `step ${i} duration`, 1, MAX_SECONDS);
    const watts = whole(step.watts, `step ${i} watts`, 0, MAX_TARGET_W);
    // A ramp (a warm-up or a cool-down) ends at `toWatts`; a steady step has none.
    const endW = given(step.toWatts)
      ? whole(step.toWatts, `step ${i} toWatts`, 0, MAX_TARGET_W)
      : watts;
    const block = whole(step.block, `step ${i} block`, 0, MAX_BLOCK);
    expectedStart = start + duration;
    if (expectedStart > MAX_SECONDS) {
      throw new BadRequest(`the plan is longer than ${MAX_SECONDS} s`);
    }
    return { durationMs: duration * 1000, startW: watts, endW, label: String(block) };
  });
}

/** The ride's id, as the engine names a ride's folder: its start time in UTC. */
function rideId(wallMs: number): string {
  const iso = new Date(wallMs).toISOString();
  return `${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
}

function targetAt(step: StandInStep, offsetMs: number): number {
  if (step.startW === step.endW || step.durationMs <= 0 || offsetMs >= step.durationMs) {
    return step.endW;
  }
  if (offsetMs <= 0) return step.startW;
  return Math.round(step.startW + (step.endW - step.startW) * (offsetMs / step.durationMs));
}

function outOfSight(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export class EngineStandIn extends WebPlugin implements WattFrameEnginePlugin {
  private ride: Ride | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private powerW = 0;
  private heartRateBpm = REST_BPM;
  private lastEnded: RideEnded | null = null;
  /** Rides that could not be kept in local storage: they last until the page is reloaded. */
  private unsaved: RecordedRide[] = [];
  /**
   * Every id this stand-in has given out, as the engine's store keeps them: a ride that was
   * discarded or deleted is gone, but its id is never given out again (see `engineFollower`).
   */
  private issued = new Set<string>();

  /** The rider's choice of block change alerts, as the engine keeps it. */
  private blockAlerts = true;

  constructor() {
    super();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (outOfSight()) this.hold();
      });
    }
  }

  getState(): Promise<EngineState> {
    this.current();
    return Promise.resolve(this.state());
  }

  startRide(request: StartRequest): Promise<StartAnswer> {
    try {
      const req = asObject(request, "request");
      const ftp = given(req.ftp) ? whole(req.ftp, "ftp", 1, MAX_TARGET_W) : null;
      text(req.info, "info", MAX_INFO_BYTES);
      const blockAlerts = given(req.blockAlerts) ? flag(req.blockAlerts, "blockAlerts") : true;
      let steps: StandInStep[];
      let mode: RideMode;
      if (req.mode === "plan") {
        mode = "plan";
        steps = planSteps(req.steps);
      } else if (req.mode === "free") {
        mode = "free";
        steps = [freeStep(req.target)];
      } else {
        throw new BadRequest(`unknown mode: ${String(req.mode)}`);
      }

      // Bringing the ride up to now can end it, and a listener of that end can start another.
      this.current();
      if (this.ride) return this.started("already_riding");
      if (outOfSight()) return this.started("not_in_front");

      const starts: number[] = [];
      let at = 0;
      for (const step of steps) {
        starts.push(at);
        at += step.durationMs;
      }
      this.blockAlerts = blockAlerts;
      const now = monoNow();
      const startedWallMs = Date.now();
      const id = this.freeId(rideId(startedWallMs));
      this.ride = {
        id,
        mode,
        ftp: ftp ?? 200,
        steps,
        starts,
        totalMs: at,
        state: "running",
        holdReason: null,
        startedMono: now,
        lastMono: now,
        workoutMs: 0,
        stepIndex: 0,
        rows: 0,
        record: {
          id,
          mode,
          startedWallMs,
          source: "simulated",
          ftp,
          info: text(req.info, "info", MAX_INFO_BYTES),
          end: null,
          steps: steps.map((step, index) => recordedStep(index, starts[index] ?? 0, step)),
          rows: emptyRows(),
          events: [],
          droppedLines: 0,
          unreadableFiles: [],
        },
      };
      this.timer = setInterval(() => this.tick(), TICK_MS);
      return this.started("started");
    } catch (e) {
      return Promise.reject(e);
    }
  }

  pause(): Promise<CommandAnswer> {
    return this.command((ride) => {
      if (ride.state !== "running") return false;
      ride.state = "paused";
      return true;
    });
  }

  resume(): Promise<CommandAnswer> {
    return this.command((ride) => {
      if ((ride.state !== "paused" && ride.state !== "hold") || outOfSight()) return false;
      ride.state = "running";
      ride.holdReason = null;
      return true;
    });
  }

  end(): Promise<CommandAnswer> {
    return this.command(() => this.finish("user_end"));
  }

  discard(): Promise<CommandAnswer> {
    return this.command(() => this.finish("discarded"));
  }

  changeTarget(target: FreeTarget): Promise<CommandAnswer> {
    try {
      const step = freeStep(target);
      return this.command((ride) => {
        if (ride.mode !== "free" || ride.state !== "running") return false;
        ride.steps.push(step);
        ride.starts.push(ride.workoutMs);
        ride.stepIndex = ride.steps.length - 1;
        ride.record.steps.push(recordedStep(ride.stepIndex, Math.round(ride.workoutMs), step));
        return true;
      });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /**
   * Takes the choice and checks it as the engine does. The stand-in sends no alerts: it
   * moves one second at a time, too coarse for an alert's moment.
   */
  setBlockAlerts(request: { on: boolean }): Promise<CommandAnswer> {
    try {
      const req = asObject(request, "request");
      if (!given(req.on)) throw new BadRequest("on is missing");
      const on = flag(req.on, "on");
      const done = on !== this.blockAlerts;
      this.blockAlerts = on;
      this.current();
      return Promise.resolve({ done, state: this.state() });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  listRides(): Promise<{ rides: RideEntry[] }> {
    this.current();
    const rides = this.recorded()
      .filter((ride) => ride.end !== null && ride.end.reason !== "discarded")
      // Newest first, as the engine lists them: by start, then "-10" after "-9".
      .sort(
        (a, b) =>
          b.startedWallMs - a.startedWallMs || sameSecondNumber(b.id) - sameSecondNumber(a.id),
      )
      .map(({ id, mode, startedWallMs, source, ftp, end }) => ({
        id,
        mode,
        startedWallMs,
        source,
        ftp,
        end: end as NonNullable<typeof end>,
      }));
    return Promise.resolve({ rides });
  }

  readRide(request: { id: string }): Promise<{ ride: RecordedRide | null }> {
    try {
      const id = rideIdOf(asObject(request, "request"));
      this.current();
      const ride = this.recorded().find((item) => item.id === id) ?? null;
      return Promise.resolve({ ride: ride && structuredClone(ride) });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  setRideInfo(request: { id: string; info: string }): Promise<{ done: boolean }> {
    try {
      const req = asObject(request, "request");
      const id = rideIdOf(req);
      if (!given(req.info)) throw new BadRequest("info is missing");
      const info = text(req.info, "info", MAX_INFO_BYTES) ?? "";
      // The ride being recorded keeps the info it started with.
      if (this.current()?.id === id) return Promise.resolve({ done: false });
      const kept = this.unsaved.find((ride) => ride.id === id);
      if (kept) {
        kept.info = info;
        return Promise.resolve({ done: true });
      }
      // Only that record changes: the others, damaged ones too, are written back as they were.
      const stored = loadStored();
      const index = stored.findIndex((item) => isRecordedRide(item) && item.id === id);
      if (index < 0) return Promise.resolve({ done: false });
      stored[index] = { ...(stored[index] as RecordedRide), info };
      if (!saveStored(stored)) throw new EngineError("the ride's info could not be written");
      return Promise.resolve({ done: true });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  deleteRide(request: { id: string }): Promise<{ done: boolean }> {
    try {
      const id = rideIdOf(asObject(request, "request"));
      // The ride being recorded is discarded, not deleted.
      if (this.current()?.id === id) return Promise.resolve({ done: false });
      // Storage that cannot be read: the ride may still be there, so it is not gone.
      const stored = readStored();
      if (stored === null) return Promise.resolve({ done: false });
      const hasId = (item: unknown) =>
        typeof item === "object" && item !== null && (item as { id?: unknown }).id === id;
      const records = stored.filter(hasId);
      // As the engine: only a ride the Completed list can show is deleted. A record that
      // cannot be read, a ride that did not end (it is saved or discarded instead) and one
      // that ended as discarded are left alone. Two tabs that start in the same second can
      // store two records under one id: unless every one is a completed ride, none is
      // removed. A ride kept only in memory has always ended.
      const completed = (item: unknown) =>
        isRecordedRide(item) && item.end !== null && item.end.reason !== "discarded";
      if (!records.every(completed)) return Promise.resolve({ done: false });
      // Storage that cannot be written: still whole, the ride kept in memory too.
      if (records.length > 0 && !saveStored(stored.filter((item) => !hasId(item)))) {
        return Promise.resolve({ done: false });
      }
      // Nothing there by that id any more: gone.
      this.unsaved = this.unsaved.filter((ride) => ride.id !== id);
      return Promise.resolve({ done: true });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  listInterrupted(): Promise<{ rides: InterruptedEntry[] }> {
    const open = this.current()?.id;
    const rides = this.recorded()
      // A record whose end cannot be worked out is never offered: Save could not keep it.
      .filter((ride) => ride.end === null && ride.id !== open && interruptedEnd(ride) !== null)
      .sort(
        (a, b) =>
          b.startedWallMs - a.startedWallMs || sameSecondNumber(b.id) - sameSecondNumber(a.id),
      )
      .map(({ id, mode, startedWallMs, source, ftp }) => ({
        id,
        mode,
        startedWallMs,
        source,
        ftp,
        end: null,
      }));
    return Promise.resolve({ rides });
  }

  finishInterrupted(request: { id: string }): Promise<{ done: boolean }> {
    try {
      const id = rideIdOf(asObject(request, "request"));
      if (this.current()?.id === id) return Promise.resolve({ done: false });
      const kept = this.unsaved.find((ride) => ride.id === id);
      if (kept) return Promise.resolve({ done: kept.end?.reason !== "discarded" });
      const stored = loadStored();
      const index = stored.findIndex((item) => isRecordedRide(item) && item.id === id);
      if (index < 0) return Promise.resolve({ done: false });
      const ride = stored[index] as RecordedRide;
      if (ride.end !== null) return Promise.resolve({ done: ride.end.reason !== "discarded" });
      const end = interruptedEnd(ride);
      if (end === null) return Promise.resolve({ done: false });
      stored[index] = { ...ride, end };
      if (!saveStored(stored)) throw new EngineError("the ride's end could not be written");
      return Promise.resolve({ done: true });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  discardInterrupted(request: { id: string }): Promise<{ done: boolean }> {
    try {
      const id = rideIdOf(asObject(request, "request"));
      if (this.current()?.id === id) return Promise.resolve({ done: false });
      // A ride kept only in memory has ended: it is never an interrupted one.
      if (this.unsaved.some((ride) => ride.id === id)) return Promise.resolve({ done: false });
      // Storage that cannot be read: the ride may still be there, so it is not gone.
      const stored = readStored();
      if (stored === null) return Promise.resolve({ done: false });
      const hasId = (item: unknown) =>
        typeof item === "object" && item !== null && (item as { id?: unknown }).id === id;
      const record = stored.find(hasId);
      // Nothing there by that id: gone already.
      if (record === undefined) return Promise.resolve({ done: true });
      // A record that cannot be read, a ride that ended, or one whose end cannot be worked
      // out (never offered) is left alone.
      if (!isRecordedRide(record) || record.end !== null || interruptedEnd(record) === null) {
        return Promise.resolve({ done: false });
      }
      return Promise.resolve({ done: saveStored(stored.filter((item) => !hasId(item))) });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  readRideSoFar(): Promise<{ ride: RecordedRide | null }> {
    const ride = this.current();
    return Promise.resolve({ ride: ride && structuredClone(ride.record) });
  }

  /** The page went out of sight: a running ride goes on hold. */
  hold(): boolean {
    const ride = this.current();
    if (!ride || ride.state !== "running") return false;
    ride.state = "hold";
    ride.holdReason = "interrupted";
    this.notifyListeners("update", this.state());
    return true;
  }

  private started(result: StartAnswer["result"]): Promise<StartAnswer> {
    return Promise.resolve({ result, state: this.state() });
  }

  /** Runs [action] on the ride as it is now: a plan that ended meanwhile has ended first. */
  private command(action: (ride: Ride) => boolean): Promise<CommandAnswer> {
    const ride = this.current();
    const done = ride !== null && action(ride);
    if (done && this.ride) this.notifyListeners("update", this.state());
    return Promise.resolve({ done, state: this.state() });
  }

  /** Brings the ride up to now and returns it; null if there is none, or it just ended. */
  private current(): Ride | null {
    const ride = this.ride;
    if (!ride) return null;
    const now = monoNow();
    if (ride.state === "running") ride.workoutMs += now - ride.lastMono;
    ride.lastMono = now;
    if (ride.mode === "plan") {
      if (ride.workoutMs >= ride.totalMs) {
        ride.workoutMs = ride.totalMs;
        this.finish("complete");
        return null;
      }
      while (
        ride.stepIndex < ride.steps.length - 1 &&
        ride.workoutMs >= (ride.starts[ride.stepIndex + 1] ?? 0)
      ) {
        ride.stepIndex++;
      }
    }
    return ride;
  }

  private tick(): void {
    const ride = this.current();
    if (!ride) return;
    const target = ride.state === "running" ? this.target(ride) : 0;
    // The rider follows the trainer: most of the way there each second.
    this.powerW += (target - this.powerW) * 0.6;
    const effort = Math.min(this.powerW / ride.ftp, 1.2);
    this.heartRateBpm += (REST_BPM + 108 * effort - this.heartRateBpm) * 0.1;
    ride.rows++;
    const state = this.state();
    const rows = ride.record.rows;
    rows.wallMs.push(Date.now());
    rows.state.push(ride.state as Exclude<RideState, "none">);
    rows.holdReason.push(ride.holdReason);
    rows.workoutMs.push(state.workoutMs);
    rows.stepIndex.push(ride.stepIndex);
    rows.targetW.push(state.targetW ?? 0);
    rows.appliedW.push(state.appliedW);
    rows.powerW.push(state.powerW);
    rows.cadenceRpm.push(state.cadenceRpm);
    rows.heartRateBpm.push(state.heartRateBpm);
    this.notifyListeners("update", state);
  }

  /** Ends the ride, in the plugin's order: the end once, then the update that says there is none. */
  private finish(reason: EndReason): boolean {
    const ride = this.ride;
    if (!ride) return false;
    this.ride = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.powerW = 0;
    const ended: RideEnded = {
      rideId: ride.id,
      reason,
      mode: ride.mode,
      endedWallMs: Date.now(),
      sessionMs: Math.round(monoNow() - ride.startedMono),
      workoutMs: Math.round(ride.workoutMs),
      rows: ride.rows,
      missedSeconds: 0,
      writeErrors: 0,
    };
    this.lastEnded = ended;
    if (reason !== "discarded") {
      const {
        reason: why,
        endedWallMs,
        sessionMs,
        workoutMs,
        rows,
        missedSeconds,
        writeErrors,
      } = ended;
      const end = {
        reason: why,
        endedWallMs,
        sessionMs,
        workoutMs,
        rows,
        missedSeconds,
        writeErrors,
      };
      const record = { ...ride.record, end };
      if (!saveStored([...loadStored(), record])) this.unsaved.push(record);
    }
    this.notifyListeners("rideEnded", ended, true);
    this.notifyListeners("update", this.state());
    return true;
  }

  /** The recorded rides, read from the storage every time, as the engine reads its folder. */
  private recorded(): RecordedRide[] {
    return [...loadRides(), ...this.unsaved];
  }

  /**
   * [base], or with `-2`, `-3`... if a kept ride has it: two rides started in one second. A
   * stored record that cannot be read keeps its id too, as a folder keeps its name: Delete
   * removes by id, and must never take a new ride with a damaged one. An id this stand-in gave
   * out before is taken too, even if its ride is gone. Past `-100` there is no name left
   * (`RECORDING_FAILED`), as on the phone: the id must stay one the stand-in reads back.
   */
  private freeId(base: string): string {
    const taken = new Set<unknown>([
      ...loadStored().map((record) =>
        typeof record === "object" && record !== null && "id" in record ? record.id : null,
      ),
      ...this.unsaved.map((ride) => ride.id),
      ...this.issued,
    ]);
    let id = base;
    for (let n = 2; taken.has(id); n++) {
      if (n > MAX_SAME_SECOND) throw new RecordingFailed(`no free name for ${base}`);
      id = `${base}-${n}`;
    }
    this.issued.add(id);
    return id;
  }

  private target(ride: Ride): number {
    const step = ride.steps[ride.stepIndex];
    return step ? targetAt(step, ride.workoutMs - (ride.starts[ride.stepIndex] ?? 0)) : 0;
  }

  private state(): EngineState {
    const ride = this.ride;
    const measured = ride !== null && ride.state !== "hold";
    const base = {
      trainer: "ready" as const,
      heartRate: "ready" as const,
      powerW: measured ? Math.round(this.powerW) : null,
      cadenceRpm: measured ? (this.powerW > 5 ? 88 : 0) : null,
      heartRateBpm: ride ? Math.round(this.heartRateBpm) : null,
      missedSeconds: 0,
      writeErrors: 0,
      lastEnded: this.lastEnded,
    };
    if (!ride) {
      return {
        ...base,
        rideId: null,
        state: "none",
        holdReason: null,
        mode: null,
        sessionMs: 0,
        workoutMs: 0,
        totalMs: null,
        stepIndex: 0,
        stepCount: 0,
        stepLabel: "",
        stepElapsedMs: 0,
        stepRemainingMs: null,
        targetW: null,
        appliedW: null,
        rows: 0,
      };
    }
    const step = ride.steps[ride.stepIndex];
    const elapsed = Math.round(ride.workoutMs - (ride.starts[ride.stepIndex] ?? 0));
    const hasEnd =
      step !== undefined &&
      (ride.mode === "plan" || (step.startW !== step.endW && elapsed < step.durationMs));
    const targetW = this.target(ride);
    return {
      ...base,
      rideId: ride.id,
      state: ride.state,
      holdReason: ride.holdReason,
      mode: ride.mode,
      sessionMs: Math.round(monoNow() - ride.startedMono),
      workoutMs: Math.round(ride.workoutMs),
      totalMs: ride.mode === "plan" ? ride.totalMs : null,
      stepIndex: ride.stepIndex,
      stepCount: ride.steps.length,
      stepLabel: step?.label ?? "",
      stepElapsedMs: elapsed,
      stepRemainingMs: hasEnd && step ? Math.max(0, step.durationMs - elapsed) : null,
      targetW,
      appliedW: ride.state === "running" ? targetW : null,
      rows: ride.rows,
    };
  }
}
