// Fails when a raw colour value appears in src/ outside the token file.
// Colours come from the design canvas and live in src/design/tokens.css only.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const ALLOWED = new Set(["src/design/tokens.css", "src/design/tokens.test.ts"]);
const CHECKED = /\.(css|ts|tsx)$/;
const RAW_COLOUR =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgb|rgba|hsl|hsla)\(/g;

const problems = [];
for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !CHECKED.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  const name = relative(ROOT, path);
  if (ALLOWED.has(name)) continue;
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(RAW_COLOUR)) {
        problems.push(`${name}:${index + 1}  ${match[0]}`);
      }
    });
}

if (problems.length > 0) {
  console.error("Raw colour values outside src/design/tokens.css:");
  for (const problem of problems) console.error("  " + problem);
  console.error("Use a variable from src/design/tokens.css instead.");
  process.exit(1);
}
console.log("Tokens: no raw colour values outside src/design/tokens.css.");
