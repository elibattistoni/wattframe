import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EngineState, RideEnded, StartRequest } from "./engine";
import { interruptedRide, recordedRide } from "../test/recordedRide";
import { DEVICES_KEY, EngineStandIn, STORE_KEY } from "./engineStandIn";
import { sendStandInEvent } from "./standInEvents";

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
  // The stand-in's disk: each test starts without recorded rides.
  localStorage.clear();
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

test("a discarded or deleted ride's id is never given out again", async () => {
  const first = (await standIn.startRide(plan)).state.rideId;
  await standIn.discard();
  const second = (await standIn.startRide(plan)).state.rideId;
  expect(first).toBe("20261209-073005");
  expect(second).toBe("20261209-073005-2");
  await standIn.end();
  expect((await standIn.deleteRide({ id: second ?? "" })).done).toBe(true);
  expect((await standIn.startRide(plan)).state.rideId).toBe("20261209-073005-3");
});

test("past 100 rides in one second there is no name left, and nothing starts", async () => {
  for (let n = 1; n <= 100; n++) {
    expect((await standIn.startRide(plan)).result).toBe("started");
    await standIn.discard();
  }
  await expect(standIn.startRide(plan)).rejects.toMatchObject({ code: "RECORDING_FAILED" });
  expect((await standIn.getState()).state).toBe("none");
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
    // The trainer is still connected: what it measures is there, as on the phone.
    powerW: expect.any(Number),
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

// ------------------------------------------------------------- recorded rides (slice 8)

test("a ride is recorded one row a second and listed once it ended", async () => {
  await standIn.startRide({
    mode: "free",
    ftp: 240,
    target: { watts: 150, label: "Z2" },
    info: "{}",
  });
  vi.advanceTimersByTime(3_000);
  await standIn.pause();
  vi.advanceTimersByTime(2_000);
  await standIn.resume();
  await standIn.changeTarget({ watts: 200, label: "Z3" });
  vi.advanceTimersByTime(2_000);
  // The ride being recorded is neither listed nor read.
  expect((await standIn.listRides()).rides).toEqual([]);
  expect((await standIn.readRide({ id: "20261209-073005" })).ride).toBeNull();
  await standIn.end();

  const { rides } = await standIn.listRides();
  expect(rides).toEqual([
    {
      id: "20261209-073005",
      mode: "free",
      startedWallMs: Date.UTC(2026, 11, 9, 7, 30, 5),
      source: "simulated",
      ftp: 240,
      end: expect.objectContaining({ reason: "user_end", workoutMs: 5_000, rows: 7 }) as unknown,
    },
  ]);
  const ride = (await standIn.readRide({ id: "20261209-073005" })).ride;
  expect(ride?.info).toBe("{}");
  expect(ride?.steps.map((step) => [step.label, step.startMs])).toEqual([
    ["Z2", 0],
    ["Z3", 3_000],
  ]);
  expect(ride?.rows.state).toEqual([
    "running",
    "running",
    "running",
    "paused",
    "paused",
    "running",
    "running",
  ]);
  expect(ride?.rows.workoutMs).toEqual([1_000, 2_000, 3_000, 3_000, 3_000, 4_000, 5_000]);
  for (const column of Object.values(ride?.rows ?? {})) expect(column).toHaveLength(7);

  // Kept on the stand-in's disk: a new page finds it.
  expect((await new EngineStandIn().listRides()).rides.map((item) => item.id)).toEqual([
    "20261209-073005",
  ]);
});

test("the ride being recorded is read so far: its steps and rows, no end", async () => {
  expect((await standIn.readRideSoFar()).ride).toBeNull();
  await standIn.startRide({ mode: "free", ftp: 240, target: { watts: 150, label: "Z2" } });
  vi.advanceTimersByTime(2_000);
  await standIn.changeTarget({ watts: 150, toWatts: 200, seconds: 3, label: "Z3" });
  vi.advanceTimersByTime(1_000);

  const ride = (await standIn.readRideSoFar()).ride;
  expect(ride?.id).toBe("20261209-073005");
  expect(ride?.end).toBeNull();
  expect(ride?.steps.map((step) => [step.label, step.startMs, step.startW, step.endW])).toEqual([
    ["Z2", 0, 150, 150],
    ["Z3", 2_000, 150, 200],
  ]);
  expect(ride?.rows.stepIndex).toEqual([0, 0, 1]);

  // A copy: what the stand-in records later does not change it.
  vi.advanceTimersByTime(1_000);
  expect(ride?.rows.stepIndex).toHaveLength(3);
  expect((await standIn.readRideSoFar()).ride?.rows.stepIndex).toHaveLength(4);

  await standIn.end();
  expect((await standIn.readRideSoFar()).ride).toBeNull();
});

test("a discarded ride is not kept, and rides are listed newest first", async () => {
  await standIn.startRide(plan);
  vi.advanceTimersByTime(16_000);
  vi.advanceTimersByTime(60_000);
  await standIn.startRide({ mode: "free", target: { watts: 150 } });
  vi.advanceTimersByTime(2_000);
  await standIn.discard();
  vi.advanceTimersByTime(60_000);
  await standIn.startRide({ mode: "free", target: { watts: 150 } });
  vi.advanceTimersByTime(2_000);
  await standIn.end();

  const { rides } = await standIn.listRides();
  expect(rides.map((ride) => [ride.mode, ride.end.reason])).toEqual([
    ["free", "user_end"],
    ["plan", "complete"],
  ]);
  // A ride without an FTP is recorded without one.
  expect(rides[0]?.ftp).toBeNull();
});

test("two rides that start in the same second get their own ids", async () => {
  await standIn.startRide({ mode: "free", target: { watts: 150 } });
  await standIn.end();
  await standIn.startRide({ mode: "free", target: { watts: 150 } });
  await standIn.end();
  expect((await standIn.listRides()).rides.map((ride) => ride.id).sort()).toEqual([
    "20261209-073005",
    "20261209-073005-2",
  ]);
});

test("a ride is read only by an id the engine makes", async () => {
  for (const id of ["../x", "", "20261209", "20261209-073005-1000"]) {
    await expect(standIn.readRide({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }
  await expect(standIn.readRide({} as { id: string })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  await expect(standIn.readRide({ id: 5 } as unknown as { id: string })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect((await standIn.readRide({ id: "20200101-000000" })).ride).toBeNull();
});

test("what is in the stand-in's storage and is not a list of rides reads as none", async () => {
  localStorage.setItem(STORE_KEY, "not json");
  expect((await new EngineStandIn().listRides()).rides).toEqual([]);
  localStorage.setItem(STORE_KEY, JSON.stringify([{ id: "../x", rows: {} }, 5]));
  expect((await new EngineStandIn().listRides()).rides).toEqual([]);
});

test("one damaged record hides only itself", async () => {
  const intact = recordedRide([{ seconds: 3, watts: 150 }], { name: "Intact" });
  const later = Date.UTC(2026, 11, 5, 8);
  const damaged = [
    { ...recordedRide([{ seconds: 3, watts: 150 }], { startedWallMs: later }), end: undefined },
    {
      ...recordedRide([{ seconds: 3, watts: 150 }], { startedWallMs: later + 1000 }),
      rows: { ...intact.rows, powerW: [150] },
    },
    { ...recordedRide([{ seconds: 3, watts: 150 }], { startedWallMs: later + 2000 }), mode: "x" },
    {
      ...recordedRide([{ seconds: 3, watts: 150 }], { startedWallMs: later + 3000 }),
      end: { reason: "user_end" },
    },
  ];
  localStorage.setItem(STORE_KEY, JSON.stringify([intact, ...damaged]));
  const fresh = new EngineStandIn();
  expect((await fresh.listRides()).rides.map((ride) => ride.id)).toEqual([intact.id]);
  expect((await fresh.readRide({ id: intact.id })).ride?.info).toBe(intact.info);
  expect((await fresh.readRide({ id: damaged[0]?.id ?? "" })).ride).toBeNull();
});

test("rides of one second are listed as the engine lists them: -10 after -9", async () => {
  const at = Date.UTC(2026, 11, 5, 8);
  const rides = [1, 2, 9, 10, 11].map((n) =>
    recordedRide([{ seconds: 2, watts: 150 }], {
      startedWallMs: at,
      id: n === 1 ? "20261205-080000" : `20261205-080000-${n}`,
    }),
  );
  localStorage.setItem(STORE_KEY, JSON.stringify(rides));
  expect((await new EngineStandIn().listRides()).rides.map((ride) => ride.id)).toEqual([
    "20261205-080000-11",
    "20261205-080000-10",
    "20261205-080000-9",
    "20261205-080000-2",
    "20261205-080000",
  ]);
});

test("a completed ride's info is replaced, and only that record changes", async () => {
  const first = recordedRide([{ seconds: 3, watts: 150 }], { name: "Free ride" });
  const second = recordedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 5, 8),
    name: "Other",
  });
  const damaged = { id: "20261206-080000", rows: {} };
  localStorage.setItem(STORE_KEY, JSON.stringify([first, damaged, second]));
  const info = JSON.stringify({ version: 1, name: "Hills" });

  expect(await standIn.setRideInfo({ id: first.id, info })).toEqual({ done: true });
  expect((await standIn.readRide({ id: first.id })).ride?.info).toBe(info);
  expect((await standIn.readRide({ id: second.id })).ride?.info).toBe(second.info);
  // The damaged record is kept as it was, as the engine leaves a damaged folder alone.
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")[1]).toEqual(damaged);
  expect(await standIn.setRideInfo({ id: "20200101-000000", info })).toEqual({ done: false });
});

test("a new ride never takes the id of a stored record that cannot be read", async () => {
  const damaged = { id: "20261209-073005", rows: {} };
  localStorage.setItem(STORE_KEY, JSON.stringify([damaged]));
  const { state } = await standIn.startRide({ mode: "free", target: { watts: 150 } });
  expect(state.rideId).toBe("20261209-073005-2");
  vi.advanceTimersByTime(3_000);
  await standIn.end();
  // Deleting the new ride leaves the damaged record alone.
  expect(await standIn.deleteRide({ id: "20261209-073005-2" })).toEqual({ done: true });
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")).toEqual([damaged]);
});

test("the ride being recorded is neither renamed nor deleted", async () => {
  const { state } = await standIn.startRide({ mode: "free", target: { watts: 150 } });
  const id = state.rideId ?? "";
  expect(await standIn.setRideInfo({ id, info: "{}" })).toEqual({ done: false });
  expect(await standIn.deleteRide({ id })).toEqual({ done: false });
  expect((await standIn.getState()).state).toBe("running");
  await standIn.end();
  expect((await standIn.readRide({ id })).ride?.info).toBeNull();
});

test("a completed ride is deleted, and one that is not there is gone already", async () => {
  const first = recordedRide([{ seconds: 3, watts: 150 }]);
  const second = recordedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 5, 8),
  });
  const damaged = { id: "20261206-080000", rows: {} };
  localStorage.setItem(STORE_KEY, JSON.stringify([first, damaged, second]));

  expect(await standIn.deleteRide({ id: first.id })).toEqual({ done: true });
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([second.id]);
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")).toEqual([damaged, second]);
  expect(await standIn.deleteRide({ id: first.id })).toEqual({ done: true });
});

test("only a ride the Completed list shows is deleted, as on the phone", async () => {
  const interrupted = interruptedRide([{ seconds: 3, watts: 150 }]);
  const damaged = { id: "20261206-080000", rows: {} };
  const ride = recordedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 7, 8),
  });
  const discarded = { ...ride, end: { ...ride.end, reason: "discarded" } };
  const stored = JSON.stringify([interrupted, damaged, discarded]);
  localStorage.setItem(STORE_KEY, stored);

  // An interrupted ride is saved or discarded, a damaged record and a discarded ride are left
  // alone: each is refused, and nothing is written.
  for (const id of [interrupted.id, damaged.id, discarded.id]) {
    expect(await standIn.deleteRide({ id })).toEqual({ done: false });
  }
  expect(localStorage.getItem(STORE_KEY)).toBe(stored);
  expect(await standIn.discardInterrupted({ id: interrupted.id })).toEqual({ done: true });
});

