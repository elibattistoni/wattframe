import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EngineState } from "./engine";

// The Android side, faked: a start, the state, and the startSettled event.
const native = vi.hoisted(() => ({
  startRide: vi.fn<() => Promise<unknown>>(),
  getState: vi.fn<() => Promise<unknown>>(),
  settled: [] as ((event: unknown) => void)[],
  removed: 0,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    startRide: native.startRide,
    getState: native.getState,
    addListener: (event: string, listener: (event: unknown) => void) => {
      if (event === "startSettled") native.settled.push(listener);
      return Promise.resolve({
        remove: () => {
          native.removed++;
          native.settled = native.settled.filter((l) => l !== listener);
          return Promise.resolve();
        },
      });
    },
  }),
}));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn() } }));

const { startAndSettle, SETTLE_POLL_MS } = await import("./engine");

const RIDE = "20261214-120000";
const free = { mode: "free" as const, target: { watts: 150 } };
const waiting = { rideId: RIDE, state: "none" as const, starting: true };

beforeEach(() => {
  vi.useFakeTimers();
  native.startRide.mockReset();
  native.getState.mockReset();
  native.settled = [];
  native.removed = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

test("a start that does not wait answers as the engine did", async () => {
  native.startRide.mockResolvedValue({
    result: "started",
    state: { rideId: RIDE, state: "running" },
  });
  await expect(startAndSettle(free)).resolves.toMatchObject({ result: "started" });
  await vi.advanceTimersByTimeAsync(0);
  expect(native.removed).toBe(1);
  expect(native.getState).not.toHaveBeenCalled();
});

test("a start that waits for the trainer answers how it ended, from the event", async () => {
  native.startRide.mockResolvedValue({ result: "starting", state: waiting });
  native.getState.mockResolvedValue(waiting);
  const answer = startAndSettle(free);
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS * 2);
  native.settled[0]?.({ result: "control_unavailable", state: { rideId: null, state: "none" } });
  await expect(answer).resolves.toMatchObject({ result: "control_unavailable" });
  await vi.advanceTimersByTimeAsync(0);
  expect(native.removed).toBe(1);
});

test("an event lost while the web view slept: the state says the ride began", async () => {
  native.startRide.mockResolvedValue({ result: "starting", state: waiting });
  native.getState.mockResolvedValue(waiting);
  const answer = startAndSettle(free);
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
  native.getState.mockResolvedValue({ rideId: RIDE, state: "running", starting: false });
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
  await expect(answer).resolves.toMatchObject({ result: "started" });
});

test("an event lost, and the ride already over: it began all the same", async () => {
  native.startRide.mockResolvedValue({ result: "starting", state: waiting });
  native.getState.mockResolvedValue({
    rideId: null,
    state: "none",
    starting: false,
    lastEnded: { rideId: RIDE } as EngineState["lastEnded"],
  });
  const answer = startAndSettle(free);
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
  await expect(answer).resolves.toMatchObject({ result: "started" });
});

test("an event lost, and no ride: the start was refused", async () => {
  native.startRide.mockResolvedValue({ result: "starting", state: waiting });
  native.getState.mockResolvedValue({
    rideId: null,
    state: "none",
    starting: false,
    lastEnded: null,
  });
  const answer = startAndSettle(free);
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
  await expect(answer).resolves.toMatchObject({ result: "trainer_not_ready" });
});

test("an event that came before the start's answer is not about this start", async () => {
  let answerStart: (answer: unknown) => void = () => undefined;
  native.startRide.mockReturnValue(new Promise((resolve) => (answerStart = resolve)));
  native.getState.mockResolvedValue(waiting);
  const answer = startAndSettle(free);
  await vi.advanceTimersByTimeAsync(0);
  // An earlier start's event, late.
  native.settled[0]?.({ result: "trainer_not_ready", state: { rideId: null, state: "none" } });
  answerStart({ result: "starting", state: waiting });
  await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS * 3);
  native.settled[0]?.({ result: "started", state: { rideId: RIDE, state: "running" } });
  await expect(answer).resolves.toMatchObject({ result: "started" });
});
