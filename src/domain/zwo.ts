import { characters } from "./characters";
import { cleanWorkoutName } from "./workoutName";
import {
  BLOCKS_MAX,
  blockSeconds,
  DURATION_MAX,
  DURATION_MIN,
  formatDuration,
  INTERVAL_MAX,
  INTERVAL_MIN,
  maxRepeats,
  POWER_MAX,
  REPEATS_MAX,
  REPEATS_MIN,
  STEPS_MAX,
  stepCount,
  WORKOUT_SECONDS_MAX,
  type Block,
} from "./workout";

/**
 * Import of .zwo workout files (the XML format of Zwift's workouts), the subset the app can
 * ride exactly. All or nothing: a file with anything else that changes the ride is rejected
 * with the reason, and the Builder stays as it was. Dropping or bending a block silently
 * would change the training.
 *
 * - `SteadyState` is a zone block, `Warmup` a warm-up, `Cooldown` a cool-down, `IntervalsT`
 *   an intervals block with a round of two steps (work, then recovery). `Ramp` is a warm-up when the power rises, a cool-down when it falls,
 *   and a zone block when it stays the same.
 * - Every ramp goes from `PowerLow` to `PowerHigh`, a cool-down too: in .zwo files the two
 *   names say where the ramp starts and ends, not which power is the lower one.
 * - Durations are kept to the second; a duration that is not a whole number of seconds is
 *   rejected.
 * - Ignored, because they do not change the power targets: text events, cadence, author,
 *   description, tags, category.
 *
 * The file is untrusted. It is at most 1 MB (`ZWO_BYTES_MAX`, checked before it is read), a
 * file that declares a document type or entities is rejected before it is parsed, and only
 * the elements and attributes below are read: any other is a reason to reject the file.
 */

/** The largest file that is read. */
export const ZWO_BYTES_MAX = 1024 * 1024;

/** A workout read from a file: its blocks, and the name the Save sheet starts with. */
export interface ImportedWorkout {
  name: string;
  blocks: Block[];
}

export type ZwoResult = { ok: true; workout: ImportedWorkout } | { ok: false; reason: string };

/** Why a file of this many bytes is not read, or null when it may be. */
export function zwoSizeProblem(bytes: number): string | null {
  return bytes > ZWO_BYTES_MAX ? "The file is larger than 1 MB." : null;
}

class Rejected extends Error {}

function reject(reason: string): never {
  throw new Rejected(reason);
}

/** Elements under `workout_file` that hold nothing the ride depends on. */
const METADATA = new Set(["author", "name", "description", "tags", "category", "subcategory"]);

/** Attributes of a block that do not change its power targets. */
const IGNORED_ATTRIBUTES = new Set([
  "cadence",
  "cadencelow",
  "cadencehigh",
  "cadenceresting",
  "pace",
  "units",
  "zone",
  "show_avg",
]);

/** The attributes each kind of block is read from, all needed. */
const BLOCK_ATTRIBUTES: Record<string, readonly string[]> = {
  steadystate: ["duration", "power"],
  warmup: ["duration", "powerlow", "powerhigh"],
  cooldown: ["duration", "powerlow", "powerhigh"],
  ramp: ["duration", "powerlow", "powerhigh"],
  intervalst: ["repeat", "onduration", "offduration", "onpower", "offpower"],
};

/** What a missing attribute that is not a power is, in words. */
const MISSING: Record<string, string> = {
  duration: "duration",
  onduration: "work duration",
  offduration: "recovery duration",
  repeat: "number of rounds",
};

/** Blocks the app cannot give a power target to, in words. */
const NO_TARGET: Record<string, string> = {
  freeride: "a free ride block",
  maxeffort: "a max effort block",
};

/** "0.75", "600", "600.0": a number written plainly, or null. Hundreds of digits are null too. */
function plainNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * Whether a plain number is whole as written: "600" and "600.0" are, "60.000000000000001"
 * is not, although the computer holds it as 60.
 */
function wholeAsWritten(text: string): boolean {
  return /^\d+(\.0+)?$/.test(text.trim());
}

/** A name or a value from the file, as a reason shows it: at most 20 characters. */
function shown(text: string): string {
  // Only the start is split into characters: the text can be as long as the file.
  const start = characters(text.slice(0, 80));
  return start.length > 20 ? `${start.slice(0, 20).join("")}…` : start.join("");
}