test("a completed ride that shares its id with a record Delete refuses is kept too", async () => {
  // Two tabs that start in the same second can store two records under one id.
  const ride = recordedRide([{ seconds: 3, watts: 150 }]);
  const interrupted = { ...ride, end: null };
  for (const order of [
    [ride, interrupted],
    [interrupted, ride],
  ]) {
    const stored = JSON.stringify(order);
    localStorage.setItem(STORE_KEY, stored);
    expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: false });
    expect(localStorage.getItem(STORE_KEY)).toBe(stored);
  }
  // Two completed records under one id are both removed.
  localStorage.setItem(STORE_KEY, JSON.stringify([ride, ride]));
  expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: true });
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null")).toEqual([]);
});

test("rename and delete take only the requests the phone takes", async () => {
  const ride = recordedRide([{ seconds: 3, watts: 150 }]);
  localStorage.setItem(STORE_KEY, JSON.stringify([ride]));
  const bad = [
    { id: "../x", info: "{}" },
    { id: ride.id },
    { id: ride.id, info: null },
    { id: ride.id, info: 5 },
    { id: ride.id, info: "x".repeat(64 * 1024 + 1) },
  ];
  for (const request of bad) {
    await expect(
      standIn.setRideInfo(request as unknown as { id: string; info: string }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }
  await expect(standIn.deleteRide({ id: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect((await standIn.readRide({ id: ride.id })).ride?.info).toBe(ride.info);
});

test("info that cannot be kept is refused, and the old info stays", async () => {
  const ride = recordedRide([{ seconds: 3, watts: 150 }], { name: "Old" });
  localStorage.setItem(STORE_KEY, JSON.stringify([ride]));
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    await expect(standIn.setRideInfo({ id: ride.id, info: "{}" })).rejects.toMatchObject({
      code: "ENGINE_ERROR",
    });
    expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: false });
  } finally {
    setItem.mockRestore();
  }
  expect((await standIn.readRide({ id: ride.id })).ride?.info).toBe(ride.info);
});

test("storage that cannot be read never reports a ride gone", async () => {
  const ride = recordedRide([{ seconds: 3, watts: 150 }]);
  const interrupted = recordedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 5, 8),
  });
  const stored = JSON.stringify([ride, { ...interrupted, end: null }]);
  localStorage.setItem(STORE_KEY, stored);
  const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  try {
    expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: false });
    expect(await standIn.discardInterrupted({ id: interrupted.id })).toEqual({ done: false });
  } finally {
    getItem.mockRestore();
  }
  // Refused, so nothing was written: the same bytes are still there, and deleting works on them.
  expect(localStorage.getItem(STORE_KEY)).toBe(stored);
  expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: true });
  expect(await standIn.discardInterrupted({ id: interrupted.id })).toEqual({ done: true });
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null")).toEqual([]);

  // Storage that holds something other than a list cannot be read either.
  localStorage.setItem(STORE_KEY, "{}");
  expect(await standIn.deleteRide({ id: ride.id })).toEqual({ done: false });
  expect(localStorage.getItem(STORE_KEY)).toBe("{}");
});

