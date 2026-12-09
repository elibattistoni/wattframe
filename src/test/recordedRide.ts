import type { RecordedRide, RideEntry, RideMode } from "../platform/engine";

/** A stretch of a made-up ride: so many seconds at one power (null: nothing measured). */
export interface Stretch {
  seconds: number;
  watts: number | null;
  /** "running" unless said otherwise. */
  state?: "running" | "paused" | "hold";
  /**
   * A new target starts with this stretch: steady at `watts`, or a ramp to `toWatts`. Without
   * one the stretch goes on with the target before (the first: steady 150 W, "Z2").
   */
  target?: { watts: number; toWatts?: number; seconds?: number; label?: string };
  /** Heart rate in each second: 120 unless said otherwise; null: nothing measured. */
  heartRate?: number | null;
  /** Cadence in each second: 88 while there is power unless said otherwise. */
  cadence?: number | null;
}

interface RideOptions {
  id?: string;
  mode?: RideMode;
  /** When it started. The id follows it unless given. */
  startedWallMs?: number;
  ftp?: number | null;
  name?: string;
  info?: string | null;
  droppedLines?: number;
  unreadableFiles?: string[];
}

/** The engine's id for a start time: `20261208-204512`, in UTC. */
export function idOf(wallMs: number): string {
  const iso = new Date(wallMs).toISOString();
  return `${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
}

/**
 * A recorded ride as the engine gives it back, one row a second, for tests: the browser
 * tests put such rides in the stand-in's storage, the unit tests hand them to the views.
 */
export function recordedRide(
  stretches: readonly Stretch[],
  options: RideOptions = {},
): RecordedRide {
  const startedWallMs = options.startedWallMs ?? Date.UTC(2026, 11, 4, 17, 30);
  const mode = options.mode ?? "free";
  const rows: RecordedRide["rows"] = {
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
  let workoutMs = 0;
  let second = 0;
  const steps: RecordedRide["steps"] = [];
  for (const stretch of stretches) {
    if (stretch.target || steps.length === 0) {
      const target = stretch.target ?? { watts: 150, label: "Z2" };
      steps.push({
        index: steps.length,
        startMs: workoutMs,
        durationMs: target.toWatts === undefined ? 0 : (target.seconds ?? stretch.seconds) * 1000,
        startW: target.watts,
        endW: target.toWatts ?? target.watts,
        label: target.label ?? "",
      });
    }
    const step = steps[steps.length - 1] as RecordedRide["steps"][number];
    const state = stretch.state ?? "running";
    for (let i = 0; i < stretch.seconds; i++) {
      second++;
      if (state === "running") workoutMs += 1000;
      rows.wallMs.push(startedWallMs + second * 1000);
      rows.state.push(state);
      rows.holdReason.push(state === "hold" ? "interrupted" : null);
      rows.workoutMs.push(workoutMs);
      rows.stepIndex.push(step.index);
      rows.targetW.push(stretch.target || steps.length > 1 ? step.endW : (stretch.watts ?? 0));
      rows.appliedW.push(state === "running" ? stretch.watts : null);
      rows.powerW.push(state === "hold" ? null : stretch.watts);
      rows.cadenceRpm.push(
        stretch.cadence !== undefined ? stretch.cadence : stretch.watts ? 88 : null,
      );
      rows.heartRateBpm.push(stretch.heartRate !== undefined ? stretch.heartRate : 120);
    }
  }
  const info =
    options.info !== undefined
      ? options.info
      : options.name === undefined
        ? null
        : JSON.stringify({ version: 1, name: options.name });
  return {
    id: options.id ?? idOf(startedWallMs),
    mode,
    startedWallMs,
    source: "simulated",
    ftp: options.ftp === undefined ? 250 : options.ftp,
    info,
    end: {
      reason: "user_end",
      endedWallMs: startedWallMs + second * 1000,
      sessionMs: second * 1000,
      workoutMs,
      rows: second,
      missedSeconds: 0,
      writeErrors: 0,
    },
    steps,
    rows,
    events: [],
    droppedLines: options.droppedLines ?? 0,
    unreadableFiles: options.unreadableFiles ?? [],
  };
}

/**
 * A ride the app's stop cut short, as the engine gives it back: no end. The browser tests put
 * such a ride in the stand-in's storage to get the Interrupted ride sheet at launch.
 */
export function interruptedRide(
  stretches: readonly Stretch[],
  options: RideOptions = {},
): RecordedRide {
  return { ...recordedRide(stretches, options), end: null };
}

/** The entry the engine lists for a recorded ride. */
export function entryOf(ride: RecordedRide): RideEntry {
  const { id, mode, startedWallMs, source, ftp, end } = ride;
  if (!end) throw new Error("a ride without an end is not listed");
  return { id, mode, startedWallMs, source, ftp, end };
}
