import { afterEach, expect, test, vi } from "vitest";
import type { EngineState } from "./engine";

// The Android side, faked: the plugin's getState and update listeners, and the app's resume.
const native = vi.hoisted(() => ({
  state: { state: "none" } as Partial<EngineState>,
  updates: [] as ((state: Partial<EngineState>) => void)[],
  resumes: [] as (() => void)[],
  removed: 0,
  getState: vi.fn(),
}));

const handle = () =>
  Promise.resolve({
    remove: () => {
      native.removed++;
      return Promise.resolve();
    },
  });

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    getState: native.getState.mockImplementation(() => Promise.resolve({ ...native.state })),
    addListener: (_event: string, listener: (state: Partial<EngineState>) => void) => {
      native.updates.push(listener);
      return handle();
    },
  }),
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: (_event: string, listener: () => void) => {
      native.resumes.push(listener);
      return handle();
    },
  },
}));

const { engineFollower, followEngine } = await import("./engine");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  native.updates.length = 0;
  native.resumes.length = 0;
  native.removed = 0;
  native.getState.mockClear();
  native.getState.mockImplementation(() => Promise.resolve({ ...native.state }));
});

test("the state is read at once, taken from every update, and read again on return to the front", async () => {
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  await flush();
  expect(seen).toEqual([{ state: "none" }]);

  native.updates[0]?.({ state: "running" });
  expect(seen.at(-1)).toEqual({ state: "running" });

  // Updates sent while the web view was paused are lost: the return to the front reads again.
  native.state = { state: "hold" };
  native.resumes[0]?.();
  await flush();
  expect(seen.at(-1)).toEqual({ state: "hold" });
  expect(native.getState).toHaveBeenCalledTimes(2);

  stop();
  await flush();
  expect(native.removed).toBe(2);
});

test("nothing arrives after stop, not even an answer already on its way", async () => {
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  stop();
  native.updates[0]?.({ state: "running" });
  await flush();
  expect(seen).toEqual([]);
});

