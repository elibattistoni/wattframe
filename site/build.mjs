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
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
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
const DEFAULT_DIST = join(SITE, "dist");
const DIST = resolve(option("--out") ?? DEFAULT_DIST);
// Written into every output folder other than the default, so a later build knows it may replace it.
const MARKER = ".wattframe-site-build";
const configName = relative(process.cwd(), CONFIG).startsWith("..")
  ? CONFIG
  : relative(process.cwd(), CONFIG);

const fail = (message) => {
  console.error(`site: ${message}`);
  process.exit(1);
};

// ---- Output folder -------------------------------------------------------------------

// What the build writes at the top of the output folder. Finder's .DS_Store is tolerated.
const GENERATED = new Set([
  "index.html",
  "join",
  "privacy",
  "contact",
  "css",
  "fonts",
  "img",
  "favicon.svg",
  MARKER,
]);
const TOLERATED = new Set([".DS_Store"]);

/** A folder's or file's identity on disk (device and inode), following links; undefined if absent. */
function identity(path) {
  try {
    const { dev, ino } = statSync(path);
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/**
 * The identities of a path and of every folder above it, links resolved. Comparing identities
 * instead of path text also catches symbolic links and upper/lower-case variants of a path.
 */
function lineage(path) {
  const ids = new Set();
  let current = resolve(path);
  for (;;) {
    const id = identity(current);
    if (id) ids.add(id);
    const parent = dirname(current);
    if (parent === current) return ids;
    current = parent;
  }
}

/**
 * The build empties the output folder, so it refuses any folder it might not own: one that is
 * or holds the repository, site/, the sources, the settings, the working folder or the home
 * folder; one inside the sources; a link; and an existing folder holding anything this build
 * does not write (or, for --out, a non-empty folder without its marker). Applies to site/dist
 * too. Runs before the settings are read and again right before the folder is emptied.
 */
function checkOutputFolder() {
  const label = DIST === DEFAULT_DIST ? "site/dist" : `--out ${DIST}`;
  const own = identity(DIST);
  const kept = [resolve(SITE, ".."), SITE, SRC, CONFIG, process.cwd(), homedir()];
  if (own && kept.some((path) => lineage(path).has(own))) {
    fail(`${label}: refused, it is or holds the repository, the sources or the settings.`);
  }
  if (lineage(DIST).has(identity(SRC))) fail(`${label}: refused, it is inside the sources.`);
  if (!existsSync(DIST)) return;
  if (lstatSync(DIST).isSymbolicLink()) fail(`${label}: refused, it is a symbolic link.`);
  if (!statSync(DIST).isDirectory()) fail(`${label}: refused, it is a file.`);
  const entries = readdirSync(DIST).filter((name) => !TOLERATED.has(name));
  const foreign = entries.filter((name) => !GENERATED.has(name));
  if (foreign.length > 0) {
    fail(`${label}: refused, it holds ${foreign.join(", ")}, which this build does not write.`);
  }
  if (DIST !== DEFAULT_DIST && entries.length > 0 && !entries.includes(MARKER)) {
    fail(`${label}: refused, the folder has content this build did not write.`);
  }
}
checkOutputFolder();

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

// Paths inside the site are checked as if the site lived in a subfolder, so a path that climbs
// out of it (also when written as %2e%2e) is caught even though wattframe.app serves it at "/".
const SITE_BASE = new URL("https://site.invalid/a/site/");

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
    inside.origin !== SITE_BASE.origin ||
    !inside.pathname.startsWith(SITE_BASE.pathname) ||
    /^[/\\]/.test(value) ||
    value.split(/[/\\]/).includes("..")
  ) {
    fail(`${configName}: the address for "${name}" must be a path inside the site, like "join/".`);
  }
  return value;
}