test("a ride kept only in memory survives a delete refused for storage", async () => {
  const { state } = await standIn.startRide({ mode: "free", target: { watts: 150 } });
  const id = state.rideId ?? "";
  vi.advanceTimersByTime(3_000);
  // Storage cannot be written at the end: the ride is kept in memory only.
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    await standIn.end();
  } finally {
    setItem.mockRestore();
  }
  expect(localStorage.getItem(STORE_KEY)).toBeNull();
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([id]);

  const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  try {
    expect(await standIn.deleteRide({ id })).toEqual({ done: false });
  } finally {
    getItem.mockRestore();
  }
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([id]);

  // Another tab stored a ride under the same id, and the delete cannot be written: both stay.
  const other = recordedRide([{ seconds: 3, watts: 150 }], { id });
  const stored = JSON.stringify([other]);
  localStorage.setItem(STORE_KEY, stored);
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    expect(await standIn.deleteRide({ id })).toEqual({ done: false });
  } finally {
    full.mockRestore();
  }
  expect(localStorage.getItem(STORE_KEY)).toBe(stored);
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([id, id]);

  expect(await standIn.deleteRide({ id })).toEqual({ done: true });
  expect((await standIn.listRides()).rides).toEqual([]);
});

test("a planned warm-up ramps from its start watts to its end watts", async () => {
  const ramp: StartRequest = {
    mode: "plan",
    ftp: 205,
    steps: [
      { start: 0, duration: 600, watts: 92, toWatts: 154, block: 0 },
      { start: 600, duration: 60, watts: 170, block: 1 },
    ],
  };
  expect((await standIn.startRide(ramp)).result).toBe("started");
  expect((await standIn.getState()).targetW).toBe(92);
  vi.advanceTimersByTime(300_000);
  expect((await standIn.getState()).targetW).toBe(123);
  vi.advanceTimersByTime(300_500);
  expect(await standIn.getState()).toMatchObject({ stepIndex: 1, targetW: 170 });
});

