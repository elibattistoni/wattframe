import { WebPlugin } from "@capacitor/core";
import type {
  BluetoothState,
  DeviceKind,
  DevicesState,
  DoneAnswer,
  FoundDevice,
  NearbyPermission,
  SearchStatus,
  WattFrameDevicesPlugin,
} from "./devices";
import { onStandInEvent, sendStandInEvent } from "./standInEvents";

/**
 * The device search in a browser, where there is no Bluetooth: `npm run dev` and the browser
 * tests. It is loaded only there (see `devices.ts`) and never runs on the phone.
 *
 * It keeps the plugin's outward rules in a simple form: only `startSearch` "asks" for the
 * permission, once; a refusal or Bluetooth off holds the search until `openSettings` or
 * `turnOnBluetooth` (which here simply give what they open Android for), and the search
 * then starts by itself; it lists scripted devices one after another and finishes after 30 s.
 *
 * What the browser has is scripted in local storage (`SCRIPT_KEY`), read when the stand-in is
 * made, so the browser tests can open the app on a refused permission, Bluetooth off or no
 * devices. Without a script: never asked, the rider allows, Bluetooth on, three devices.
 */

export const SCRIPT_KEY = "wattframe.standIn.devices";
export const SEARCH_MS = 30_000;

export interface StandInDevice extends FoundDevice {
  /** When it is found, after the search starts. */
  afterMs: number;
}

export interface DevicesScript {
  permission?: NearbyPermission;
  /** What the rider answers to the permission dialog. */
  answer?: "allow" | "refuse";
  bluetooth?: BluetoothState;
  devices?: StandInDevice[];
  /** Set to make every search fail with this reason. */
  failure?: string;
}

export const STAND_IN_DEVICES: StandInDevice[] = [
  { id: "C4:7C:8D:6A:4F:2A", name: "KICKR CORE 4F2A", kinds: ["trainer"], afterMs: 400 },
  { id: "E1:22:33:44:91:C0", name: "HRM-Pro 91C0", kinds: ["heart_rate"], afterMs: 900 },
  { id: "D0:11:22:33:77:D1", name: null, kinds: ["cadence"], afterMs: 1500 },
];

const PERMISSIONS: readonly NearbyPermission[] = ["granted", "not_asked", "refused"];
const RADIOS: readonly BluetoothState[] = ["on", "off", "unavailable"];
const KINDS: readonly DeviceKind[] = ["trainer", "heart_rate", "cadence"];

/** The script in local storage, with anything it cannot use left out. */
export function readScript(): DevicesScript {
  let raw: unknown;
  try {
    raw = JSON.parse(globalThis.localStorage?.getItem(SCRIPT_KEY) ?? "null");
  } catch {
    return {};
  }
  if (typeof raw !== "object" || raw === null) return {};
  const given = raw as Record<string, unknown>;
  const script: DevicesScript = {};
  if (PERMISSIONS.includes(given.permission as NearbyPermission))
    script.permission = given.permission as NearbyPermission;
  if (given.answer === "allow" || given.answer === "refuse") script.answer = given.answer;
  if (RADIOS.includes(given.bluetooth as BluetoothState))
    script.bluetooth = given.bluetooth as BluetoothState;
  if (typeof given.failure === "string") script.failure = given.failure;
  if (Array.isArray(given.devices)) script.devices = given.devices.filter(isStandInDevice);
  return script;
}

function isStandInDevice(value: unknown): value is StandInDevice {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.id === "string" &&
    (d.name === null || typeof d.name === "string") &&
    Array.isArray(d.kinds) &&
    d.kinds.length > 0 &&
    d.kinds.every((k) => KINDS.includes(k as DeviceKind)) &&
    typeof d.afterMs === "number" &&
    d.afterMs >= 0
  );
}

export class DevicesStandIn extends WebPlugin implements WattFrameDevicesPlugin {
  private readonly script = readScript();
  private permission: NearbyPermission = this.script.permission ?? "not_asked";
  private bluetooth: BluetoothState = this.script.bluetooth ?? "on";
  private status: SearchStatus = "idle";
  private failure: string | null = null;
  private found: FoundDevice[] = [];
  private wanted = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private version = 0;
  private last = "";

  constructor() {
    super();
    // Bluetooth switched in Quick Settings, played by a script (`standInEvents.ts`).
    onStandInEvent(({ bluetooth }) => {
      if (bluetooth === undefined || bluetooth === this.bluetooth) return;
      this.bluetooth = bluetooth;
      this.evaluate();
      this.publish();
    });
  }

  getState(): Promise<DevicesState> {
    return Promise.resolve(this.publish());
  }

  startSearch(): Promise<DevicesState> {
    this.rest();
    this.found = [];
    this.failure = null;
    // A new request, also over a search still running: its timers start again.
    this.status = "idle";
    this.wanted = true;
    if (this.permission === "not_asked") {
      // The dialog is answered at once: a browser has none.
      this.permission = this.script.answer === "refuse" ? "refused" : "granted";
    }
    this.evaluate();
    return Promise.resolve(this.publish());
  }

  stopSearch(): Promise<DevicesState> {
    this.wanted = false;
    this.rest();
    this.found = [];
    this.failure = null;
    this.status = "idle";
    return Promise.resolve(this.publish());
  }

  turnOnBluetooth(): Promise<DoneAnswer> {
    if (this.bluetooth === "off" && this.permission === "granted") {
      this.bluetooth = "on";
      this.evaluate();
      // The engine's stand-in hears it too: a ride's devices come back.
      sendStandInEvent({ bluetooth: "on" });
    }
    return Promise.resolve({ done: this.bluetooth === "on", state: this.publish() });
  }

  openSettings(): Promise<DoneAnswer> {
    // As if the rider allowed Nearby devices there and came back.
    this.permission = "granted";
    this.evaluate();
    return Promise.resolve({ done: true, state: this.publish() });
  }

  private evaluate() {
    if (!this.wanted) return;
    if (this.permission !== "granted") return this.hold("needs_permission");
    if (this.bluetooth === "off") return this.hold("bluetooth_off");
    if (this.bluetooth === "unavailable") {
      this.hold("unavailable");
      this.wanted = false;
      return;
    }
    if (this.status === "searching") return;
    if (this.script.failure !== undefined) {
      this.wanted = false;
      this.status = "failed";
      this.failure = this.script.failure;
      return;
    }
    this.status = "searching";
    for (const device of this.script.devices ?? STAND_IN_DEVICES) {
      if (device.afterMs >= SEARCH_MS) continue;
      this.timers.push(
        setTimeout(() => {
          if (this.found.some((d) => d.id === device.id)) return;
          this.found = [
            ...this.found,
            { id: device.id, name: device.name, kinds: [...device.kinds] },
          ];
          this.publish();
        }, device.afterMs),
      );
    }
    this.timers.push(
      setTimeout(() => {
        this.rest();
        this.wanted = false;
        this.status = "finished";
        this.publish();
      }, SEARCH_MS),
    );
  }

  private hold(status: SearchStatus) {
    this.rest();
    this.found = [];
    this.status = status;
  }

  private rest() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  /** The state now; tells the listeners if it changed. */
  private publish(): DevicesState {
    const content = {
      permission: this.permission,
      bluetooth: this.bluetooth,
      status: this.status,
      failure: this.failure,
      devices: this.found,
    };
    const key = JSON.stringify(content);
    if (key !== this.last) {
      this.last = key;
      this.version++;
      const state = { version: this.version, ...content };
      this.notifyListeners("change", state);
      return state;
    }
    return { version: this.version, ...content };
  }
}
