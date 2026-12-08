// Builds the product page from src/ into dist/. No packages: Node.js only.
//
//   node site/build.mjs                  draft build: empty addresses become "#missing-…" links
//   node site/build.mjs --publish        fails while any address the pages use is empty
//   node site/build.mjs --serve 4310     draft build, then serves the output on that port
//   --config <file>  --out <folder>      another settings file or output folder (the tests use them)
//
// The download button (label, line under it, address) comes from config.json: "phase" is
// "test" during the Google Play closed test and "release" after the public release.
import console from "node:console";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
// The app's colour checker, so the site follows the same rule (read-only use).
import { findRawColours } from "../scripts/raw-colours.mjs";

const SITE = dirname(fileURLToPath(import.meta.url));
const SRC = join(SITE, "src");
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const publish = args.includes("--publish");
const serveAt = Number(option("--serve") ?? 0);
const CONFIG = resolve(option("--config") ?? join(SITE, "config.json"));
const DIST = resolve(option("--out") ?? join(SITE, "dist"));
const configName = relative(process.cwd(), CONFIG).startsWith("..")
  ? CONFIG
  : relative(process.cwd(), CONFIG);

const fail = (message) => {
  console.error(`site: ${message}`);
  process.exit(1);
};

// ---- Settings -------------------------------------------------------------------------

const config = JSON.parse(readFileSync(CONFIG, "utf8"));
if (!["test", "release"].includes(config.phase)) {
  fail(`${configName}: "phase" must be "test" or "release", not "${config.phase}".`);
}
const button = config.download?.[config.phase] ?? {};
for (const key of ["label", "note", "href"]) {
  if (typeof button[key] !== "string") {
    fail(`${configName}: download.${config.phase}.${key} must be text.`);
  }
}
if (!button.label.trim()) fail(`${configName}: download.${config.phase}.label is empty.`);

const SITE_BASE = "https://site.invalid/";

/**
 * Checks one address and returns it ready for an href, or "" when it is missing.
 * Allowed: an https: or mailto: address, or a path inside the site such as "join/".
 */
function address(name, raw) {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") fail(`${configName}: the address for "${name}" must be text.`);
  const value = raw.trim();
  if (!value) return "";
  // No spaces or control characters: browsers drop some of them, which can change the scheme.
  if (/[\s\p{Cc}]/u.test(value)) {
    fail(`${configName}: the address for "${name}" contains spaces or control characters.`);
  }
  let url;
  try {
    url = new URL(value); // Succeeds only for an absolute address.
  } catch {
    url = undefined;
  }
  if (url) {
    if (url.protocol !== "https:" && url.protocol !== "mailto:") {
      fail(`${configName}: the address for "${name}" must start with https: or mailto:.`);
    }
    return url.href;
  }
  // A path inside the site: relative to its root, never leaving it.
  const inside = new URL(value, SITE_BASE);
  if (
    inside.origin !== new URL(SITE_BASE).origin ||
    /^[/\\]/.test(value) ||
    value.split(/[/\\]/).includes("..")
  ) {
    fail(`${configName}: the address for "${name}" must be a path inside the site, like "join/".`);
  }
  return value;
}

// Every address the pages can link to. An empty one is a page that does not exist yet.
const addresses = {
  download: address("download", button.href),
  group: address("group", config.join?.group),
  invitation: address("invitation", config.join?.invitation),
  app: address("app", config.phase === "release" ? config.download.release.href : config.join?.app),
  privacy: address("privacy", config.links?.privacy),
  contact: address("contact", config.links?.contact),
};
const isInsideSite = (value) => !/^[a-z][a-z0-9+.-]*:/i.test(value);

// ---- Templates ------------------------------------------------------------------------

const escape = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** Renders one page. `root` is the relative path from the page to the site root. */
function render(file, root, missing) {
  let html = readFileSync(join(SRC, file), "utf8");
  html = html.replace(/<!-- include:([\w-]+) -->/g, (_, name) =>
    readFileSync(join(SRC, "partials", `${name}.html`), "utf8").trim(),
  );
  const flags = { note: Boolean(button.note.trim()) };
  html = html.replace(/<!-- if:(\w+) -->([\s\S]*?)<!-- \/if:\1 -->/g, (_, flag, body) =>
    flags[flag] ? body : "",
  );
  const texts = { root, "download.label": button.label, "download.note": button.note };
  html = html.replace(/\{\{(url\.)?([\w.]+)\}\}/g, (_, isUrl, key) => {
    if (!isUrl) {
      if (!(key in texts)) fail(`${file}: unknown placeholder {{${key}}}.`);
      return escape(texts[key]);
    }
    if (!(key in addresses)) fail(`${file}: unknown address {{url.${key}}}.`);
    const value = addresses[key];
    if (!value) {
      missing.add(key);
      return `#missing-${key}`;
    }
    // Paths inside the site are relative to its root, so the pages work in any folder.
    return escape(isInsideSite(value) ? root + value : value);
  });
  return html;
}

