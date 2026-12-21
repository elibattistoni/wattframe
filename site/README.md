# Product page

The website of wattframe.app: one product page, a small "Join the test" page, and the Privacy and
Contact pages. Static HTML and
CSS, no packages, no scripts in the pages, nothing loaded from another site. It is not part of the
app and nothing here is bundled into it.

Design: board B2 of the design canvas (desktop 1440 px, mobile 390 px, the download button in two
phases, the Join the test page). Decisions are in the Notion task "Product page: implement design
B2 (Android first)".

## Commands

Run from the repository root (Node.js only; the browser checks use the app's installed
Playwright):

| Command                                            | What it does                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `node site/build.mjs`                              | Draft build into `site/dist/`; missing addresses become `#missing-…` links |
| `node site/build.mjs --serve 4310`                 | Draft build, then a preview at http://localhost:4310/                      |
| `node site/build.mjs --publish`                    | Build for going online: refused while any address is missing               |
| `npx playwright test -c site/playwright.config.ts` | Browser checks of both phases (ports 4311 and 4312)                        |

The app uses ports 5173 and 4173; the site uses 4310 (preview), 4311 and 4312 (checks).
`--config <file>` and `--out <folder>` build from another settings file into another folder (the
checks use them). The build empties the output folder first, so it refuses (for `site/dist` too) a folder that is or
holds the repository, `site/`, the sources, the settings, the working folder or the home folder; a
folder inside the sources; a symbolic link; and a folder holding anything at its top level that the
build does not write (e.g. a `CNAME` added by hand). It compares folders by their identity on disk,
so links and upper/lower-case variants of a path are caught. A non-empty `--out` folder also needs
the `.wattframe-site-build` marker the build leaves in it.

## The download button: one setting

`site/config.json` holds everything that changes between the closed test and the release:

- `phase`: `"test"` during the Google Play closed test, `"release"` after the public release.
- `download.test` / `download.release`: the button label, the line under it and its address.
  During the test the button opens the Join the test page (`join/`); after the release it opens
  the app on Google Play, the line under it disappears, and `join/` only sends visitors to the
  home page.
- `join`: the three addresses of the Join the test page (the Google Group, the Google Play
  invitation, the app on Google Play).
- `links`: the Privacy and Contact pages of the footer.
- `email`: the contact address shown on those two pages, as a plain address (not a `mailto:`
  link). While it is empty the pages say "[address not set yet]" and `--publish` refuses.

Addresses are `https:` or `mailto:` links, or paths inside the site without a leading `/` or `..`
(e.g. `privacy/`), so the pages work in any folder; encoded forms such as `%2e%2e` are caught
too. The build reads each one as a browser would and
refuses anything else, including spaces and control characters. An empty address (or only spaces)
is a page that does not exist yet: the draft build links it to `#missing-…` and says which are
missing; `--publish` refuses to build and leaves the output folder as it was.

## Files

| Path                  | What it holds                                                                  |
| --------------------- | ------------------------------------------------------------------------------ |
| `src/index.html`      | The product page                                                               |
| `src/join/index.html` | The Join the test page; `src/join/moved.html` replaces it after the release    |
| `src/privacy/`        | The privacy policy, for the website and the app (Google Play links to it)      |
| `src/contact/`        | The Contact page                                                               |
| `src/partials/`       | Parts used by the pages (head, logo, download button, footer) and the graphics |
| `src/css/tokens.css`  | A copy of the app's `src/design/tokens.css` (see below)                        |
| `src/css/site.css`    | The page's styles                                                              |
| `src/fonts/`          | Inter and Space Grotesk, Latin subset, with their licences (SIL OFL 1.1)       |
| `src/img/`            | The Builder and Ride screens shown in the phone frames                         |
| `tests/site.spec.ts`  | Browser checks, run once per phase                                             |
| `tests/fixtures/`     | Sample settings for the checks, one per phase, with example.com addresses      |

Placeholders in the pages: `{{url.<name>}}` for an address, `{{download.label}}` and
`{{download.note}}` for the button, `{{root}}` for the path to the site root,
`<!-- include:<partial> -->` and `<!-- if:note -->…<!-- /if:note -->`.

## Rules

- **Colours only from `src/css/tokens.css`**, as in the app. The build fails on a raw colour
  anywhere else in `src/`: hex, colour functions and named colours, in CSS and in the colour and
  style attributes of the HTML and SVG. It uses the app's `scripts/raw-colours.mjs` (read only), so
  `.github/workflows/site.yml` also runs when that file changes; the exceptions are the browser's theme colour, transparent black for
  shadows, and `favicon.svg` (the logo, in the zone colours). Graphics use classes such as
  `f-z3` (fill) and `s-edge` (stroke). The phone frame uses `--color-bar` instead of the board's
  pure black.
