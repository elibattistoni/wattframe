import type { Devices } from "../platform/engine";

/** The devices as the engine has them with no real trainer remembered: the simulated ones. */
export const simulatedDevices: Devices = {
  available: true,
  simulated: true,
  trainer: null,
  heartRate: null,
  cadence: null,
};
