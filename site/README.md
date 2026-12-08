# Product page

The website of wattframe.app: one product page and a small "Join the test" page. Static HTML and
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
| `npx playwright test -c site/playwright.config.ts` | Browser checks (port 4311)                                                 |

The app uses ports 5173 and 4173; the site uses 4310 (preview) and 4311 (checks).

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

Addresses are `https:` or `mailto:` links, or paths inside the site. An empty address is a page
that does not exist yet: the draft build links it to `#missing-…` and says which are missing;
`--publish` refuses to build.

## Files

| Path                  | What it holds                                                                   |
| --------------------- | ------------------------------------------------------------------------------- |
| `src/index.html`      | The product page                                                                |
| `src/join/index.html` | The Join the test page; `src/join/moved.html` replaces it after the release     |
| `src/partials/`       | Parts used by both pages (head, logo, download button, footer) and the graphics |
| `src/css/tokens.css`  | A copy of the app's `src/design/tokens.css` (see below)                         |
| `src/css/site.css`    | The page's styles                                                               |
| `src/fonts/`          | Inter and Space Grotesk, Latin subset, with their licences (SIL OFL 1.1)        |
| `src/img/`            | The Builder and Ride screens shown in the phone frames                          |
| `tests/site.spec.ts`  | Browser checks                                                                  |

Placeholders in the pages: `{{url.<name>}}` for an address, `{{download.label}}` and
`{{download.note}}` for the button, `{{root}}` for the path to the site root,
`<!-- include:<partial> -->` and `<!-- if:note -->…<!-- /if:note -->`.

## Rules

- **Colours only from `src/css/tokens.css`**, as in the app. The build fails on a raw colour
  anywhere else in `src/`; the exceptions are the browser's theme colour, transparent black for
  shadows, and `favicon.svg` (the logo, in the zone colours). Graphics use classes such as
  `f-z3` (fill) and `s-edge` (stroke). The phone frame uses `--color-bar` instead of the board's
  pure black.
- **Tokens are a copy**, so the site never imports from the app. The build warns when the copy
  differs from `src/design/tokens.css`; copy the file again (keep the header comment).
- **Nothing from another origin.** The pages set a Content-Security-Policy that allows only the
  site's own styles, fonts and images, and no scripts. The browser checks fail on any request to
  another origin. Keep it that way: no font service, no trackers.
- **Draft texts.** Every text comes from the board and is a draft until the owner approves it.

## Layout between 390 and 1440 px

The board draws only 390 and 1440 px. The breakpoints chosen during the build:

- **Below 720 px:** the mobile board. The zone ladder shows only Z1 to Z6.
- **720 to 1099 px:** page navigation in the top bar; zone names on the ladder; the description
  and the buttons sit side by side under the profile; text and pictures side by side; the zone
  tiles and the review card go below their text.
- **1100 px and wider:** the desktop board. The hero fills the window below the top bar (at most
  764 px, as drawn), and the power number shrinks on short windows (between 96 and 260 px), so
  the workout profile stays on the first screen. Content is at most 1280 px wide.

## How the pictures were made

`src/img/builder.webp` and `src/img/ride.webp` are the canvas boards `BuilderScreen` (stage
"full") and `RidePlanned` (state "riding"), rendered at 390 × 844 with the site's fonts in
Chromium at twice the pixel density and saved as WebP. They are decorative (hidden from screen
readers): the text next to them says the same. When the app runs, they can be replaced with
screenshots of the real app at the same size.

## Going online (not set up yet)

Hosting is GitHub Pages, published by a GitHub Actions workflow, with wattframe.app pointed to
it (.app addresses work only over HTTPS; GitHub Pages provides the certificate). The workflow
that publishes and the domain are later steps that need the owner's go. Before
that, every address in `config.json` must exist, the texts must be approved, and the Privacy
page must say that GitHub records visitors' IP addresses. `.github/workflows/site.yml` only builds
and checks the page.
