import { expect, test } from "vitest";
import { engine, type EngineState } from "./engine";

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
