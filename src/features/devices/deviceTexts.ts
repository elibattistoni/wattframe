import type { FoundDevice } from "../../platform/devices";
import type { DeviceKind, Devices, RememberedDevice } from "../../platform/engine";

/**
 * What the device screens say about a device (R0.3 slice 8): Profile's Devices rows, the Add
 * device sheet, Device details, the first launch's "Connect your trainer" and the Devices
 * sheet of the status pill (slice 9).
 */

/** The kinds the rider can connect, in the order the screens list them. */
export const CONNECTABLE: readonly DeviceKind[] = ["trainer", "heart_rate", "cadence"];

export const KIND_TITLE: Record<DeviceKind, string> = {
  trainer: "Smart trainer",
  heart_rate: "Heart rate monitor",
  cadence: "Cadence sensor",
};

/** What a kind's row says when nothing of it was added. */
export const NOT_ADDED: Record<DeviceKind, string> = {
  // Not the design's "needed to ride": in a build with real devices, rides use the simulated
  // trainer until a real one is added (slice 7).
  trainer: "Not added · rides use the simulated trainer",
  heart_rate: "Not added · optional",
  cadence: "Not added · optional, for a trainer without cadence",
};

/** What Turn on Bluetooth says when Android's own dialog could not be opened. */
export const BLUETOOTH_FAILED =
  "Couldn’t ask Android to turn on Bluetooth. Turn it on in Quick Settings.";

/** Before the last four hex digits of the address, for a device that gives no name. */
const UNNAMED: Record<DeviceKind, string> = {
  trainer: "Trainer",
  heart_rate: "HR monitor",
  cadence: "Cadence",
};

/**
 * The device's own name, or, when it advertises none, its kind and the last four hex digits
 * of its address ("Trainer 4F2A"), as the design names the devices it draws.
 */
export function deviceName(kind: DeviceKind, device: { id: string; name: string | null }): string {
  if (device.name !== null && device.name.trim() !== "") return device.name;
  return `${UNNAMED[kind]} ${device.id.slice(-5).replace(":", "")}`;
}

/**
 * What a found device would be connected as: a trainer if it can be one, else a heart rate
 * monitor, else a cadence sensor. A device that is more than one is connected as the first.
 */
export function connectAs(found: FoundDevice): DeviceKind | null {
  if (found.kinds.includes("trainer")) return "trainer";
  if (found.kinds.includes("heart_rate")) return "heart_rate";
  if (found.kinds.includes("cadence")) return "cadence";
  return null;
}

/** The remembered device of [kind], or null. */
export function rememberedOf(devices: Devices, kind: DeviceKind): RememberedDevice | null {
  if (kind === "trainer") return devices.trainer;
  return kind === "heart_rate" ? devices.heartRate : devices.cadence;
}

/**
 * Whether rides use the cadence sensor's cadence, for its Device details. The engine uses it
 * only with the real trainer, only if that trainer sends no cadence of its own, and only while
 * the sensor is connected: until then the ride's cadence is missing.
 */
export function sensorUse(devices: Devices): string {
  if (devices.simulated || devices.trainer === null)
    return "No: the simulated trainer sends its own";
  if (devices.trainer.sendsCadence === null) return "Known once the trainer is connected";
  if (devices.trainer.sendsCadence) return "No: your trainer sends its own";
  return devices.cadence?.state === "ready"
    ? "Yes: your trainer sends none"
    : "Yes, once connected: your trainer sends none";
}

/**
 * Where a remembered device stands, in the three words the screens use. A trainer waiting
 * between two attempts during a ride is connecting too: it is trying.
 */
export type Standing = "connected" | "connecting" | "not_connected";

export function standing(device: RememberedDevice): Standing {
  if (device.state === "ready") return "connected";
  if (device.state === "reconnecting") return "connecting";
  if (device.phase === "connecting" || device.phase === "waiting") return "connecting";
  return "not_connected";
}

export const STANDING_TEXT: Record<Standing, string> = {
  connected: "Connected",
  connecting: "Connecting…",
  not_connected: "Not connected",
};

/**
 * Why the last attempt failed or the connection went, for Device details; null when nothing
 * did. The trainer's, the heart rate monitor's and the cadence sensor's reasons
 * (`FtmsTrainerLink.Problem`, `HeartRateProblem`, `CadenceProblem`) differ in name; a reason
 * not listed here gets a general line.
 */
export function problemText(problem: string | null): string | null {
  switch (problem) {
    case null:
      return null;
    case "cannot_connect": // the trainer's
    case "cannot_start": // the heart rate monitor's and the cadence sensor's
      return "Couldn’t try: Bluetooth is off, or Nearby devices isn’t allowed.";
    case "no_answer": // the trainer's
    case "timeout": // the heart rate monitor's and the cadence sensor's
      return "It didn’t answer. Pedal or put the strap on to wake it, and close other apps that may be connected to it.";
    case "lost":
      return "The connection was lost.";
    case "not_a_trainer":
      return "It answered, but not as a smart trainer.";
    case "no_heart_rate":
      return "It answered, but sends no heart rate.";
    case "no_cadence":
      return "It answered, but measures no cadence: it may be a speed sensor.";
    default:
      return "The last connection didn’t work.";
  }
}
