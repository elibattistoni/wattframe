// Builds the product page from src/ into dist/. No packages: Node.js only.
//
//   node site/build.mjs              draft build: empty addresses become "#missing-…" links
//   node site/build.mjs --publish    fails while any address the pages use is empty
//   node site/build.mjs --serve 4310 draft build, then serves dist/ on that port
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

const SITE = dirname(fileURLToPath(import.meta.url));
const SRC = join(SITE, "src");
const DIST = join(SITE, "dist");
const args = process.argv.slice(2);
const publish = args.includes("--publish");
const serveAt = args.includes("--serve") ? Number(args[args.indexOf("--serve") + 1]) : 0;

const fail = (message) => {
  console.error(`site: ${message}`);
  process.exit(1);
};

// ---- Settings -------------------------------------------------------------------------

const config = JSON.parse(readFileSync(join(SITE, "config.json"), "utf8"));
if (!["test", "release"].includes(config.phase)) {
  fail(`config.json: "phase" must be "test" or "release", not "${config.phase}".`);
}
const button = config.download[config.phase];

// Every address the pages can link to. An empty one is a page that does not exist yet.
const addresses = {
  download: button.href,
  group: config.join.group,
  invitation: config.join.invitation,
  app: config.phase === "release" ? config.download.release.href : config.join.app,
  privacy: config.links.privacy,
  contact: config.links.contact,
};
for (const [name, value] of Object.entries(addresses)) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^(https|mailto):/i.test(value)) {
    fail(`config.json: the address for "${name}" must start with https: or mailto:.`);
  }
}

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
  const flags = { note: Boolean(button.note) };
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
    // Addresses inside the site are relative to its root, so the pages work in any folder.
    return escape(/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(value) ? value : root + value);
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
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, index) => {
        // Exceptions: the browser's theme colour, read before any CSS; transparent black shadows.
        if (line.includes('name="theme-color"')) return;
        const clean = line.replace(/rgb\(0 0 0 \/ \d+%\)/g, "");
        const found = clean.match(/#[0-9a-f]{3,8}\b|\b(rgb|hsl)a?\(/i);
        if (found) problems.push(`site/src/${name}:${index + 1}  ${found[0]}`);
      });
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
  // Checked before dist/ is touched, so a refused build leaves the last one in place.
  if (publish) fail(`not ready to publish: no address yet for ${list} (site/config.json).`);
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

// ---- Preview server -------------------------------------------------------------------

if (serveAt) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    let file = resolve(DIST, `.${path}`);
    if (file !== DIST && !file.startsWith(DIST + sep)) {
      response.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith("/")) {
        response.writeHead(301, { Location: `${path}/` }).end();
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
