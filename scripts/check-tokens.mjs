// Fails when a raw colour value appears in src/ outside the token file.
// Colours come from the design canvas and live in src/design/tokens.css only.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { findRawColours } from "./raw-colours.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");
const ALLOWED = new Set(["src/design/tokens.css", "src/design/tokens.test.ts"]);
const CHECKED = /\.(css|ts|tsx)$/;

const problems = [];
for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !CHECKED.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  const name = relative(ROOT, path).split("\\").join("/");
  if (ALLOWED.has(name)) continue;
  for (const { line, value } of findRawColours(name, readFileSync(path, "utf8"))) {
    problems.push(`${name}:${line}  ${value}`);
  }
}

if (problems.length > 0) {
  console.error("Raw colour values outside src/design/tokens.css:");
  for (const problem of problems) console.error("  " + problem);
  console.error("Use a variable from src/design/tokens.css instead.");
  process.exit(1);
}
console.log("Tokens: no raw colour values outside src/design/tokens.css.");
