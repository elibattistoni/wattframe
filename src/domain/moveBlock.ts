/**
 * The blocks with the one at `from` moved to place `to`, both counted from 0: the blocks
 * in between close the gap. `to` is the block's place in the new order. The list given is
 * not changed.
 */
export function moveBlock<T>(blocks: readonly T[], from: number, to: number): T[] {
  const next = [...blocks];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
