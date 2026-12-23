# WattFrame

## Commands

| Step  | Command                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| setup | `npm ci` · `npx playwright install chromium`                                                                                                            |
| check | `npm run check && npm run size && npm run e2e && npm run engine:test && npm run android -- --no-install`                                                |
| run   | `npm run dev` (http://localhost:5173)                                                                                                                   |
| clean | `rm -rf dist test-results playwright-report site/dist site/tests/dist android/build android/app/build engine/android/build engine/core/build build.log` |

`engine:test` and `android` need JDK 21 and, for the APK, the Android SDK.

Website: `node site/build.mjs && npx playwright test -c site/playwright.config.ts`.