test("a plan step whose end is not whole watts in range is refused", async () => {
  for (const toWatts of [100.5, -1, 2_001, "154"]) {
    const request = {
      mode: "plan",
      steps: [{ start: 0, duration: 600, watts: 92, toWatts, block: 0 }],
    } as unknown as StartRequest;
    await expect(standIn.startRide(request)).rejects.toThrow();
  }
});

test("interrupted rides are listed newest first, saved from what was recorded, or discarded", async () => {
  const older = interruptedRide([{ seconds: 4, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 3, 8),
    name: "Older",
  });
  const completed = recordedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 4, 8),
  });
  const newer = interruptedRide(
    [
      { seconds: 5, watts: 150 },
      { seconds: 2, watts: 0, state: "paused" },
    ],
    { startedWallMs: Date.UTC(2026, 11, 5, 8), mode: "plan" },
  );
  const damaged = { id: "20261206-080000", end: null, rows: {} };
  localStorage.setItem(STORE_KEY, JSON.stringify([older, completed, newer, damaged]));

  const { rides } = await standIn.listInterrupted();
  expect(rides).toEqual([
    {
      id: newer.id,
      mode: "plan",
      startedWallMs: newer.startedWallMs,
      source: "simulated",
      ftp: 250,
      end: null,
    },
    expect.objectContaining({ id: older.id, end: null }),
  ]);
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([completed.id]);

  expect(await standIn.finishInterrupted({ id: newer.id })).toEqual({ done: true });
  const saved = (await standIn.readRide({ id: newer.id })).ride;
  expect(saved?.end).toEqual({
    reason: "interrupted",
    endedWallMs: newer.startedWallMs + 7000,
    // The first row comes one second after the start: 7 rows are 7 seconds.
    sessionMs: 7000,
    workoutMs: 5000,
    rows: 7,
    missedSeconds: 0,
    writeErrors: 0,
  });
  expect(saved?.rows).toEqual(newer.rows);
  expect((await standIn.listRides()).rides.map((ride) => ride.id)).toEqual([
    newer.id,
    completed.id,
  ]);
  expect((await standIn.listInterrupted()).rides.map((ride) => ride.id)).toEqual([older.id]);
  // Saved already: Save again is not a failure, and changes nothing.
  expect(await standIn.finishInterrupted({ id: newer.id })).toEqual({ done: true });
  // A saved ride is not discarded this way.
  expect(await standIn.discardInterrupted({ id: newer.id })).toEqual({ done: false });

  expect(await standIn.discardInterrupted({ id: older.id })).toEqual({ done: true });
  expect((await standIn.listInterrupted()).rides).toEqual([]);
  expect(await standIn.discardInterrupted({ id: older.id })).toEqual({ done: true });
  expect(await standIn.finishInterrupted({ id: older.id })).toEqual({ done: false });
  // A record that cannot be read is left alone.
  expect(await standIn.discardInterrupted({ id: damaged.id })).toEqual({ done: false });
  expect(JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]")).toContainEqual(damaged);
});