- **Tokens are a copy**, so the site never imports from the app. The build warns when the copy
  differs from `src/design/tokens.css`; copy the file again (keep the header comment).
- **Nothing from another origin.** The pages set a Content-Security-Policy that allows only the
  site's own styles, fonts and images, and no scripts. The browser checks fail on any request to
  another origin. Keep it that way: no font service, no trackers.
- **Draft texts.** Every text of the product and Join pages comes from the board and is a draft
  until the owner approves it. The Contact text was approved by the owner on 2026-12-08; the
  Privacy text, revised after two reviews (PR 34), on 2026-12-09. Still open on the Privacy page:
  the transfer safeguard for Namecheap's email forwarding (Notion task "Privacy page: name the
  transfer safeguard for Namecheap email forwarding").
- **Keep the privacy policy true.** It describes what the app and the website do with data and
  makes promises (the testers group is deleted after the test, messages within 12 months). Update
  the page, and its "last updated" date, before the app or the website handles data differently,
  for example when the app reads a real trainer or heart-rate monitor over Bluetooth instead of
  the simulated ones, or sends anything off the phone. Check it against `docs/architecture.md`
  ("Storage", "Recorded rides", "Security and privacy") and the Android manifest.

## Layout between 390 and 1440 px

The board draws only 390 and 1440 px. The breakpoints chosen during the build:

- **Below 720 px:** the mobile board. The zone ladder shows only Z1 to Z6.
- **720 to 1099 px:** page navigation in the top bar; zone names on the ladder; the description
  and the buttons sit side by side under the profile; text and pictures side by side; the zone
  tiles and the review card go below their text.
- **1100 px and wider:** the desktop board. The hero fills the window below the top bar (at most
  764 px, as drawn), and the power number shrinks on short windows (between 96 and 260 px), so
  the workout profile stays on the first screen. Content is at most 1280 px wide.

## The checks

`tests/site.spec.ts` never reads `config.json`: the pages are built from `tests/fixtures/` into
`tests/dist/` (ignored by git), one build per phase, so the checks keep passing whatever the real
settings say. Phase-specific checks skip the other phase. The build-script checks run `build.mjs`
in a temporary folder. The workflow also builds the real `config.json`.

## How the pictures were made

`src/img/builder.webp` and `src/img/ride.webp` are the canvas boards `BuilderScreen` (stage
"full") and `RidePlanned` (state "riding"), rendered at 390 × 844 with the site's fonts in
Chromium at twice the pixel density and saved as WebP. They are decorative (hidden from screen
readers): the text next to them says the same. When the app runs, they can be replaced with
screenshots of the real app at the same size.

## Going online

`.github/workflows/deploy-site.yml` publishes the page to GitHub Pages at https://wattframe.app
only when someone starts it. Merging to `main` publishes nothing, so a merged change to `site/`
is not online until the workflow has run. Pull requests never publish;
`.github/workflows/site.yml` checks them.

To deploy what is on `main`, use **Run workflow** on the "Deploy site" workflow in the Actions
tab, or run:

```sh
gh workflow run deploy-site.yml
gh run list --workflow deploy-site.yml --limit 1   # the run and its result
```

- **GitHub setup** (repository settings, done by the owner): Pages source "GitHub Actions";
  custom domain `wattframe.app`, verified for the account, HTTPS enforced; the `github-pages`
  environment deploys only from `main`.
- **DNS at Namecheap:** four `A` records for `wattframe.app` to GitHub Pages' addresses
  (185.199.108.153 to 185.199.111.153) and a `CNAME` for `www` to `elibattistoni.github.io`,
  which GitHub redirects to `wattframe.app`.
- **Email at Namecheap:** `hello@wattframe.app` only receives: Mail Settings "Email Forwarding"
  with one forwarder, no catch-all. Records that stop others from sending as the domain: `TXT @`
  `v=spf1 include:spf.efwd.registrar-servers.com -all` (Namecheap may rewrite it when Mail
  Settings change) and `TXT _dmarc` `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s`. Sending as
  the domain needs these changed first.
- **Certificates:** two `CAA` records allow only Let's Encrypt (`0 issue "letsencrypt.org"`),
  which GitHub Pages uses, and no wildcard certificates (`0 issuewild ";"`).
- **Draft for now:** while addresses are missing the workflow deploys a draft build, so the
  missing links go to `#missing-…` and the pages carry `noindex` so search engines do not list
  them. Once every address in `config.json` exists, change the build step to
  `node site/build.mjs --publish`, which refuses to go online while one is missing.
- **Before the real launch:** the texts approved.
