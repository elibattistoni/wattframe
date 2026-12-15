import type { Devices, EngineState, RememberedDevice } from "../platform/engine";

/** The devices as the engine has them with no real trainer remembered: the simulated ones. */
export const simulatedDevices: Devices = {
  available: true,
  simulated: true,
  trainer: null,
  heartRate: null,
  cadence: null,
};

const noProblem = { problem: null, sendsCadence: null, targetPower: null };

/** A remembered trainer, connected unless the test says otherwise. */
export const aTrainer = (changes: Partial<RememberedDevice> = {}): RememberedDevice => ({
  ...noProblem,
  id: "C4:7C:8D:6A:4F:2A",
  name: "KICKR CORE 4F2A",
  state: "ready",
  phase: "ready",
  sendsCadence: true,
  targetPower: true,
  ...changes,
});

/** A remembered heart rate monitor, connected unless the test says otherwise. */
export const aStrap = (changes: Partial<RememberedDevice> = {}): RememberedDevice => ({
  ...noProblem,
  id: "E1:22:33:44:91:C0",
  name: "HRM-Pro 91C0",
  state: "ready",
  phase: null,
  ...changes,
});

/** A remembered cadence sensor without a name, connected unless the test says otherwise. */
export const aSensor = (changes: Partial<RememberedDevice> = {}): RememberedDevice => ({
  ...noProblem,
  id: "D0:11:22:33:77:D1",
  name: null,
  state: "ready",
  phase: null,
  ...changes,
});

/** The trainer and sensors a rider added in a build with real devices. */
export const realDevices = (changes: Partial<Devices> = {}): Devices => ({
  ...simulatedDevices,
  simulated: false,
  trainer: aTrainer(),
  ...changes,
});

/** The engine's state with no ride: its trainer as the devices have it. */
export const noRideWith = (devices: Devices, changes: Partial<EngineState> = {}): EngineState => ({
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
  powerW: null,
  cadenceRpm: null,
  heartRateBpm: null,
  trainer: devices.simulated ? "ready" : (devices.trainer?.state ?? "idle"),
  heartRate: devices.simulated ? "ready" : (devices.heartRate?.state ?? "idle"),
  cadenceSensor: null,
  cadenceSource: null,
  rows: 0,
  missedSeconds: 0,
  writeErrors: 0,
  starting: false,
  resuming: false,
  refusedAgain: false,
  devices,
  lastEnded: null,
  ...changes,
});