/**
 * The element's name in lower case. An element in a namespace is another format's, even when
 * its local name is one of ours, so the file is rejected.
 */
function tagOf(element: Element): string {
  if (element.namespaceURI !== null) {
    reject(`It has a “${shown(element.nodeName)}” element from another format.`);
  }
  return element.localName.toLowerCase();
}

/** An element that holds the workout or one of its settings takes no attributes. */
function noAttributes(element: Element): void {
  const attribute = element.attributes[0];
  if (attribute !== undefined) {
    reject(`It has a “${shown(attribute.name)}” setting, which WattFrame doesn't support.`);
  }
}

/** The text of a setting such as `sportType`: text only, nothing inside it. */
function settingText(element: Element): string {
  noAttributes(element);
  if (element.children.length > 0) {
    reject(`Its “${shown(element.localName)}” setting isn't plain text.`);
  }
  return (element.textContent ?? "").trim().toLowerCase();
}

/**
 * Reads a .zwo file's text. `fileName` gives the workout its name when the file has none.
 * Never throws: a file the app cannot use comes back with the reason, in one sentence.
 */
export function parseZwo(text: string, fileName: string): ZwoResult {
  try {
    return { ok: true, workout: read(text, fileName) };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.message };
    return { ok: false, reason: "It isn't a .zwo workout file WattFrame can read." };
  }
}

function read(text: string, fileName: string): ImportedWorkout {
  // A document type can declare entities, which expand when the file is parsed: a few bytes
  // can then become gigabytes. A workout file needs neither, so they are refused unread.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    reject("It declares a document type or entities, which WattFrame doesn't accept.");
  }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    reject("It isn't a .zwo workout file WattFrame can read.");
  }
  const root = doc.documentElement;
  if (root.localName.toLowerCase() !== "workout_file") {
    reject("It isn't a .zwo workout file.");
  }
  tagOf(root);
  noAttributes(root);

  let name: string | null = null;
  let workout: Element | null = null;
  for (const child of Array.from(root.children)) {
    const tag = tagOf(child);
    if (tag === "workout") {
      if (workout !== null) reject("It holds more than one workout.");
      noAttributes(child);
      workout = child;
    } else if (tag === "sporttype") {
      if (settingText(child) !== "bike") reject("It isn't a cycling workout.");
    } else if (tag === "durationtype") {
      if (settingText(child) !== "time") reject("Its blocks are measured in distance, not time.");
    } else if (METADATA.has(tag)) {
      // Shown, never ridden: only the name is kept.
      if (tag === "name") name = child.textContent;
    } else {
      reject(`It has a “${shown(child.localName)}” setting, which WattFrame doesn't support.`);
    }
  }
  if (workout === null) reject("It holds no workout.");

  const blocks: Block[] = [];
  let seconds = 0;
  let steps = 0;
  for (const element of Array.from(workout.children)) {
    // Text shown during the ride, between blocks: nothing the trainer is asked for.
    if (tagOf(element) === "textevent") continue;
    if (blocks.length === BLOCKS_MAX) reject(`It has more than ${BLOCKS_MAX} blocks.`);
    const block = readBlock(element, blocks.length + 1);
    seconds += blockSeconds(block);
    steps += stepCount(block);
    if (seconds > WORKOUT_SECONDS_MAX) reject("It lasts more than 24 hours.");
    if (steps > STEPS_MAX) reject(`It has more than ${STEPS_MAX.toLocaleString("en")} steps.`);
    blocks.push(block);
  }
  if (blocks.length === 0) reject("It holds no blocks.");

  return { name: workoutName(name, fileName), blocks };
}

/** The file's own name, or the file name without ".zwo"; "Imported workout" without either. */
function workoutName(own: string | null, fileName: string): string {
  // Only the start of the text is read: it can be as long as the file, and 60 characters
  // are kept.
  const spaced = (text: string) => text.slice(0, 1000).replace(/\s+/g, " ");
  return (
    cleanWorkoutName(spaced(own ?? "")) ??
    cleanWorkoutName(spaced(fileName.replace(/\.zwo$/i, ""))) ??
    "Imported workout"
  );
}

