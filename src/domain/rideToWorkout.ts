import type { TargetStretch } from "./rideDetail";
import {
  BLOCKS_MAX,
  DURATION_MAX,
  DURATION_MIN,
  DURATION_STEP,
  POWER_MAX,
  WORKOUT_SECONDS_MAX,
  powerOf,
  zoneOfWatts,
  type Block,
} from "./workout";

/**
 * A ride's targets made into the blocks of a planned workout: the free ride → planned
 * workout conversion of the decisions log (2026-12-07, "numbers untested on real rides"),
 * for "Save as planned workout" and "Ride again" of a free ride, and of a planned ride whose
 * workout was not kept with it.
 *
 * 1. It works from the targets the rider chose (`rideTargets`), not from the power ridden.
 * 2. A stretch shorter than 30 s is a pass-through: its time goes to the stretch that
 *    follows it, or to the one before when it is the last.
 * 3. Steady stretches one after another in the same zone, whose targets are at most 10 W
 *    apart, become one block at their time-weighted average target, rounded to 5 W.
 * 4. Durations are rounded to 30 s (at least 30 s). The longest block takes the difference,
 *    so the total is the time ridden rounded to 30 s.
 * 5. A warm-up or a cool-down stays a ramp, from the power it started at to the one it
 *    reached.
 * 6. No intervals are looked for: repeated efforts stay blocks of their own.
 * 7. Targets are shares of [ftp], the FTP the ride was ridden at.
 *
 * What the rule does not say, decided here: a group of rule 3 is at most 10 W wide from
 * its lowest to its highest target, so 5 W steps cannot creep a block across a zone; a
 * block longer than the Builder's 3 hours is cut into blocks of at most 3 hours; past the
 * Builder's 100 blocks, the shortest block joins the one after it (before it, when last).
 *
 * Null when the ride has no time ridden: there is nothing to make blocks of. Null too when
 * it would last more than the 24 hours the engine rides a plan for (a free ride has no
 * limit), or when its clock is damaged: the workout could not be started, and a damaged
 * clock could ask for millions of blocks.
 */
export function rideToBlocks(stretches: readonly TargetStretch[], ftp: number): Block[] | null {
  const ridden = stretches.reduce((sum, stretch) => sum + stretch.seconds, 0);
  if (!Number.isFinite(ridden) || ridden <= 0) return null;
  const total = Math.max(DURATION_MIN, roundTo(ridden, DURATION_STEP));
  if (total > WORKOUT_SECONDS_MAX) return null;

  const joined = joinSteady(passThrough(stretches), ftp);
  const timed = roundDurations(joined, total);
  const fitted = fewerBlocks(splitLong(timed));
  return fitted.map((stretch) => blockOf(stretch, ftp));
}

/** Rule 2: the time of stretches under 30 s goes to the next stretch, or the one before. */
function passThrough(stretches: readonly TargetStretch[]): TargetStretch[] {
  const out: TargetStretch[] = [];
  let pending = 0;
  for (const stretch of stretches) {
    if (stretch.seconds < PASS_THROUGH) {
      pending += stretch.seconds;
      continue;
    }
    out.push({ ...stretch, seconds: stretch.seconds + pending });
    pending = 0;
  }
  const last = out[out.length - 1];
  if (last) {
    last.seconds += pending;
    return out;
  }
  // Every stretch was a pass-through (a ride under a minute, say): the longest stands for
  // the whole ride.
  const longest = stretches.reduce((best, stretch) =>
    stretch.seconds > best.seconds ? stretch : best,
  );
  return [{ ...longest, seconds: pending }];
}

/** Rule 3: steady stretches in one zone, at most 10 W apart, become one. */
function joinSteady(stretches: readonly TargetStretch[], ftp: number): TargetStretch[] {
  const out: TargetStretch[] = [];
  // The steady stretches being joined into the last one out.
  let group: { watts: number; seconds: number }[] = [];
  const close = () => {
    if (group.length > 1) {
      const seconds = group.reduce((sum, item) => sum + item.seconds, 0);
      const weighted = group.reduce((sum, item) => sum + item.watts * item.seconds, 0) / seconds;
      out[out.length - 1] = { kind: "steady", watts: roundTo(weighted, JOIN_ROUNDING), seconds };
    }
    group = [];
  };
  for (const stretch of stretches) {
    const first = group[0];
    if (stretch.kind === "steady" && first) {
      const all = [...group.map((item) => item.watts), stretch.watts];
      const sameZone = zoneOfWatts(stretch.watts, ftp).id === zoneOfWatts(first.watts, ftp).id;
      if (sameZone && Math.max(...all) - Math.min(...all) <= JOIN_WIDTH) {
        group.push({ watts: stretch.watts, seconds: stretch.seconds });
        continue;
      }
    }
    close();
    out.push({ ...stretch });
    if (stretch.kind === "steady") group = [{ watts: stretch.watts, seconds: stretch.seconds }];
  }
  close();
  return out;
}