/** The contact address shown on the Contact and Privacy pages, or "" when it is missing. */
function emailAddress(raw) {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") fail(`${configName}: "email" must be text.`);
  const value = raw.trim();
  // A plain address only: it is shown as text and becomes a mailto: link.
  // No empty part between dots, and no domain part that starts or ends with a hyphen.
  const local = /[\w+-]+(\.[\w+-]+)*/.source;
  const label = /[a-z0-9]([a-z0-9-]*[a-z0-9])?/.source;
  if (value && !new RegExp(`^${local}@${label}(\\.${label})+$`, "i").test(value)) {
    fail(`${configName}: "email" must be a plain email address, like name@example.com.`);
  }
  return value;
}
const email = emailAddress(config.email);

// Every address the pages can link to. An empty one is a page that does not exist yet.
const addresses = {
  download: address("download", button.href),
  group: address("group", config.join?.group),
  invitation: address("invitation", config.join?.invitation),
  app: address("app", config.phase === "release" ? config.download.release.href : config.join?.app),
  privacy: address("privacy", config.links?.privacy),
  contact: address("contact", config.links?.contact),
  email: email && `mailto:${email}`,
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
  const texts = {
    root,
    email: email || "[address not set yet]",
    "download.label": button.label,
    "download.note": button.note,
  };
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
    // Exception: transparent black for shadows. Only that value is blanked, so other colours on
    // the same line are still found; the blanks keep every position the same.
    const text = readFileSync(path, "utf8").replace(/rgb\(0 0 0 \/ \d+%\)/g, (shadow) =>
      " ".repeat(shadow.length),
    );
    const lines = text.split("\n");
    const found = findRawColours(name, text);
    if (!name.endsWith(".css")) {
      // Markup: colour attributes and style attributes are checked as CSS declarations.
      lines.forEach((line, index) => {
        const declarations = [
          ...[
            ...line.matchAll(/\s(fill|stroke|stop-color|flood-color|color)\s*=\s*(["'])(.*?)\2/g),
          ].map((m) => `${m[1]}: ${m[3]};`),
          ...[...line.matchAll(/\sstyle\s*=\s*(["'])(.*?)\1/g)].map((m) => `${m[2]};`),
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
      // Exception: the browser's theme colour, read before any CSS.
      if (source.includes('name="theme-color"')) continue;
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

// Each page: where it is written, and the source it comes from.
const sources = {
  "index.html": "index.html",
  // After the release the Join the test page only sends visitors to the home page.
  "join/index.html": config.phase === "test" ? "join/index.html" : "join/moved.html",
  "privacy/index.html": "privacy/index.html",
  "contact/index.html": "contact/index.html",
};
const missing = new Set();
const pages = Object.entries(sources).map(([target, source]) => ({
  target,
  html: render(source, target.includes("/") ? "../" : "", missing),
}));
if (missing.size > 0) {
  const list = [...missing].join(", ");
  // Checked before the output is touched, so a refused build leaves the last one in place.
  if (publish) fail(`not ready to publish: no address yet for ${list} (${configName}).`);
  console.warn(`site: draft build; no address yet for ${list}.`);
  // A draft may be online (to test the hosting), but search engines should not list it.
  const noindex = '    <meta name="robots" content="noindex" />\n  </head>';
  for (const page of pages) page.html = page.html.replace("  </head>", noindex);
}

checkOutputFolder(); // Again: the folder may have changed while the pages were rendered.
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
for (const folder of ["css", "fonts", "img"]) {
  cpSync(join(SRC, folder), join(DIST, folder), { recursive: true });
}
cpSync(join(SRC, "favicon.svg"), join(DIST, "favicon.svg"));
for (const { target, html } of pages) {
  mkdirSync(dirname(join(DIST, target)), { recursive: true });
  writeFileSync(join(DIST, target), html);
}
if (DIST !== DEFAULT_DIST) writeFileSync(join(DIST, MARKER), "");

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
        const folder = inside ? `/${inside}/` : "/";
        response.writeHead(301, { Location: `${folder}${url.search}` }).end();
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
