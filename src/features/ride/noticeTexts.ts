import { formatDuration, zoneOfWatts, type Block, type Step } from "../../domain/workout";
import type { FreeTarget, RideTexts, StepTexts } from "../../platform/engine";
import { planPlace, planRows } from "./planProgress";
import { RAMP_LABELS } from "./rideChoices";

/**
 * What the ride notification says while riding (R0.3 slice 12, board 15 of "Android v1"). The
 * engine shows these texts by itself while the web view is asleep, and never reads them: the
 * rules for blocks, rounds and zones stay here. The texts of a pause or a hold are the
 * engine's (`RideNotice.kt`).
 */

/** "189 W", or "92→154 W" for a ramp. */
const watts = (from: number, to: number) => (from === to ? `${from} W` : `${from}→${to} W`);

/** A planned workout's: "Block 4 of 8 · Threshold · 189 W", and "Recovery in 5 s" before it. */
export function planTexts(
  name: string,
  steps: readonly Step[],
  blocks: readonly Block[],
  ftp: number,
): RideTexts {
  const rows = planRows(
    steps.map((step, index) => ({
      index,
      startMs: step.start * 1000,
      durationMs: step.duration * 1000,
      startW: step.watts,
      endW: step.toWatts ?? step.watts,
      label: String(step.block),
    })),
    blocks,
    ftp,
  );
  return {
    title: name,
    steps: steps.map((step, index) => {
      const power = watts(step.watts, step.toWatts ?? step.watts);
      const kind = blocks[step.block]?.type;
      const what =
        kind === "warm-up" ? "Warm-up" : kind === "cool-down" ? "Cool-down" : zoneName(step, ftp);
      return {
        line: [planPlace(rows, index), what, power].filter(Boolean).join(" · "),
        alertTitle: `${what} in 5 s`,
        alertText: `Next block: ${formatDuration(step.duration)} at ${power}`,
      };
    }),
  };
}

/** The zone a block is named after: for a ramp, the one of its higher end. */
function zoneName(step: Step, ftp: number): string {
  return zoneOfWatts(Math.max(step.watts, step.toWatts ?? step.watts), ftp).name;
}

/**
 * A free ride's target: "Tempo · 170 W", or "Warm-up · 92→154 W" and, once it has ended, what
 * the Ride view says then. The short ramp of a zone change is named by where it goes.
 */
export function targetTexts(target: FreeTarget, ftp: number): StepTexts {
  const to = target.toWatts ?? target.watts;
  const ramp =
    target.label === RAMP_LABELS["warm-up"]
      ? "Warm-up"
      : target.label === RAMP_LABELS["cool-down"]
        ? "Cool-down"
        : null;
  if (ramp !== null && to !== target.watts) {
    return {
      line: `${ramp} · ${watts(target.watts, to)}`,
      held: `${ramp} done · holding ${to} W`,
    };
  }
  return { line: `${zoneOfWatts(to, ftp).name} · ${to} W` };
}

/** [target] with what the notification says of it. */
export function withTexts(target: FreeTarget, ftp: number): FreeTarget {
  return { ...target, texts: targetTexts(target, ftp) };
}
