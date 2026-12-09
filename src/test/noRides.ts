import type { CompletedSource } from "../app/CompletedRidesContext";

const handle = { remove: () => Promise.resolve() };

/**
 * An engine with no recorded rides, for the Completed rides provider in tests of views that
 * only count rides (the Ride ready view's recent workouts) and record none themselves.
 */
export const noRides: CompletedSource = {
  listRides: () => Promise.resolve({ rides: [] }),
  readRide: () => Promise.resolve({ ride: null }),
  setRideInfo: () => Promise.resolve({ done: false }),
  deleteRide: () => Promise.resolve({ done: false }),
  addListener: () => Promise.resolve(handle),
  onFront: () => Promise.resolve(handle),
};