test("an interrupted ride's session is never shorter than its workout", async () => {
  const onTime = interruptedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 3, 8),
  });
  const late = interruptedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 4, 8),
  });
  // The last tick came 250 ms late.
  late.rows.workoutMs[2] = 3250;
  localStorage.setItem(STORE_KEY, JSON.stringify([onTime, late]));

  expect(await standIn.finishInterrupted({ id: onTime.id })).toEqual({ done: true });
  expect(await standIn.finishInterrupted({ id: late.id })).toEqual({ done: true });
  const ends = await Promise.all(
    [onTime, late].map(async ({ id }) => (await standIn.readRide({ id })).ride?.end),
  );
  expect(ends.map((end) => [end?.sessionMs, end?.workoutMs])).toEqual([
    [3000, 3000],
    [3250, 3250],
  ]);
});

test("an interrupted record with a time that is not a number is never offered, saved or discarded", async () => {
  const badRow = interruptedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 3, 8),
  });
  (badRow.rows.workoutMs as unknown[])[2] = "damaged";
  const badEvent = {
    ...interruptedRide([{ seconds: 3, watts: 150 }], { startedWallMs: Date.UTC(2026, 11, 4, 8) }),
    events: [{ wallMs: 1, sessionMs: "x", workoutMs: 0, type: "session_start", detail: "" }],
  };
  const notAnEvent = {
    ...interruptedRide([{ seconds: 3, watts: 150 }], { startedWallMs: Date.UTC(2026, 11, 5, 8) }),
    events: [null],
  };
  const nullRow = interruptedRide([{ seconds: 3, watts: 150 }], {
    startedWallMs: Date.UTC(2026, 11, 6, 8),
  });
  (nullRow.rows.workoutMs as unknown[])[2] = null;
  const timelessEvent = {
    ...interruptedRide([{ seconds: 3, watts: 150 }], { startedWallMs: Date.UTC(2026, 11, 7, 8) }),
    events: [{ type: "session_start", detail: "" }],
  };
  const records = [badRow, badEvent, notAnEvent, nullRow, timelessEvent];
  localStorage.setItem(STORE_KEY, JSON.stringify(records));
  const before = localStorage.getItem(STORE_KEY);

  expect((await standIn.listInterrupted()).rides).toEqual([]);
  for (const { id } of records) {
    expect(await standIn.finishInterrupted({ id })).toEqual({ done: false });
    expect(await standIn.discardInterrupted({ id })).toEqual({ done: false });
  }
  expect(localStorage.getItem(STORE_KEY)).toBe(before);
});

test("the ride being recorded is never offered, saved or discarded as interrupted", async () => {
  const { state } = await standIn.startRide({ mode: "free", target: { watts: 150 } });
  const id = state.rideId ?? "";
  await vi.advanceTimersByTimeAsync(3000);
  expect((await standIn.listInterrupted()).rides).toEqual([]);
  expect(await standIn.finishInterrupted({ id })).toEqual({ done: false });
  expect(await standIn.discardInterrupted({ id })).toEqual({ done: false });
  expect((await standIn.getState()).state).toBe("running");
});

