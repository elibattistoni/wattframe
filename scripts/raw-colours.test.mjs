// @vitest-environment node
import { describe, expect, test } from "vitest";
import { findRawColours } from "./raw-colours.mjs";

const values = (name, text) => findRawColours(name, text).map((found) => found.value);

describe("in CSS", () => {
  test("finds hex colours of every length", () => {
    const css = ".a { color: #abc; border-color: #abcd; background: #aabbcc; fill: #aabbccdd; }";
    expect(values("a.module.css", css)).toEqual(["#abc", "#abcd", "#aabbcc", "#aabbccdd"]);
  });

  test("finds colour functions, old and modern", () => {
    const css = `.a { color: rgb(0 0 0); background: hsl(0 0% 0%); }
.b { color: oklch(65% 0.1 40); background: color-mix(in srgb, var(--x), var(--y)); }
.c { color: color(display-p3 1 0 0); }`;
    expect(values("a.css", css)).toEqual(["rgb(", "hsl(", "oklch(", "color-mix(", "color("]);
  });

  test("finds a named colour in a declaration value", () => {
    expect(values("a.css", ".a { color: red; border: 1px solid White; }")).toEqual([
      "red",
      "White",
    ]);
  });

  test("accepts variables, keywords and names that only contain a colour word", () => {
    const css = `.a {
  color: var(--color-text);
  background: transparent;
  border-color: currentColor;
  white-space: nowrap;
  font: 400 14px / 1.45 "Inter", system-ui, sans-serif;
  --zone-label-on-fill: var(--color-bg);
}
.tan:hover { color-scheme: dark; }`;
    expect(values("a.css", css)).toEqual([]);
  });

  test("ignores comments and reports the right line", () => {
    const css = `/* #abc and red are only mentioned here */
.a {
  /* color: #123456; */
  color: #654321;
}`;
    expect(findRawColours("a.css", css)).toEqual([{ line: 4, value: "#654321" }]);
  });
});

describe("in TypeScript", () => {
  test("finds hex colours and colour functions in strings", () => {
    const ts = `const a = "#0f1114";\nconst b = "rgba(0, 0, 0, 0.4)";`;
    expect(findRawColours("a.ts", ts)).toEqual([
      { line: 1, value: "#0f1114" },
      { line: 2, value: "rgba(" },
    ]);
  });

  test("finds a named colour in a colour attribute or style property", () => {
    const tsx = `<path fill="red" stroke={"blue"} style={{ backgroundColor: "white" }} />`;
    expect(values("a.tsx", tsx)).toEqual(["red", "blue", "white"]);
  });

  test("accepts variables, currentColor and colour words in ordinary text", () => {
    const tsx = `<path fill="var(--zone-2)" stroke="currentColor" aria-label="The red zone" />`;
    expect(values("a.tsx", tsx)).toEqual([]);
  });

  test("ignores comments but not addresses", () => {
    const ts = `// #abc is only mentioned here
/* and #def here */
const link = "https://example.org/#fff";`;
    expect(findRawColours("a.ts", ts)).toEqual([{ line: 3, value: "#fff" }]);
  });

  test("an element id is not a colour; a name made of hex digits is still reported", () => {
    expect(values("a.ts", `document.querySelector("#root"); class A { #feed = 1; }`)).toEqual([
      "#feed",
    ]);
  });
});
