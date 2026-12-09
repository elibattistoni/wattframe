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
export type HoldReason = "trainer_disconnected" | "trainer_silent" | "interrupted";
export type RideMode = "plan" | "free";
export type LinkState = "idle" | "ready" | "reconnecting";
export type EndReason = "complete" | "user_end" | "discarded";
/** `not_in_front`: the app left the front before the start arrived; nothing was started. */
export type StartResult =
  "started" | "already_riding" | "invalid_setup" | "trainer_not_ready" | "not_in_front";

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
  /** Seconds recorded, and seconds the engine did not run (not filled in). */
  rows: number;
  missedSeconds: number;
  /** Rows and events that could not be written. The ride went on. */
  writeErrors: number;
}

/** How a ride ended. Sent once per ride. */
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
}

export type StartRequest =
  | {
      mode: "plan";
      /** The workout as `expand()` gives it. A step must start where the one before ends. */
      steps: readonly Step[];
      ftp?: number;
      /** Kept with the ride as given (the workout as built, its name). The engine never reads it. */
      info?: string;
    }
  | { mode: "free"; target: FreeTarget; ftp?: number; info?: string };

export interface StartAnswer {
  result: StartResult;
  state: EngineState;
}

export interface CommandAnswer {
  /** Whether the command changed anything: Pause on a paused ride does not. */
  done: boolean;
  state: EngineState;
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
  addListener(
    event: "update",
    listener: (state: EngineState) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: "rideEnded",
    listener: (ended: RideEnded) => void,
  ): Promise<PluginListenerHandle>;
}

export const engine = registerPlugin<WattFrameEnginePlugin>("WattFrameEngine", {
  web: () => import("./engineStandIn").then((module) => new module.EngineStandIn()),
});

/**
 * Calls [onState] with the engine's state: now, at every update, and every time the app
 * comes back to the front (updates sent while the web view was paused are lost). Returns
 * the function that stops it.
 */
export function followEngine(onState: (state: EngineState) => void): () => void {
  let following = true;
  // Counts the states received. A read whose answer arrives after a newer state is dropped,
  // so an older state never replaces a newer one.
  let received = 0;
  const handles: Promise<PluginListenerHandle>[] = [];
  const read = () => {
    const asked = received;
    engine.getState().then(
      (state) => {
        if (!following || received !== asked) return;
        received++;
        onState(state);
      },
      () => {
        // The next update or the next return to the front reads it again.
      },
    );
  };

  handles.push(
    engine.addListener("update", (state) => {
      if (!following) return;
      received++;
      onState(state);
    }),
  );
  if (Capacitor.isNativePlatform()) {
    handles.push(
      CapacitorApp.addListener("resume", () => {
        if (following) read();
      }),
    );
  }
  read();

  return () => {
    following = false;
    for (const handle of handles) void handle.then((h) => h.remove());
  };
}