function readBlock(element: Element, place: number): Block {
  const tag = tagOf(element);
  const which = `Block ${place}`;
  const noTarget = NO_TARGET[tag];
  if (noTarget !== undefined) {
    reject(`${which} is ${noTarget}, which has no power target.`);
  }
  const wanted = BLOCK_ATTRIBUTES[tag];
  if (wanted === undefined) {
    reject(`${which} is a “${shown(element.localName)}” block, which WattFrame doesn't support.`);
  }

  const values = new Map<string, Attr>();
  for (const attribute of Array.from(element.attributes)) {
    const key = attribute.name.toLowerCase();
    if (wanted.includes(key)) {
      // XML allows "Power" and "power" side by side: which one counts would depend on order.
      if (values.has(key)) reject(`${which} gives ${shown(attribute.name)} twice.`);
      values.set(key, attribute);
    } else if (!IGNORED_ATTRIBUTES.has(key)) {
      reject(`${which} has a “${shown(attribute.name)}” setting, which WattFrame doesn't support.`);
    }
  }
  for (const child of Array.from(element.children)) {
    // Text shown during the ride: nothing the trainer is asked for.
    if (tagOf(child) !== "textevent") {
      reject(`${which} holds a “${shown(child.localName)}”, which WattFrame doesn't support.`);
    }
  }

  const number = (key: string, whole = false): number => {
    const attribute = values.get(key);
    if (attribute === undefined) {
      reject(
        key.includes("power")
          ? `${which} has no power target.`
          : `${which} has no ${MISSING[key] ?? key}.`,
      );
    }
    const parsed = plainNumber(attribute.value);
    if (parsed === null) {
      reject(
        `${which} has ${shown(attribute.name)}="${shown(attribute.value)}", which WattFrame can't read.`,
      );
    }
    // Checked as written: converted first, 60.000000000000001 would be 60.
    if (whole && !wholeAsWritten(attribute.value)) {
      reject(
        key === "repeat" ? `${which} repeats part of a round.` : `${which} lasts part of a second.`,
      );
    }
    return parsed;
  };
  const power = (key: string): number => {
    const share = number(key);
    if (share > POWER_MAX) {
      reject(
        `${which} asks for ${Math.round(share * 100)}% of FTP; the most is ${POWER_MAX * 100}%.`,
      );
    }
    return share;
  };
  const duration = (key: string, min: number, max: number, kind: string): number => {
    const value = number(key, true);
    if (value < min || value > max) {
      reject(`${which} lasts ${formatDuration(value)}; ${kind}.`);
    }
    return value;
  };

  if (tag === "intervalst") {
    const repeats = number("repeat", true);
    if (repeats < REPEATS_MIN || repeats > REPEATS_MAX) {
      reject(
        `${which} repeats ${repeats} times; intervals have ${REPEATS_MIN} to ${REPEATS_MAX} rounds.`,
      );
    }
    // The Builder writes 60:00 for the longest part, not 1:00:00.
    const parts = "work and recovery last 0:15 to 60:00";
    const steps = [
      {
        power: power("onpower"),
        seconds: duration("onduration", INTERVAL_MIN, INTERVAL_MAX, parts),
      },
      {
        power: power("offpower"),
        seconds: duration("offduration", INTERVAL_MIN, INTERVAL_MAX, parts),
      },
    ];
    if (repeats > maxRepeats(steps)) {
      reject(`${which} lasts more than 3 hours; a block lasts at most 3:00:00.`);
    }
    return { type: "intervals", steps, repeats };
  }

  const seconds = duration("duration", DURATION_MIN, DURATION_MAX, "blocks last 0:30 to 3:00:00");
  if (tag === "steadystate") return { type: "steady", power: power("power"), seconds };
  const from = power("powerlow");
  const to = power("powerhigh");
  if (tag === "warmup" || tag === "cooldown") {
    return { type: tag === "warmup" ? "warm-up" : "cool-down", from, to, seconds };
  }
  // A ramp that stays at one power is a stretch at that power: the same ride.
  if (from === to) return { type: "steady", power: from, seconds };
  return { type: to > from ? "warm-up" : "cool-down", from, to, seconds };
}
