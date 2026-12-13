import { afterEach, expect, test, vi } from "vitest";
import type { DevicesState } from "./devices";

// The Android side, faked: the plugin's getState and change listeners, and the app's resume.
const native = vi.hoisted(() => ({
  state: { version: 1, status: "idle" } as Partial<DevicesState>,
  changes: [] as ((state: Partial<DevicesState>) => void)[],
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
    addListener: (_event: string, listener: (state: Partial<DevicesState>) => void) => {
      native.changes.push(listener);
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

const { followDevices } = await import("./devices");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  native.changes.length = 0;
  native.resumes.length = 0;
  native.removed = 0;
  native.state = { version: 1, status: "idle" };
  native.getState.mockClear();
});

test("the state is read at once, taken from every change, and read again on return to the front", async () => {
  const seen: Partial<DevicesState>[] = [];
  const stop = followDevices((state) => seen.push(state));
  await flush();
  expect(seen).toEqual([{ version: 1, status: "idle" }]);

  native.changes[0]?.({ version: 2, status: "searching" });
  expect(seen.at(-1)).toEqual({ version: 2, status: "searching" });

  // Back from Android's settings: changes sent while the web view was paused are lost.
  native.state = { version: 5, status: "needs_permission" };
  native.resumes[0]?.();
  await flush();
  expect(seen.at(-1)).toEqual({ version: 5, status: "needs_permission" });
  expect(native.getState).toHaveBeenCalledTimes(2);

  stop();
  await flush();
  expect(native.removed).toBe(2);
});

test("a state older than one already shown is dropped", async () => {
  const seen: Partial<DevicesState>[] = [];
  // The read's answer is made before the change but arrives after it.
  native.getState.mockImplementationOnce(
    () =>
      new Promise((resolve) => setTimeout(() => resolve({ version: 3, status: "searching" }), 5)),
  );
  const stop = followDevices((state) => seen.push(state));
  native.changes[0]?.({ version: 4, status: "finished" });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(seen).toEqual([{ version: 4, status: "finished" }]);
  stop();
});

test("nothing arrives after stop", async () => {
  const seen: Partial<DevicesState>[] = [];
  const stop = followDevices((state) => seen.push(state));
  stop();
  native.changes[0]?.({ version: 9, status: "searching" });
  await flush();
  expect(seen).toEqual([]);
});
