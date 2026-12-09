import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EngineState, RideEnded, StartRequest } from "./engine";
import { EngineStandIn } from "./engineStandIn";

const plan: StartRequest = {
  mode: "plan",
  ftp: 250,
  steps: [
    { start: 0, duration: 10, watts: 150, block: 0 },
    { start: 10, duration: 5, watts: 200, block: 1 },
  ],
};

let standIn: EngineStandIn;
let updates: EngineState[];
let ended: RideEnded[];

beforeEach(async () => {
  vi.useFakeTimers({
    now: Date.UTC(2026, 11, 9, 7, 30, 5),
    toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date", "performance"],
  });
  standIn = new EngineStandIn();
  updates = [];
  ended = [];
  await standIn.addListener("update", (state: EngineState) => updates.push(state));
  await standIn.addListener("rideEnded", (end: RideEnded) => ended.push(end));
});

afterEach(async () => {
  await standIn.discard();
  vi.useRealTimers();
});

test("a planned ride runs one second at a time and ends by itself after its last step", async () => {
  const answer = await standIn.startRide(plan);
  expect(answer.result).toBe("started");
  expect(answer.state).toMatchObject({
    rideId: "20261209-073005",
    state: "running",
    mode: "plan",
    totalMs: 15_000,
    stepCount: 2,
    stepLabel: "0",
    targetW: 150,
    stepRemainingMs: 10_000,
  });

  vi.advanceTimersByTime(11_000);
  const state = await standIn.getState();
  expect(state).toMatchObject({
    stepIndex: 1,
    stepLabel: "1",
    targetW: 200,
    workoutMs: 11_000,
    rows: 11,
  });
  expect(updates.length).toBeGreaterThanOrEqual(11);

  vi.advanceTimersByTime(5_000);
  expect(ended).toHaveLength(1);
  expect(ended[0]).toMatchObject({
    rideId: "20261209-073005",
    reason: "complete",
    workoutMs: 15_000,
  });
  expect((await standIn.getState()).state).toBe("none");
});

test("pause and a hold stop the workout clock; only Resume continues", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(3_000);

  expect((await standIn.pause()).done).toBe(true);
  expect((await standIn.pause()).done).toBe(false);
  vi.advanceTimersByTime(4_000);
  expect((await standIn.getState()).workoutMs).toBe(3_000);
  expect((await standIn.getState()).appliedW).toBeNull();
  expect((await standIn.resume()).done).toBe(true);

  vi.advanceTimersByTime(1_000);
  expect(standIn.hold()).toBe(true);
  const held = await standIn.getState();
  expect(held).toMatchObject({
    state: "hold",
    holdReason: "interrupted",
    workoutMs: 4_000,
    powerW: null,
  });
  vi.advanceTimersByTime(5_000);
  expect((await standIn.getState()).workoutMs).toBe(4_000);
  await standIn.resume();
  expect((await standIn.getState()).state).toBe("running");
});

test("the page going out of sight puts a running ride on hold", async () => {
  await standIn.startRide(plan);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  vi.restoreAllMocks();
  expect((await standIn.getState()).state).toBe("hold");
});

test("a free ride follows the rider's targets, and a ramp holds its last power", async () => {
  const answer = await standIn.startRide({ mode: "free", target: { watts: 120, label: "z2" } });
  expect(answer.state).toMatchObject({
    mode: "free",
    totalMs: null,
    stepRemainingMs: null,
    targetW: 120,
  });

  vi.advanceTimersByTime(2_000);
  expect((await standIn.changeTarget({ watts: 120, toWatts: 220, seconds: 10 })).done).toBe(true);
  vi.advanceTimersByTime(5_000);
  const midway = await standIn.getState();
  expect(midway.targetW).toBe(170);
  expect(midway.stepRemainingMs).toBe(5_000);

  vi.advanceTimersByTime(10_000);
  const after = await standIn.getState();
  expect(after).toMatchObject({ targetW: 220, stepRemainingMs: null, stepIndex: 1 });

  expect((await standIn.end()).done).toBe(true);
  expect(ended[0]?.reason).toBe("user_end");
});

test("a second ride is refused while one runs, and a target change in a plan does nothing", async () => {
  await standIn.startRide(plan);
  expect((await standIn.startRide(plan)).result).toBe("already_riding");
  expect((await standIn.changeTarget({ watts: 300 })).done).toBe(false);
});

test("Discard ends the ride and says so once", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(2_000);
  expect((await standIn.discard()).done).toBe(true);
  expect((await standIn.discard()).done).toBe(false);
  expect(ended.map((end) => end.reason)).toEqual(["discarded"]);
});

