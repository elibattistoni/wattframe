import { expect, test, vi } from "vitest";
import { engine, engineFollower, type EngineState } from "./engine";

// In a browser (here jsdom) Capacitor loads the stand-in in place of the engine.

test("calls made before the stand-in has loaded all reach the same one", async () => {
  const updates: EngineState[] = [];
  // What followEngine does first: a listener and a read, at the same moment.
  const [handle] = await Promise.all([
    engine.addListener("update", (state) => updates.push(state)),
    engine.getState(),
  ]);

  const { result } = await engine.startRide({ mode: "free", target: { watts: 150 } });
  expect(result).toBe("started");
  // The stand-in sends an update every second of the ride.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  expect(updates.at(-1)?.state).toBe("running");

  await engine.discard();
  await handle.remove();
});

test("a ride started again in the same second as a discarded one is followed", async () => {
  vi.useFakeTimers({
    now: Date.UTC(2026, 11, 9, 7, 30, 5),
    toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date", "performance"],
  });
  try {
    const seen: EngineState[] = [];
    const follower = engineFollower((state) => seen.push(state));
    await engine.startRide({ mode: "free", target: { watts: 150 } });
    await engine.discard();
    const { state } = await engine.startRide({ mode: "free", target: { watts: 150 } });
    follower.read();
    await vi.advanceTimersByTimeAsync(3000);

    // The discarded ride is the last one ended; the new one has an id of its own.
    expect(seen.at(-1)?.lastEnded?.reason).toBe("discarded");
    expect(seen.at(-1)).toMatchObject({ rideId: state.rideId, state: "running" });
    expect(seen.at(-1)?.rideId).not.toBe(seen.at(-1)?.lastEnded?.rideId);
    follower.stop();
    await engine.discard();
  } finally {
    vi.useRealTimers();
  }
});
