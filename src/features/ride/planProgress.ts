import { isRamp, rampName, zoneOfWatts, type Block } from "../../domain/workout";
import type { ZoneId } from "../../domain/zones";
import type { EngineState, RecordedStep } from "../../platform/engine";

/**
 * The block list of the Ride view in plan mode (board 3 of "Ride v1"): one row for each
 * step the engine rides, as the board shows them. A steady block or a ramp is one step;
 * intervals are a work and a recovery for each round, all with the block's index as their
 * label, so the rounds are counted from the steps themselves.
 */
export interface PlanRow {
  /** The step's index: the engine's `stepIndex` while it is ridden. */
  index: number;
  /** The block it comes from, counted from 0. */
  block: number;
  /** Where it starts on the workout clock, in seconds. */
  startSeconds: number;
  seconds: number;
  /** "Warm-up", "Cool-down", "189 W", or "92→154 W" for a ramp of unknown kind. */
  name: string;
  /** For the work of a round of intervals: which round, of how many. */
  round: { number: number; of: number } | null;
  /** The zones of its two ends: the same zone twice for a steady step. */
  zones: { start: ZoneId; end: ZoneId };
  /** The target's watts at its two ends: the same twice for a steady step. */
  watts: { start: number; end: number };
  /** A warm-up, a cool-down or another ramp: not a round of intervals. */
  ramp: boolean;
}

/**
 * The block a step comes from: the engine keeps the interface's label as given, the block's
 * index in whole digits. Any other label is a block of its own, with a key no block index
 * can have (below 0), so it never joins another step into a round.
 */
function blockOf(step: RecordedStep): number {
  return /^\d{1,9}$/.test(step.label) ? Number(step.label) : -1 - step.index;
}

/**
 * The rows of a planned ride, from the steps its recording holds (all of them, written when
 * it started) and the blocks kept with it, when there are any: they name a ramp. The zones
 * follow the FTP the ride was ridden at.
 */
export function planRows(
  steps: readonly RecordedStep[],
  blocks: readonly Block[] | null,
  ftp: number,
): PlanRow[] {
  const ordered = [...steps].sort((a, b) => a.index - b.index);
  const perBlock = new Map<number, number>();
  for (const step of ordered) {
    const block = blockOf(step);
    perBlock.set(block, (perBlock.get(block) ?? 0) + 1);
  }
  const seen = new Map<number, number>();
  return ordered.map((step) => {
    const block = blockOf(step);
    const place = seen.get(block) ?? 0;
    seen.set(block, place + 1);
    const count = perBlock.get(block) ?? 1;
    // Intervals give two steps a round; any other block gives one.
    const intervals = count > 1;
    const kind = blocks?.[block];
    const ramp = step.startW !== step.endW;
    const namedRamp = kind !== undefined && isRamp(kind) && !intervals;
    return {
      index: step.index,
      block,
      startSeconds: step.startMs / 1000,
      seconds: Math.round(step.durationMs / 1000),
      // A saved warm-up or cool-down keeps its name, even when both ends round to the same watts.
      name: namedRamp
        ? rampName(kind.type)
        : ramp
          ? `${step.startW}→${step.endW} W`
          : `${step.startW} W`,
      round:
        intervals && place % 2 === 0 ? { number: place / 2 + 1, of: Math.ceil(count / 2) } : null,
      zones: {
        start: zoneOfWatts(step.startW, ftp).id,
        end: zoneOfWatts(step.endW, ftp).id,
      },
      watts: { start: step.startW, end: step.endW },
      ramp: !intervals && (namedRamp || ramp),
    };
  });
}

/**
 * The line under the workout's name: "Block 2 of 3", and for intervals the round as well,
 * "Block 2 of 3 · round 2 of 3". The blocks are the Builder's: one intervals block is one
 * block, however many rounds it has.
 */
export function planPlace(rows: readonly PlanRow[], stepIndex: number): string | null {
  const current = rows.find((row) => row.index === stepIndex);
  if (!current) return null;
  const blocks = new Set(rows.map((row) => row.block)).size;
  const place = [...new Set(rows.map((row) => row.block))].indexOf(current.block) + 1;
  // The recovery of a round belongs to the round of the work before it.
  const work =
    current.round ??
    rows
      .filter((row) => row.index < current.index)
      .reverse()
      .find((row) => row.block === current.block && row.round !== null)?.round ??
    null;
  const line = `Block ${place} of ${blocks}`;
  return work ? `${line} · round ${work.number} of ${work.of}` : line;
}

/** How far the current step has come, from 0 to 1. */
export function stepProgress(
  state: Pick<EngineState, "stepElapsedMs" | "stepRemainingMs">,
): number {
  const remaining = state.stepRemainingMs ?? 0;
  const length = state.stepElapsedMs + remaining;
  return length > 0 ? Math.min(1, Math.max(0, state.stepElapsedMs / length)) : 0;
}

/** Whole seconds still to come, rounded up so 0:00 shows only at the end. */
export function secondsLeft(ms: number | null): number | null {
  return ms === null ? null : Math.max(0, Math.ceil(ms / 1000));
}

/** The workout still to ride: its length less the time ridden. */
export function workoutLeftMs(state: Pick<EngineState, "totalMs" | "workoutMs">): number | null {
  return state.totalMs === null ? null : Math.max(0, state.totalMs - state.workoutMs);
}

/** A row's second line: "189 W · 2/3" for the work of a round, else its name. */
export function rowDetail(row: PlanRow): string {
  return row.round ? `${row.name} · ${row.round.number}/${row.round.of}` : row.name;
}

/** "Z4", or "Z1→Z2" for a ramp across zones: the zone of a row's target. */
export function zoneLabel(row: PlanRow): string {
  return row.zones.start === row.zones.end
    ? `Z${row.zones.start}`
    : `Z${row.zones.start}→Z${row.zones.end}`;
}
