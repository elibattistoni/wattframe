import { expect, test } from "vitest";
import { characters } from "./characters";

test("a text is split into the characters a reader sees", () => {
  expect(characters("Zoë")).toEqual(["Z", "o", "ë"]);
  // An emoji outside the basic plane, a letter with a combining accent, a family emoji.
  expect(characters("🚴é👩‍👩‍👧")).toEqual(["🚴", "é", "👩‍👩‍👧"]);
  expect(characters("")).toEqual([]);
});
