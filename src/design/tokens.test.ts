// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function token(name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
}

// The values of the Foundations boards. A change here must come from the design canvas.
test.each([
  ["--color-bg", "#0f1114"],
  ["--color-surface", "#171a1f"],
  ["--color-text", "#e8eaed"],
  ["--color-text-muted", "#9aa3ae"],
  ["--color-focus", "#8ab4ff"],
  ["--zone-1", "#5f6975"],
  ["--zone-2", "#5b9bff"],
  ["--zone-3", "#3dd68c"],
  ["--zone-4", "#ffd43b"],
  ["--zone-5", "#ff8f3f"],
  ["--zone-6", "#e5484d"],
  ["--radius-sheet", "22px"],
  ["--touch-min", "44px"],
])("%s is %s", (name, value) => {
  expect(token(name)).toBe(value);
});