test("the requests the phone refuses are refused here too", async () => {
  const bad: unknown[] = [
    { mode: "plan", steps: [] },
    { mode: "plan", steps: [{ start: 5, duration: 10, watts: 100, block: 0 }] },
    {
      mode: "plan",
      steps: [
        { start: 0, duration: 10, watts: 100, block: 0 },
        { start: 20, duration: 10, watts: 100, block: 1 },
      ],
    },
    { mode: "plan", steps: [{ start: 0, duration: 10, watts: 100.5, block: 0 }] },
    { mode: "plan", steps: [{ start: 0, duration: 10, watts: 2_001, block: 0 }] },
    { mode: "free", target: { watts: 100, seconds: 30 } },
    { mode: "free", target: { watts: 100, toWatts: 200 } },
    { mode: "race" },
    { mode: "free", target: { watts: 100 }, ftp: 0 },
  ];
  for (const request of bad) {
    await expect(standIn.startRide(request as StartRequest)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  }
  expect((await standIn.getState()).state).toBe("none");
  await standIn.startRide({ mode: "free", target: { watts: 100 } });
  await expect(standIn.changeTarget({ watts: -1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

// ------------------------------------------------------------ review round 1

test("a plan that ends by itself sends a last update that says there is no ride", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(15_000);
  expect(ended).toHaveLength(1);
  expect(updates.at(-1)?.state).toBe("none");
});

test("a command just after a plan's end finds it ended, and does not fail", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(14_000);
  // Past the end, before the next second's tick.
  const now = performance.now();
  const spy = vi.spyOn(performance, "now").mockReturnValue(now + 1_500);
  const answer = await standIn.pause();
  spy.mockRestore();
  expect(answer.done).toBe(false);
  expect(answer.state.state).toBe("none");
  expect(ended.map((end) => end.reason)).toEqual(["complete"]);
});

test("the computer's clock moving back does not move a ride's times back", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(3_000);
  vi.setSystemTime(Date.now() - 60_000);
  await standIn.pause();
  const state = await standIn.getState();
  expect(state.workoutMs).toBe(3_000);
  expect(state.sessionMs).toBe(3_000);
});

test("null counts as not given, as on the phone, and shapes are checked before use", async () => {
  const free = await standIn.startRide({
    mode: "free",
    target: { watts: 100, toWatts: null, seconds: null, label: null },
    ftp: null,
    info: null,
  } as unknown as StartRequest);
  expect(free.result).toBe("started");
  await standIn.discard();

  const bad: unknown[] = [
    { mode: "free" },
    { mode: "free", target: null },
    { mode: "plan", steps: [null] },
    { mode: "plan", steps: [{ start: 0, duration: 10, watts: 100, block: 2_147_483_648 }] },
    {
      mode: "plan",
      steps: Array.from({ length: 2001 }, (_, i) => ({
        start: i * 10,
        duration: 10,
        watts: 100,
        block: i,
      })),
    },
    {
      mode: "plan",
      steps: [
        { start: 0, duration: 86_400, watts: 100, block: 0 },
        { start: 86_400, duration: 30, watts: 100, block: 1 },
      ],
    },
    { mode: "free", target: { watts: 100 }, info: "x".repeat(64 * 1024 + 1) },
    null,
  ];
  for (const request of bad) {
    await expect(standIn.startRide(request as StartRequest)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  }
});

test("out of sight nothing starts or continues a ride", async () => {
  const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  expect((await standIn.startRide(plan)).result).toBe("not_in_front");
  hidden.mockReturnValue("visible");
  await standIn.startRide(plan);
  hidden.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect((await standIn.resume()).done).toBe(false);
  hidden.mockReturnValue("visible");
  expect((await standIn.resume()).done).toBe(true);
  hidden.mockRestore();
});

// ------------------------------------------------------------ review round 2

test("an end comes before the update that says there is no ride, and stays in the state", async () => {
  const events: string[] = [];
  await standIn.addListener("rideEnded", () => events.push("rideEnded"));
  await standIn.addListener("update", (state: EngineState) => events.push(`update:${state.state}`));
  const { state } = await standIn.startRide(plan);
  events.length = 0;
  await standIn.end();
  expect(events).toEqual(["rideEnded", "update:none"]);
  const after = await standIn.getState();
  expect(after.lastEnded).toMatchObject({ rideId: state.rideId, reason: "user_end" });
});

test("a start finds a ride that a listener of the last ride's end started", async () => {
  let restarted = false;
  await standIn.addListener("rideEnded", () => {
    if (restarted) return;
    restarted = true;
    void standIn.startRide(plan);
  });
  await standIn.startRide(plan);
  vi.advanceTimersByTime(14_000);
  // Past the plan's end, before the next second's tick.
  const now = performance.now();
  const spy = vi.spyOn(performance, "now").mockReturnValue(now + 1_500);
  const answer = await standIn.startRide(plan);
  spy.mockRestore();
  expect(restarted).toBe(true);
  expect(answer.result).toBe("already_riding");
  expect(vi.getTimerCount()).toBe(1);
});

test("a free target's label is short", async () => {
  await expect(
    standIn.startRide({ mode: "free", target: { watts: 100, label: "z".repeat(101) } }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await standIn.startRide({ mode: "free", target: { watts: 100, label: "z".repeat(100) } });
  await expect(standIn.changeTarget({ watts: 120, label: "è".repeat(51) })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});
