import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { useOpenedRide } from "./useOpenedRide";

const fake = vi.hoisted(() => ({
  native: true,
  onResume: null as (() => void) | null,
  taps: [] as (string | null)[],
  asked: 0,
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => fake.native } }));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: (_: string, listener: () => void) => {
      fake.onResume = listener;
      return Promise.resolve({ remove: () => Promise.resolve((fake.onResume = null)) });
    },
  },
}));
vi.mock("../platform/engine", () => ({
  engine: {
    takeOpenedRide: () => {
      fake.asked++;
      return Promise.resolve({ rideId: fake.taps.shift() ?? null });
    },
  },
}));

beforeEach(() => {
  Object.assign(fake, { native: true, onResume: null, taps: [], asked: 0 });
});

test("opens the tapped ride at launch and at a return to the front, and nothing without a tap", async () => {
  fake.taps = ["20261217-120000", null, "20261217-130000"];
  const onOpen = vi.fn();
  const { unmount } = await act(async () => renderHook(() => useOpenedRide(onOpen)));
  expect(onOpen.mock.calls).toEqual([["20261217-120000"]]);
  await act(async () => fake.onResume?.());
  expect(onOpen).toHaveBeenCalledTimes(1);
  await act(async () => fake.onResume?.());
  expect(onOpen).toHaveBeenLastCalledWith("20261217-130000");
  await act(async () => unmount());
  expect(fake.onResume).toBeNull();
});

test("in Strict Mode, which runs the effect twice, the tapped ride still opens once", async () => {
  fake.taps = ["20261217-120000"];
  const onOpen = vi.fn();
  await act(async () => renderHook(() => useOpenedRide(onOpen), { wrapper: StrictMode }));
  expect(fake.asked).toBe(2);
  expect(onOpen.mock.calls).toEqual([["20261217-120000"]]);
});

test("a browser is never asked", async () => {
  fake.native = false;
  await act(async () => renderHook(() => useOpenedRide(vi.fn())));
  expect(fake.asked).toBe(0);
});
