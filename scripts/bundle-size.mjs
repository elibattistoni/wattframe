// Prints the size of the web bundle in dist/, raw and gzipped.
// Run after "npm run build". The baseline is recorded in docs/architecture.md.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const groups = { JavaScript: /\.js$/, CSS: /\.css$/, Fonts: /\.woff2$/, Other: /./ };
const totals = Object.fromEntries(Object.keys(groups).map((key) => [key, { raw: 0, gzip: 0 }]));

const kb = (bytes) => (bytes / 1024).toFixed(1).padStart(8) + " kB";

for (const entry of readdirSync(DIST, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const content = readFileSync(path);
  const group = Object.keys(groups).find((key) => groups[key].test(entry.name));
  // Fonts are already compressed; gzip does not apply to them.
  const gzip = group === "Fonts" ? content.length : gzipSync(content).length;
  totals[group].raw += content.length;
  totals[group].gzip += gzip;
  console.log(`${kb(content.length)} ${kb(gzip)}  ${relative(DIST, path)}`);
}

console.log("\n     raw        gzip      group");
for (const [group, size] of Object.entries(totals)) {
  if (size.raw > 0) console.log(`${kb(size.raw)} ${kb(size.gzip)}  ${group}`);
}
