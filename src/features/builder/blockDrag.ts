/** Where the blocks are while one of them is lifted. Times are seconds of the workout. */
export interface DragLayout {
  /** The place the lifted block would land in, counted from 0. */
  place: number;
  /** Where each block starts in that order: for the lifted block, where it would land. */
  starts: number[];
  /** Where the lifted block is now: it follows the finger, from one end to the other. */
  lifted: number;
}

/**
 * The blocks, as long as `seconds`, with the one at `index` moved by `shift` seconds. It
 * lands in the place whose centre is nearest its own; the others make room for it there.
 */
export function dragLayout(seconds: readonly number[], index: number, shift: number): DragLayout {
  const own = seconds[index] ?? 0;
  const others = seconds.filter((_, at) => at !== index);
  // The time before each place: the blocks that would come before it.
  const before = [0];
  for (const each of others) before.push((before.at(-1) as number) + each);

  const last = before.at(-1) as number;
  const lifted = Math.max(0, Math.min(last, (before[index] ?? 0) + shift));
  // Every place is as long as the lifted block, so the nearest centre is the nearest start.
  let place = 0;
  before.forEach((start, at) => {
    if (Math.abs(lifted - start) < Math.abs(lifted - (before[place] as number))) place = at;
  });

  const starts = others.map((_, at) => (before[at] as number) + (at >= place ? own : 0));
  starts.splice(index, 0, before[place] as number);
  return { place, starts, lifted };
}

/** The graph scrolls on by itself while the finger is this near one of its edges, in px. */
const EDGE_PX = 36;

/**
 * How fast the graph scrolls with the finger at `x`: px a frame, from 1 at the start of the
 * edge to 6 at its end and past it; negative towards the start, 0 away from both edges.
 */
export function edgeSpeed(x: number, left: number, right: number): number {
  const speed = (depth: number) => 1 + 5 * Math.min(1, depth / EDGE_PX);
  if (x > right - EDGE_PX) return speed(x - (right - EDGE_PX));
  if (x < left + EDGE_PX) return -speed(left + EDGE_PX - x);
  return 0;
}