// ---- Checks on the sources ------------------------------------------------------------

/** Raw colours belong in css/tokens.css only, as in the app (scripts/check-tokens.mjs). */
function checkColours() {
  const allowed = new Set(["css/tokens.css", "favicon.svg"]);
  const problems = [];
  for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(css|html|svg)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(SRC, path).split(sep).join("/");
    if (allowed.has(name)) continue;
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");
    const found = findRawColours(name, text);
    if (!name.endsWith(".css")) {
      // Markup: colour attributes and style attributes are checked as CSS declarations.
      lines.forEach((line, index) => {
        const declarations = [
          ...[...line.matchAll(/\s(fill|stroke|stop-color|flood-color|color)="([^"]*)"/g)].map(
            (m) => `${m[1]}: ${m[2]};`,
          ),
          ...[...line.matchAll(/\sstyle="([^"]*)"/g)].map((m) => `${m[1]};`),
        ];
        for (const declaration of declarations) {
          for (const { value } of findRawColours("attribute.css", `x{${declaration}}`)) {
            found.push({ line: index + 1, value });
          }
        }
      });
    }
    for (const { line, value } of found) {
      const source = lines[line - 1] ?? "";
      // Exceptions: the browser's theme colour, read before any CSS; transparent black shadows.
      if (source.includes('name="theme-color"')) continue;
      if (/^rgb\($/.test(value) && /rgb\(0 0 0 \/ \d+%\)/.test(source)) continue;
      problems.push(`site/src/${name}:${line}  ${value}`);
    }
  }
  if (problems.length > 0) {
    fail(`raw colour values outside site/src/css/tokens.css:\n  ${problems.join("\n  ")}`);
  }
}

/** The site's tokens are a copy of the app's; say so when they drift apart. */
function checkTokenCopy() {
  const app = join(SITE, "..", "src", "design", "tokens.css");
  if (!existsSync(app)) return;
  const copy = readFileSync(join(SRC, "css", "tokens.css"), "utf8").replace(
    /^\/\*[\s\S]*?\*\/\n/,
    "",
  );
  if (copy !== readFileSync(app, "utf8")) {
    console.warn("site: site/src/css/tokens.css differs from src/design/tokens.css (the app).");
  }
}

// ---- Build ----------------------------------------------------------------------------

checkColours();
checkTokenCopy();

const missing = new Set();
const home = render("index.html", "", missing);
// After the release the Join the test page only sends visitors to the home page.
const joinPage = render(
  config.phase === "test" ? "join/index.html" : "join/moved.html",
  "../",
  missing,
);
if (missing.size > 0) {
  const list = [...missing].join(", ");
  // Checked before the output is touched, so a refused build leaves the last one in place.
  if (publish) fail(`not ready to publish: no address yet for ${list} (${configName}).`);
  console.warn(`site: draft build; no address yet for ${list}.`);
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, "join"), { recursive: true });
for (const folder of ["css", "fonts", "img"]) {
  cpSync(join(SRC, folder), join(DIST, folder), { recursive: true });
}
cpSync(join(SRC, "favicon.svg"), join(DIST, "favicon.svg"));
writeFileSync(join(DIST, "index.html"), home);
writeFileSync(join(DIST, "join", "index.html"), joinPage);

console.log(`site: built ${relative(process.cwd(), DIST) || "."} (phase "${config.phase}").`);

// ---- Preview server (local only) ------------------------------------------------------

if (serveAt) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  createServer((request, response) => {
    let url;
    let path;
    try {
      // Prefixed, not resolved: "//x" must stay a path on this server, not another host.
      url = new URL(`http://localhost${request.url ?? "/"}`);
      path = decodeURIComponent(url.pathname);
    } catch {
      response.writeHead(400).end("Bad request");
      return;
    }
    let file = resolve(DIST, `.${path}`);
    if (file !== DIST && !file.startsWith(DIST + sep)) {
      response.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith("/")) {
        // Built from the folder's place in the output, so it always stays on this server.
        const inside = relative(DIST, file).split(sep).map(encodeURIComponent).join("/");
        response.writeHead(301, { Location: `/${inside}/${url.search}` }).end();
        return;
      }
      file = join(file, "index.html");
    }
    if (!existsSync(file)) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(file));
  }).listen(serveAt, "127.0.0.1", () => console.log(`site: http://localhost:${serveAt}/`));
}
