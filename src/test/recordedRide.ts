import type { RecordedRide, RideEntry, RideMode } from "../platform/engine";

/** A stretch of a made-up ride: so many seconds at one power (null: nothing measured). */
export interface Stretch {
  seconds: number;
  watts: number | null;
  /** "running" unless said otherwise. */
  state?: "running" | "paused" | "hold";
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
  for (const stretch of stretches) {
    const state = stretch.state ?? "running";
    for (let i = 0; i < stretch.seconds; i++) {
      second++;
      if (state === "running") workoutMs += 1000;
      rows.wallMs.push(startedWallMs + second * 1000);
      rows.state.push(state);
      rows.holdReason.push(state === "hold" ? "interrupted" : null);
      rows.workoutMs.push(workoutMs);
      rows.stepIndex.push(0);
      rows.targetW.push(stretch.watts ?? 0);
      rows.appliedW.push(state === "running" ? stretch.watts : null);
      rows.powerW.push(state === "hold" ? null : stretch.watts);
      rows.cadenceRpm.push(stretch.watts ? 88 : null);
      rows.heartRateBpm.push(120);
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
    steps: [{ index: 0, startMs: 0, durationMs: 0, startW: 150, endW: 150, label: "Z2" }],
    rows,
    events: [],
    droppedLines: options.droppedLines ?? 0,
    unreadableFiles: options.unreadableFiles ?? [],
  };
}

/** The entry the engine lists for a recorded ride. */
export function entryOf(ride: RecordedRide): RideEntry {
  const { id, mode, startedWallMs, source, ftp, end } = ride;
  if (!end) throw new Error("a ride without an end is not listed");
  return { id, mode, startedWallMs, source, ftp, end };
}
