import { afterEach, expect, test, vi } from "vitest";

// The Android side, faked: each addListener call keeps its callback and a handle
// whose remove() is recorded, like Capacitor's plugin does across its bridge.
const native = vi.hoisted(() => ({
  events: [] as string[],
  callbacks: [] as (() => void)[],
  removed: [] as number[],
  minimizeApp: vi.fn(() => Promise.resolve()),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: (event: string, callback: () => void) => {
      native.events.push(event);
      const index = native.callbacks.push(callback) - 1;
      return Promise.resolve({
        remove: () => {
          native.removed.push(index);
          return Promise.resolve();
        },
      });
    },
    minimizeApp: native.minimizeApp,
  },
}));

const { addBackHandler, leaveApp, listenToSystemBack } = await import("./systemBack");

const cleanups: (() => void)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) cleanups.pop()?.();
  // Let the removals that the cleanups started reach the fake Android side.
  await new Promise((resolve) => setTimeout(resolve, 0));
  native.events.length = 0;
  native.callbacks.length = 0;
  native.removed.length = 0;
  native.minimizeApp.mockClear();
});

test("on Android the back event reaches the handlers", () => {
  const handler = vi.fn(() => true);
  cleanups.push(addBackHandler(handler), listenToSystemBack());

  expect(native.events).toEqual(["backButton"]);
  native.callbacks[0]?.();

  expect(handler).toHaveBeenCalledOnce();
});

test("a listener that was stopped no longer handles back, even before Android has removed it", async () => {
  const handler = vi.fn(() => true);
  cleanups.push(addBackHandler(handler));

  // What React does in development: start, stop, start again.
  const stopFirst = listenToSystemBack();
  stopFirst();
  cleanups.push(listenToSystemBack());

  // The same press arrives at the old and the new listener: only the new one handles it.
  expect(native.events).toEqual(["backButton", "backButton"]);
  native.callbacks[0]?.();
  expect(handler).not.toHaveBeenCalled();
  native.callbacks[1]?.();
  expect(handler).toHaveBeenCalledOnce();

  // And the old listener is removed on the Android side too.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(native.removed).toEqual([0]);
});

test("leaving the app sends it to the background", () => {
  leaveApp();

  expect(native.minimizeApp).toHaveBeenCalledOnce();
});