test("an older read never replaces a newer update", async () => {
  let answer: (state: Partial<EngineState>) => void = () => {};
  native.getState.mockImplementationOnce(
    () => new Promise<Partial<EngineState>>((resolve) => (answer = resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  // The read is on its way; an update arrives first, then the read's older answer.
  native.updates[0]?.({ state: "running" });
  answer({ state: "none" });
  await flush();
  expect(seen).toEqual([{ state: "running" }]);
  stop();
});

test("of two reads on their way, the later one wins", async () => {
  const answers: ((state: Partial<EngineState>) => void)[] = [];
  native.getState.mockImplementation(
    () => new Promise<Partial<EngineState>>((resolve) => answers.push(resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  // The first read is on its way; the app returns to the front and reads again.
  native.resumes[0]?.();
  answers[0]?.({ state: "running" });
  answers[1]?.({ state: "hold" });
  await flush();
  expect(seen).toEqual([{ state: "running" }, { state: "hold" }]);

  // The other way round: the later read answers first, the older answer is dropped.
  native.resumes[0]?.();
  native.resumes[0]?.();
  answers[3]?.({ state: "paused" });
  answers[2]?.({ state: "running" });
  await flush();
  expect(seen.at(-1)).toEqual({ state: "paused" });
  stop();
});

test("read asks again, in order with the updates, and does nothing after stop", async () => {
  const answers: ((state: Partial<EngineState>) => void)[] = [];
  native.getState.mockImplementation(
    () => new Promise<Partial<EngineState>>((resolve) => answers.push(resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const follower = engineFollower((state) => seen.push(state));
  answers[0]?.({ state: "none" });
  await flush();

  // A command answered; the view reads again. An update that arrives after the read began
  // is newer than its answer.
  follower.read();
  native.updates[0]?.({ state: "paused" });
  answers[1]?.({ state: "running" });
  await flush();
  expect(seen).toEqual([{ state: "none" }, { state: "paused" }]);

  follower.stop();
  follower.read();
  expect(native.getState).toHaveBeenCalledTimes(2);
});

test("a state the engine made before the last one shown is dropped, whenever it arrives", async () => {
  const answers: ((state: Partial<EngineState>) => void)[] = [];
  native.getState.mockImplementation(
    () => new Promise<Partial<EngineState>>((resolve) => answers.push(resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const follower = engineFollower((state) => seen.push(state));
  const ride = { rideId: "r1", state: "running" } as const;
  answers[0]?.({ ...ride, sessionMs: 10_000, workoutMs: 10_000, powerW: 200 });
  await flush();

  // A command answered and the view read again; an update the engine sent before that answer
  // crossed it on the bridge and arrives after it.
  follower.read();
  answers[1]?.({ ...ride, sessionMs: 12_000, workoutMs: 12_000, powerW: 250 });
  await flush();
  native.updates[0]?.({ ...ride, sessionMs: 11_000, workoutMs: 11_000, powerW: 180 });
  expect(seen.map((state) => state.powerW)).toEqual([200, 250]);

  // The next update is newer: it passes. One made at the same moment cannot be ordered: it
  // passes too.
  native.updates[0]?.({ ...ride, sessionMs: 13_000, workoutMs: 13_000, powerW: 260 });
  native.updates[0]?.({ ...ride, sessionMs: 13_000, workoutMs: 13_000, powerW: 261 });
  expect(seen.map((state) => state.powerW)).toEqual([200, 250, 260, 261]);
  follower.stop();
});

test("a pause and a resume pass even though the ride time stands still between them", () => {
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  const ride = { rideId: "r1", workoutMs: 30_000 } as const;
  native.updates[0]?.({ ...ride, state: "paused", sessionMs: 30_000 });
  native.updates[0]?.({ ...ride, state: "paused", sessionMs: 45_000 });
  native.updates[0]?.({ ...ride, state: "running", sessionMs: 46_000 });
  expect(seen.map((state) => state.state)).toEqual(["paused", "paused", "running"]);
  stop();
});

test("no ride and a new ride always pass; a ride that ended never comes back", () => {
  const seen: Partial<EngineState>[] = [];
  const stop = followEngine((state) => seen.push(state));
  const ended = { rideId: "r1" } as EngineState["lastEnded"];
  native.updates[0]?.({ rideId: "r1", state: "running", sessionMs: 60_000 });
  native.updates[0]?.({ rideId: null, state: "none", sessionMs: 0, lastEnded: ended });
  // A late update of the ride that ended.
  native.updates[0]?.({ rideId: "r1", state: "running", sessionMs: 59_000 });
  expect(seen.map((state) => state.rideId)).toEqual(["r1", null]);

  // A new ride starts with a clock lower than the last ride's: it passes.
  native.updates[0]?.({ rideId: "r2", state: "running", sessionMs: 1_000, lastEnded: ended });
  native.updates[0]?.({ rideId: "r1", state: "running", sessionMs: 61_000 });
  // And the next ride, after r2 ends without its end having been seen.
  native.updates[0]?.({ rideId: null, state: "none", sessionMs: 0, lastEnded: ended });
  native.updates[0]?.({ rideId: "r3", state: "running", sessionMs: 500, lastEnded: ended });
  expect(seen.map((state) => state.rideId)).toEqual(["r1", null, "r2", null, "r3"]);
  stop();
});

test("a read's answer made after an update wins, whichever arrives first", async () => {
  const answers: ((state: Partial<EngineState>) => void)[] = [];
  native.getState.mockImplementation(
    () => new Promise<Partial<EngineState>>((resolve) => answers.push(resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const follower = engineFollower((state) => seen.push(state));
  const ride = { rideId: "r1" } as const;
  answers[0]?.({ ...ride, state: "running", sessionMs: 10_000 });
  await flush();

  // The read began first, but the engine answered it after the update it had already sent.
  follower.read();
  native.updates[0]?.({ ...ride, state: "running", sessionMs: 11_000 });
  answers[1]?.({ ...ride, state: "hold", sessionMs: 12_000 });
  await flush();
  expect(seen.map((state) => state.sessionMs)).toEqual([10_000, 11_000, 12_000]);

  // The other way round: the answer arrives first, the older update after it is dropped.
  follower.read();
  answers[2]?.({ ...ride, state: "running", sessionMs: 14_000 });
  await flush();
  native.updates[0]?.({ ...ride, state: "hold", sessionMs: 13_000 });
  expect(seen.at(-1)).toEqual({ ...ride, state: "running", sessionMs: 14_000 });
  follower.stop();
});

test("a read's answer that says the ride on screen ended wins over an older update", async () => {
  const answers: ((state: Partial<EngineState>) => void)[] = [];
  native.getState.mockImplementation(
    () => new Promise<Partial<EngineState>>((resolve) => answers.push(resolve)),
  );
  const seen: Partial<EngineState>[] = [];
  const follower = engineFollower((state) => seen.push(state));
  const ended = { rideId: "r1" } as EngineState["lastEnded"];
  answers[0]?.({ rideId: "r1", state: "running", sessionMs: 10_000 });
  await flush();

  // The read began first; an update of the ride arrives before its answer, which says the
  // ride has ended.
  follower.read();
  native.updates[0]?.({ rideId: "r1", state: "running", sessionMs: 11_000 });
  answers[1]?.({ rideId: null, state: "none", sessionMs: 0, lastEnded: ended });
  await flush();
  expect(seen.map((state) => state.state)).toEqual(["running", "running", "none"]);

  // The same when the answer already shows the next ride.
  native.updates[0]?.({ rideId: "r2", state: "running", sessionMs: 5_000, lastEnded: ended });
  follower.read();
  native.updates[0]?.({ rideId: "r2", state: "running", sessionMs: 6_000, lastEnded: ended });
  const ended2 = { rideId: "r2" } as EngineState["lastEnded"];
  answers[2]?.({ rideId: "r3", state: "running", sessionMs: 100, lastEnded: ended2 });
  await flush();
  expect(seen.at(-1)).toMatchObject({ rideId: "r3" });
  follower.stop();
});
