import { expect, test } from "vitest";

/**
 * Opening the app or editing a workout must never ask for "Nearby devices": only the rider's
 * "Add device" (and "Connect your trainer" on first launch) may start a search, which is the
 * only thing that asks. This test fails when any other file calls `startSearch`, so a new
 * caller is added here on purpose, by the slice that builds that view.
 */
const ALLOWED_CALLERS: readonly string[] = [
  // The wrapper and its stand-in define it.
  "/src/platform/devices.ts",
  "/src/platform/devicesStandIn.ts",
  // The Add device sheet's search (R0.3 slice 8), opened by Profile's Add device and Add, and
  // by the first launch's "Connect your trainer".
  "/src/features/devices/useDeviceSearch.ts",
];

const sources = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

test("only the allowed views start a device search, so nothing else asks for Nearby devices", () => {
  expect(Object.keys(sources).length).toBeGreaterThan(20);
  const callers = Object.entries(sources)
    .filter(([, text]) => /\bstartSearch\s*\(/.test(text))
    .map(([path]) => path)
    .filter((path) => !ALLOWED_CALLERS.includes(path));
  expect(callers).toEqual([]);
});

test("nothing outside the wrapper asks Capacitor for the plugin's permissions directly", () => {
  const callers = Object.entries(sources)
    .filter(([, text]) => /WattFrameDevices/.test(text) && /\brequestPermissions\s*\(/.test(text))
    .map(([path]) => path);
  expect(callers).toEqual([]);
});