test("interrupted rides take only the requests the phone takes", async () => {
  for (const call of ["finishInterrupted", "discardInterrupted"] as const) {
    for (const id of ["../x", "", "20261208-20451"]) {
      await expect(standIn[call]({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(standIn[call](null as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }
});

// ------------------------------------------------------- block change alerts

test("block alerts are taken as true or false, at a start and with setBlockAlerts", async () => {
  await expect(
    standIn.startRide({ ...plan, blockAlerts: "no" } as unknown as StartRequest),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect((await standIn.startRide({ ...plan, blockAlerts: false })).result).toBe("started");
  // The start set them off; with no ride or with one, the answer says whether they changed.
  expect((await standIn.setBlockAlerts({ on: false })).done).toBe(false);
  const answer = await standIn.setBlockAlerts({ on: true });
  expect(answer.done).toBe(true);
  expect(answer.state.state).toBe("running");
  await standIn.discard();
  expect((await standIn.setBlockAlerts({ on: false })).done).toBe(true);
  for (const bad of [{}, { on: null }, { on: 1 }, { on: "true" }]) {
    await expect(standIn.setBlockAlerts(bad as unknown as { on: boolean })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  }
});

const KICKR = { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 5A1B" };

test("without a real trainer remembered, rides use the simulated one, as recorded", async () => {
  const { state } = await standIn.getState().then((s) => ({ state: s }));
  expect(state.devices).toEqual({
    available: true,
    simulated: true,
    trainer: null,
    heartRate: null,
    cadence: null,
  });
  expect((await standIn.startRide(plan)).result).toBe("started");
  await vi.advanceTimersByTimeAsync(3000);
  await standIn.end();
  expect((await standIn.listRides()).rides[0]?.source).toBe("simulated");
});

test("a remembered trainer is the only one: no ride until the rider connects it", async () => {
  localStorage.setItem(DEVICES_KEY, JSON.stringify({ trainer: KICKR }));
  standIn = new EngineStandIn();
  const state = await standIn.getState();
  expect(state.devices.simulated).toBe(false);
  expect(state.devices.trainer).toMatchObject({ ...KICKR, state: "idle", phase: "idle" });
  expect(state.trainer).toBe("idle");
  // Nothing connects by itself.
  await vi.advanceTimersByTimeAsync(60_000);
  expect((await standIn.getState()).trainer).toBe("idle");
  expect((await standIn.startRide(plan)).result).toBe("trainer_not_ready");
});

test("Connect remembers a trainer, which then waits for control at the start; its ride is ftms", async () => {
  const connected = await standIn.connectDevice({ kind: "trainer", ...KICKR });
  expect(connected.done).toBe(true);
  expect(connected.state.devices.trainer).toMatchObject({
    state: "reconnecting",
    phase: "connecting",
  });
  expect(JSON.parse(localStorage.getItem(DEVICES_KEY) ?? "{}").trainer).toEqual(KICKR);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await standIn.getState()).trainer).toBe("ready");

  const settled: unknown[] = [];
  await standIn.addListener("startSettled", (event: unknown) => settled.push(event));
  const start = await standIn.startRide(plan);
  expect(start.result).toBe("starting");
  expect(start.state).toMatchObject({ starting: true, state: "none", rideId: expect.any(String) });
  // The trainer cannot change while the start waits.
  expect((await standIn.forgetDevice({ kind: "trainer" })).done).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(settled).toMatchObject([
    { result: "started", state: { state: "running", rideId: start.state.rideId } },
  ]);
  await vi.advanceTimersByTimeAsync(3000);
  await standIn.end();
  expect((await standIn.listRides()).rides[0]?.source).toBe("ftms");
});

test("Discard gives up a start that waits for control", async () => {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  await standIn.startRide(plan);
  expect((await standIn.discard()).done).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  const state = await standIn.getState();
  expect(state).toMatchObject({ state: "none", starting: false, rideId: null });
});

test("Disconnect keeps the trainer; Forget brings the simulated one back", async () => {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  expect((await standIn.disconnectDevice({ kind: "trainer" })).state.devices.trainer?.state).toBe(
    "idle",
  );
  const forgotten = await standIn.forgetDevice({ kind: "trainer" });
  expect(forgotten.done).toBe(true);
  expect(forgotten.state.devices).toMatchObject({ simulated: true, trainer: null });
  expect(forgotten.state.trainer).toBe("ready");
  expect((await standIn.forgetDevice({ kind: "trainer" })).done).toBe(true);
});

const SENSOR = { id: "D0:11:22:33:77:D1", name: null };

test("a cadence sensor is remembered and connected; it rides only with the real trainer", async () => {
  const connected = await standIn.connectDevice({ kind: "cadence", ...SENSOR });
  expect(connected.done).toBe(true);
  expect(connected.state.devices.cadence).toMatchObject({ ...SENSOR, state: "reconnecting" });
  expect(JSON.parse(localStorage.getItem(DEVICES_KEY) ?? "{}").cadence).toEqual(SENSOR);
  await vi.advanceTimersByTimeAsync(1000);
  let state = await standIn.getState();
  expect(state.devices.cadence?.state).toBe("ready");
  // The simulated trainer rides: the sensor is connected but not in use.
  expect(state).toMatchObject({ cadenceSensor: "idle", cadenceSource: "trainer" });

  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  state = await standIn.getState();
  // The KICKR CORE sends its own cadence: the sensor is in use, its cadence is not.
  expect(state).toMatchObject({ cadenceSensor: "ready", cadenceSource: "trainer" });

  expect((await standIn.disconnectDevice({ kind: "cadence" })).state.devices.cadence?.state).toBe(
    "idle",
  );
  const forgotten = await standIn.forgetDevice({ kind: "cadence" });
  expect(forgotten.state.devices.cadence).toBeNull();
  expect(forgotten.state.devices.trainer).not.toBeNull();
});

test("Connect to the sensor already connected or connecting keeps that connection", async () => {
  await standIn.connectDevice({ kind: "cadence", ...SENSOR });
  await vi.advanceTimersByTimeAsync(500);
  // Connecting: a second Connect does not start the second over.
  await standIn.connectDevice({ kind: "cadence", ...SENSOR });
  await vi.advanceTimersByTimeAsync(500);
  expect((await standIn.getState()).devices.cadence?.state).toBe("ready");
  const again = await standIn.connectDevice({ kind: "cadence", ...SENSOR });
  expect(again.done).toBe(true);
  expect(again.state.devices.cadence?.state).toBe("ready");
});

test("the cadence source stays chosen while the real trainer is gone during a ride", async () => {
  expect((await standIn.getState()).cadenceSource).toBe("trainer");
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  await standIn.startRide(plan);
  await vi.advanceTimersByTimeAsync(2000);
  await standIn.disconnectDevice({ kind: "trainer" });
  const state = await standIn.getState();
  expect(state.state).toBe("hold");
  expect(state.cadenceSource).toBe("trainer");
});

test("a build without real devices refuses Connect, and reads nothing remembered", async () => {
  localStorage.setItem(DEVICES_KEY, JSON.stringify({ available: false, trainer: KICKR }));
  standIn = new EngineStandIn();
  const state = await standIn.getState();
  expect(state.devices).toEqual({
    available: false,
    simulated: true,
    trainer: null,
    heartRate: null,
    cadence: null,
  });
  expect((await standIn.connectDevice({ kind: "trainer", ...KICKR })).done).toBe(false);
  expect(state).toMatchObject({ cadenceSensor: null });
});

test("device requests are checked as the engine checks them", async () => {
  for (const bad of [
    { kind: "speed" },
    { kind: "trainer", id: "c4:7c:8d:6a:4f:2a" },
    { kind: "trainer", name: "KICKR" },
    { kind: "trainer", id: KICKR.id, name: "x".repeat(65) },
    { kind: "trainer", id: KICKR.id, name: "KICKR\nCORE" },
  ]) {
    await expect(standIn.connectDevice(bad as never)).rejects.toThrow();
  }
  await expect(standIn.forgetDevice({} as never)).rejects.toThrow();
});

/** Resume with the real trainer: it runs once the trainer has granted control. */
async function resumed() {
  const asked = await standIn.resume();
  expect(asked.state.resuming).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  return (await standIn.getState()).state;
}

test("with the real trainer gone, Resume is refused until it is back", async () => {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  await standIn.startRide(plan);
  await vi.advanceTimersByTimeAsync(2000);
  await standIn.disconnectDevice({ kind: "trainer" });
  expect((await standIn.getState()).state).toBe("hold");
  const refused = await standIn.resume();
  expect(refused.done).toBe(false);
  expect(refused.state.state).toBe("hold");
  await standIn.connectDevice({ kind: "trainer" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await resumed()).toBe("running");
});

test("Disconnect while a start waits for control refuses that start, by its ride id", async () => {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  const settled: { result: string; rideId: string | null }[] = [];
  await standIn.addListener("startSettled", (event: { result: string; rideId: string | null }) =>
    settled.push(event),
  );
  const start = await standIn.startRide(plan);
  await standIn.disconnectDevice({ kind: "trainer" });
  expect(settled).toEqual([
    expect.objectContaining({ result: "trainer_not_ready", rideId: start.state.rideId }),
  ]);
  expect((await standIn.getState()).starting).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(settled).toHaveLength(1);
});

test("a ride started by the listener of a refused start is not held by the Disconnect that refused it", async () => {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await vi.advanceTimersByTimeAsync(1000);
  let replaced = false;
  await standIn.addListener("startSettled", () => {
    if (replaced) return;
    replaced = true;
    // Synchronously, as a listener may: back to the simulated trainer, and a new ride.
    void standIn.forgetDevice({ kind: "trainer" });
    void standIn.startRide(plan);
  });
  await standIn.startRide(plan);
  await standIn.disconnectDevice({ kind: "trainer" });
  expect(replaced).toBe(true);
  expect((await standIn.getState()).state).toBe("running");
});

// Losses, played from outside (`standInEvents.ts`).

/** A ride with the KICKR and the strap connected, two seconds in. */
async function rideWithDevices() {
  await standIn.connectDevice({ kind: "trainer", ...KICKR });
  await standIn.connectDevice({ kind: "heart_rate", id: "E1:22:33:44:91:C0", name: "HRM-Pro" });
  await vi.advanceTimersByTimeAsync(1000);
  await standIn.startRide(plan);
  await vi.advanceTimersByTimeAsync(3000);
}

test("a lost trainer holds the ride: power and cadence go, the pulse and the recording go on", async () => {
  await rideWithDevices();
  sendStandInEvent({ lose: "trainer" });
  const lost = await standIn.getState();
  expect(lost).toMatchObject({
    state: "hold",
    holdReason: "trainer_disconnected",
    trainer: "reconnecting",
    powerW: null,
    cadenceRpm: null,
    heartRateBpm: expect.any(Number),
  });
  expect(lost.devices.trainer?.problem).toBe("lost");
  await vi.advanceTimersByTimeAsync(5000);
  const later = await standIn.getState();
  expect(later.workoutMs).toBe(lost.workoutMs);
  expect(later.rows).toBe(lost.rows + 5);

  sendStandInEvent({ back: "trainer" });
  const back = await standIn.getState();
  expect(back).toMatchObject({ state: "hold", trainer: "ready", powerW: expect.any(Number) });
  expect(await resumed()).toBe("running");
});

test("a lost strap only empties the pulse, and its end of ride stops the retries", async () => {
  await rideWithDevices();
  sendStandInEvent({ lose: "heart_rate" });
  const lost = await standIn.getState();
  expect(lost).toMatchObject({ state: "running", heartRateBpm: null });
  expect(lost.devices.heartRate).toMatchObject({ state: "reconnecting", problem: "lost" });
  await standIn.end();
  expect((await standIn.getState()).devices.heartRate?.state).toBe("idle");
});

test("Bluetooth off takes every device; a lost trainer leaves a paused ride paused", async () => {
  await rideWithDevices();
  await standIn.pause();
  sendStandInEvent({ bluetooth: "off" });
  const off = await standIn.getState();
  expect(off).toMatchObject({ state: "paused", trainer: "reconnecting", heartRateBpm: null });
  expect((await standIn.resume()).done).toBe(false);
  sendStandInEvent({ bluetooth: "on" });
  expect(await resumed()).toBe("running");
});

test("a trainer that refuses control holds the ride until a Resume it grants", async () => {
  await rideWithDevices();
  sendStandInEvent({ control: "refuse" });
  expect(await standIn.getState()).toMatchObject({
    state: "hold",
    holdReason: "control_unavailable",
    trainer: "ready",
    appliedW: null,
    powerW: expect.any(Number),
  });
  const asked = await standIn.resume();
  expect(asked.done).toBe(true);
  expect(asked.state).toMatchObject({ state: "hold", resuming: true });
  expect((await standIn.resume()).done).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await standIn.getState()).toMatchObject({ state: "hold", resuming: false });

  sendStandInEvent({ control: "grant" });
  await vi.advanceTimersByTimeAsync(5000);
  // Control that is free again continues nothing: only Resume does.
  expect((await standIn.getState()).state).toBe("hold");
  await standIn.resume();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await standIn.getState()).toMatchObject({ state: "running", resuming: false });
});

test("an ordinary Pause costs the real trainer's control: Resume asks for it", async () => {
  await rideWithDevices();
  await standIn.pause();
  expect(await resumed()).toBe("running");
});

test("a Resume is answered a second after it, also when an earlier one was cut off", async () => {
  await rideWithDevices();
  await standIn.pause();
  await standIn.resume();
  await vi.advanceTimersByTimeAsync(500);
  sendStandInEvent({ lose: "trainer" });
  sendStandInEvent({ back: "trainer" });
  await standIn.resume();
  await vi.advanceTimersByTimeAsync(500);
  expect(await standIn.getState()).toMatchObject({ state: "paused", resuming: true });
  await vi.advanceTimersByTimeAsync(500);
  expect((await standIn.getState()).state).toBe("running");
});

test("a refusal goes with its connection: the trainer comes back as a lost one", async () => {
  await rideWithDevices();
  sendStandInEvent({ control: "refuse" });
  expect(await resumed()).toBe("hold");
  expect((await standIn.getState()).refusedAgain).toBe(true);
  sendStandInEvent({ lose: "trainer" });
  sendStandInEvent({ back: "trainer" });
  expect(await standIn.getState()).toMatchObject({
    state: "hold",
    holdReason: "trainer_disconnected",
    refusedAgain: false,
  });
});

test("a ride that ends with a strap away tells its end before the update without a ride", async () => {
  await rideWithDevices();
  sendStandInEvent({ lose: "heart_rate" });
  const told: string[] = [];
  await standIn.addListener("update", (state: { state: string }) => told.push(state.state));
  await standIn.addListener("rideEnded", () => told.push("ended"));
  await standIn.end();
  expect(told).toEqual(["ended", "none"]);
});

test("a trainer without cadence leaves it to a sensor, or to nobody", async () => {
  localStorage.setItem(
    DEVICES_KEY,
    JSON.stringify({ trainer: KICKR, trainerWithoutCadence: true }),
  );
  standIn = new EngineStandIn();
  expect((await standIn.getState()).cadenceSource).toBeNull();
  await rideWithDevices();
  expect(await standIn.getState()).toMatchObject({
    cadenceSource: "sensor",
    cadenceRpm: null,
    powerW: expect.any(Number),
  });
  await standIn.connectDevice({ kind: "cadence", ...SENSOR });
  await vi.advanceTimersByTimeAsync(1000);
  expect((await standIn.getState()).cadenceRpm).toBe(88);
});

test("a refusal of control stays with its trainer, also when the ride ended before it went", async () => {
  await rideWithDevices();
  sendStandInEvent({ control: "refuse" });
  await standIn.end();
  await standIn.connectDevice({ kind: "trainer", id: "D0:00:00:00:00:01", name: "B" });
  await vi.advanceTimersByTimeAsync(1000);
  await standIn.startRide(plan);
  await vi.advanceTimersByTimeAsync(3000);
  await standIn.pause();
  expect(await resumed()).toBe("running");
});
