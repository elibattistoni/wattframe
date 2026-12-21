import { expect, test } from "vitest";
import { moveBlock } from "./moveBlock";

const blocks = ["a", "b", "c", "d"] as const;

test.each([
  ["the first block one place later", 0, 1, "bacd"],
  ["a middle block one place earlier", 2, 1, "acbd"],
  ["the last block one place earlier", 3, 2, "abdc"],
  ["the first block to the end", 0, 3, "bcda"],
  ["the last block to the start", 3, 0, "dabc"],
  ["a block to where it is", 1, 1, "abcd"],
])("moves %s", (_, from, to, order) => {
  expect(moveBlock(blocks, from, to).join("")).toBe(order);
  expect(blocks.join("")).toBe("abcd");
});