/** Rule 4: each block on the Builder's 30 s steps; the longest makes the total right. */
function roundDurations(stretches: readonly TargetStretch[], total: number): TargetStretch[] {
  const out = stretches.map((stretch) => ({
    ...stretch,
    seconds: Math.max(DURATION_MIN, roundTo(stretch.seconds, DURATION_STEP)),
  }));
  let difference = total - out.reduce((sum, stretch) => sum + stretch.seconds, 0);
  // The longest first; one that cannot take all of it (it would go under 30 s) passes the
  // rest to the next longest.
  const order = out
    .map((stretch, index) => ({ seconds: stretch.seconds, index }))
    .sort((a, b) => b.seconds - a.seconds || a.index - b.index);
  for (const { index } of order) {
    const stretch = out[index];
    if (difference === 0 || !stretch) break;
    const next = Math.max(DURATION_MIN, stretch.seconds + difference);
    difference -= next - stretch.seconds;
    stretch.seconds = next;
  }
  return out;
}

/** A block longer than the Builder allows is cut into blocks of at most 3 hours. */
function splitLong(stretches: readonly TargetStretch[]): TargetStretch[] {
  const out: TargetStretch[] = [];
  for (const stretch of stretches) {
    const pieces = Math.ceil(stretch.seconds / DURATION_MAX);
    if (pieces <= 1) {
      out.push(stretch);
      continue;
    }
    // Pieces on the 30 s steps, as even as they go, the longer ones first.
    const steps = stretch.seconds / DURATION_STEP;
    let done = 0;
    for (let piece = 0; piece < pieces; piece++) {
      const seconds =
        (Math.floor(steps / pieces) + (piece < steps % pieces ? 1 : 0)) * DURATION_STEP;
      if (stretch.kind === "steady") {
        out.push({ ...stretch, seconds });
      } else {
        // A ramp keeps its straight line across its pieces.
        const at = (time: number) =>
          Math.round(stretch.fromW + ((stretch.toW - stretch.fromW) * time) / stretch.seconds);
        out.push({ ...stretch, fromW: at(done), toW: at(done + seconds), seconds });
      }
      done += seconds;
    }
  }
  return out;
}

/**
 * Past the Builder's 100 blocks, the shortest block joins its neighbour (the one after it,
 * or before it when it is the last), until they fit. A join that would pass 3 hours is
 * skipped for the next shortest block: a ride is at most 24 hours, so over 100 blocks
 * the shortest are a few minutes long and some join always fits.
 */
function fewerBlocks(stretches: readonly TargetStretch[]): TargetStretch[] {
  const out = stretches.map((stretch) => ({ ...stretch }));
  while (out.length > BLOCKS_MAX) {
    const order = out
      .map((stretch, index) => ({ seconds: stretch.seconds, index }))
      .sort((a, b) => a.seconds - b.seconds || a.index - b.index);
    const join = order
      .map(({ index }) => ({ from: index, into: index === out.length - 1 ? index - 1 : index + 1 }))
      .find(({ from, into }) => {
        const total = (out[from]?.seconds ?? 0) + (out[into]?.seconds ?? 0);
        return total <= DURATION_MAX;
      });
    const from = join ? out[join.from] : undefined;
    const into = join ? out[join.into] : undefined;
    if (!join || !from || !into) break;
    into.seconds += from.seconds;
    out.splice(join.from, 1);
  }
  return out;
}

/** Rules 5 and 7: the Builder's block, its targets as shares of the ride's FTP. */
function blockOf(stretch: TargetStretch, ftp: number): Block {
  const power = (watts: number) => Math.min(POWER_MAX, Math.max(0, powerOf(watts, ftp)));
  if (stretch.kind === "steady") {
    return { type: "steady", power: power(stretch.watts), seconds: stretch.seconds };
  }
  const type =
    stretch.label === "warm-up" || stretch.label === "cool-down"
      ? stretch.label
      : stretch.toW >= stretch.fromW
        ? "warm-up"
        : "cool-down";
  return { type, from: power(stretch.fromW), to: power(stretch.toW), seconds: stretch.seconds };
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Rule 2: a stretch shorter than this is a pass-through. */
const PASS_THROUGH = 30;
/** Rule 3: steady targets at most this far apart join. */
const JOIN_WIDTH = 10;
/** Rule 3: a joined block's target is rounded to this. */
const JOIN_ROUNDING = 5;
