import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DevicesState } from "./devices";
import {
  DevicesStandIn,
  readScript,
  SCRIPT_KEY,
  SEARCH_MS,
  STAND_IN_DEVICES,
  type DevicesScript,
} from "./devicesStandIn";

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

function standIn(script?: DevicesScript) {
  if (script) localStorage.setItem(SCRIPT_KEY, JSON.stringify(script));
  const plugin = new DevicesStandIn();
  const changes: DevicesState[] = [];
  void plugin.addListener("change", (state: DevicesState) => changes.push(state));
  return { plugin, changes };
}

test("nothing is asked or searched until the rider starts a search", async () => {
  const { plugin } = standIn();
  const state = await plugin.getState();
  expect(state).toMatchObject({
    permission: "not_asked",
    bluetooth: "on",
    status: "idle",
    devices: [],
  });
  await vi.advanceTimersByTimeAsync(SEARCH_MS * 2);
  expect((await plugin.getState()).status).toBe("idle");
});

test("a search lists each device once, in the order found, and finishes after 30 s keeping them", async () => {
  const { plugin } = standIn();
  const started = await plugin.startSearch();
  expect(started).toMatchObject({ permission: "granted", status: "searching", devices: [] });

  await vi.advanceTimersByTimeAsync(2000);
  const searching = await plugin.getState();
  expect(searching.devices.map((d) => d.id)).toEqual(STAND_IN_DEVICES.map((d) => d.id));
  expect(searching.devices[0]).toEqual({
    id: "C4:7C:8D:6A:4F:2A",
    name: "KICKR CORE 4F2A",
    kinds: ["trainer"],
  });

  await vi.advanceTimersByTimeAsync(SEARCH_MS);
  const done = await plugin.getState();
  expect(done.status).toBe("finished");
  expect(done.devices).toHaveLength(3);
});

test("a search started again while running starts over and finishes 30 s after the second start", async () => {
  const { plugin } = standIn();
  await plugin.startSearch();
  await vi.advanceTimersByTimeAsync(1000);
  expect((await plugin.getState()).devices).toHaveLength(2);

  expect((await plugin.startSearch()).devices).toEqual([]);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await plugin.getState()).devices).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(SEARCH_MS - 2001);
  expect((await plugin.getState()).status).toBe("searching");
  await vi.advanceTimersByTimeAsync(1);
  expect((await plugin.getState()).status).toBe("finished");
});

test("closing the search clears the list and nothing arrives after it", async () => {
  const { plugin } = standIn();
  await plugin.startSearch();
  await vi.advanceTimersByTimeAsync(500);
  const closed = await plugin.stopSearch();
  expect(closed).toMatchObject({ status: "idle", devices: [] });
  await vi.advanceTimersByTimeAsync(SEARCH_MS);
  expect(await plugin.getState()).toMatchObject({ status: "idle", devices: [] });
});

test("a refusal holds the search; Add does not ask again; settings start it", async () => {
  const { plugin } = standIn({ answer: "refuse" });
  expect((await plugin.startSearch()).status).toBe("needs_permission");
  expect(await plugin.startSearch()).toMatchObject({
    permission: "refused",
    status: "needs_permission",
  });

  const { done, state } = await plugin.openSettings();
  expect(done).toBe(true);
  expect(state).toMatchObject({ permission: "granted", status: "searching" });
});

test("Bluetooth off holds the search, and turning it on starts it", async () => {
  const { plugin } = standIn({ permission: "granted", bluetooth: "off" });
  expect((await plugin.startSearch()).status).toBe("bluetooth_off");
  const { done, state } = await plugin.turnOnBluetooth();
  expect(done).toBe(true);
  expect(state).toMatchObject({ bluetooth: "on", status: "searching" });
});

test("Bluetooth is never turned on without the permission", async () => {
  const { plugin } = standIn({ bluetooth: "off" });
  const { done, state } = await plugin.turnOnBluetooth();
  expect(done).toBe(false);
  expect(state.bluetooth).toBe("off");
});

test("a phone without Bluetooth Low Energy says so", async () => {
  const { plugin } = standIn({ permission: "granted", bluetooth: "unavailable" });
  expect((await plugin.startSearch()).status).toBe("unavailable");
});

test("a scripted failure ends the search with its reason, and the scripted devices are found", async () => {
  const failing = standIn({ permission: "granted", failure: "too_frequent" }).plugin;
  expect(await failing.startSearch()).toMatchObject({ status: "failed", failure: "too_frequent" });

  const one = standIn({
    permission: "granted",
    devices: [{ id: "AA:BB:CC:DD:EE:01", name: "Strap", kinds: ["heart_rate"], afterMs: 100 }],
  }).plugin;
  await one.startSearch();
  await vi.advanceTimersByTimeAsync(200);
  expect((await one.getState()).devices).toEqual([
    { id: "AA:BB:CC:DD:EE:01", name: "Strap", kinds: ["heart_rate"] },
  ]);
});

test("every change goes to the listeners with a higher version, and no change sends nothing", async () => {
  const { plugin, changes } = standIn();
  await plugin.getState();
  await plugin.getState();
  expect(changes).toHaveLength(1);
  await plugin.startSearch();
  await vi.advanceTimersByTimeAsync(2000);
  const versions = changes.map((c) => c.version);
  expect(versions).toEqual([...versions].sort((a, b) => a - b));
  expect(new Set(versions).size).toBe(versions.length);
  expect(changes.at(-1)?.devices).toHaveLength(3);
});

test("a script with things the stand-in cannot use keeps only the rest", () => {
  localStorage.setItem(
    SCRIPT_KEY,
    JSON.stringify({
      permission: "maybe",
      bluetooth: "off",
      answer: "later",
      devices: [
        { id: "AA:BB:CC:DD:EE:01", name: null, kinds: ["cadence"], afterMs: 0 },
        { id: "AA:BB:CC:DD:EE:02", name: 3, kinds: ["cadence"], afterMs: 0 },
        { id: "AA:BB:CC:DD:EE:03", name: null, kinds: [], afterMs: 0 },
        { id: "AA:BB:CC:DD:EE:04", name: null, kinds: ["phone"], afterMs: 0 },
      ],
    }),
  );
  expect(readScript()).toEqual({
    bluetooth: "off",
    devices: [{ id: "AA:BB:CC:DD:EE:01", name: null, kinds: ["cadence"], afterMs: 0 }],
  });
  localStorage.setItem(SCRIPT_KEY, "{not json");
  expect(readScript()).toEqual({});
});
