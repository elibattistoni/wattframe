import { formatRange, ZONES, zoneRanges, type Zone, type ZoneId } from "../../domain/zones";
import { RAMP_DEFAULT, zoneOfWatts, zoneStartWatts } from "../../domain/workout";
import type { FreeTarget } from "../../platform/engine";
import { freeTarget, warmUpWatts, WARM_UP } from "./freeStart";

/** A tile of "Ride in": the warm-up, a zone, or the cool-down. */
export type RideChoice = "warm-up" | ZoneId | "cool-down";

/** The tiles in their order: the row loops, so the cool-down is followed by the warm-up. */
export const RIDE_CHOICES: readonly RideChoice[] = [
  "warm-up",
  ...ZONES.map((zone) => zone.id),
  "cool-down",
];

/** A zone change moves the target over this long, so the resistance does not jump. */
export const ZONE_CHANGE_SECONDS = 3;

/**
 * The cool-down of a free ride: from the target the rider is at down to 40 % of the FTP (the
 * end of the Builder's cool-down) over 10 minutes, as long as the warm-up. The engine then
 * holds the last power.
 */
export const COOL_DOWN = {
  seconds: WARM_UP.seconds,
  toPercent: RAMP_DEFAULT["cool-down"].to * 100,
};

/** The labels the steps of a warm-up and a cool-down carry in the recording. */
export const RAMP_LABELS = { "warm-up": "warm-up", "cool-down": "cool-down" } as const;

export function isRampChoice(choice: RideChoice): choice is "warm-up" | "cool-down" {
  return choice === "warm-up" || choice === "cool-down";
}

export function choiceName(choice: RideChoice): string {
  if (choice === "warm-up") return "Warm-up";
  if (choice === "cool-down") return "Cool-down";
  return zoneById(choice).name;
}

/** "Z4 Threshold", "Warm-up". */
export function choiceTitle(choice: RideChoice): string {
  return isRampChoice(choice) ? choiceName(choice) : `Z${choice} ${choiceName(choice)}`;
}

/** The second line of a tile: "186–215 W", "Power ramps up". */
export function choiceDetail(choice: RideChoice, ftp: number): string {
  if (choice === "warm-up") return "Power ramps up";
  if (choice === "cool-down") return "Power ramps down";
  const range = zoneRanges(ftp).find((item) => item.zone.id === choice);
  return range ? `${formatRange(range)} W` : "";
}

export function zoneById(id: ZoneId): Zone {
  const zone = ZONES.find((item) => item.id === id);
  if (!zone) throw new Error(`no zone ${id}`);
  return zone;
}

/** The watts of the cool-down's end, rounded as the zone limits are. */
export function coolDownEndWatts(ftp: number): number {
  return Math.round((ftp * COOL_DOWN.toPercent) / 100);
}

/** What the engine is asked for when the rider confirms a tile, and where it ends. */
export interface ChoiceTarget {
  target: FreeTarget;
  /** The watts the target starts at and goes to (the same for a steady target). */
  fromW: number;
  toW: number;
  /** Where − and + start from while the change ramps: only for a zone change. */
  settlesAt: number | null;
}

/**
 * The target a tile asks for, from the target the rider is at ([currentW]).
 *
 * - A zone: the watts a zone block gets in the Builder (`zoneStartWatts`), reached over
 *   3 s from the current target. The step carries the zone's label, `Z<n>`, like a ±5 W step.
 * - The warm-up: the same ramp as at the start of a free ride (45 % to 75 % of the FTP over
 *   10 minutes).
 * - The cool-down: from the current target down to 40 % of the FTP over 10 minutes. From a
 *   target already at or under that, it stays where it is.
 */
export function choiceTarget(choice: RideChoice, currentW: number, ftp: number): ChoiceTarget {
  if (choice === "warm-up") {
    const { from, to } = warmUpWatts(ftp);
    return { target: freeTarget("warm-up", ftp), fromW: from, toW: to, settlesAt: null };
  }
  if (choice === "cool-down") {
    const to = Math.min(currentW, coolDownEndWatts(ftp));
    const target: FreeTarget =
      to === currentW
        ? { watts: currentW, label: RAMP_LABELS["cool-down"] }
        : {
            watts: currentW,
            toWatts: to,
            seconds: COOL_DOWN.seconds,
            label: RAMP_LABELS["cool-down"],
          };
    return { target, fromW: currentW, toW: to, settlesAt: null };
  }
  const to = zoneStartWatts(choice, ftp);
  const label = `Z${choice}`;
  const target: FreeTarget =
    to === currentW
      ? { watts: to, label }
      : { watts: currentW, toWatts: to, seconds: ZONE_CHANGE_SECONDS, label };
  return { target, fromW: currentW, toW: to, settlesAt: to === currentW ? null : to };
}

/**
 * The tile that stands for what the ride is doing: the warm-up or the cool-down while that
 * ramp runs, otherwise the zone of [watts] (the target the stepper shows, so a zone change
 * on its way already counts).
 */
export function currentChoice(
  stepLabel: string,
  rampRunning: boolean,
  watts: number,
  ftp: number,
): RideChoice {
  if (rampRunning && stepLabel === RAMP_LABELS["warm-up"]) return "warm-up";
  if (rampRunning && stepLabel === RAMP_LABELS["cool-down"]) return "cool-down";
  return zoneOfWatts(watts, ftp).id;
}
