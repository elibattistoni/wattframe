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
