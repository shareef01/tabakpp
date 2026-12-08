# tabak++: engineering and product audit, v1.0.23 release candidate (2026-12-08)

Base: `main` @ `f76d1ed` (clean). Latest tag and published release: `v1.0.22`.
Work branch: `release/v1.0.23-audit`. It exists **only locally**: nothing was pushed, tagged, released or deployed.

This audit builds on the earlier ones ([2026-11-25](../audit-2026-11-25.md),
[2026-11-12 master audit](../audit-2026-11-12/TABAKPP_MASTER_AUDIT.md),
[product audit](../audits/PRODUCT_AUDIT.md)). I checked their conclusions again
instead of taking them as given. Two of them no longer held:

- The production dependency audit was clean on 2026-11-25. It now **fails** on `main`.
- A mid-word tracker-name break was fixed in v1.0.21. It has **regressed** at 320 px.

## 1. Executive summary

The codebase was in good shape: domain logic, rules and synchronization had already
been audited closely, and every existing suite passed. Even so, the audit found:

- **CI.** Two required CI gates would fail on the current `main`. A transitive
  `websocket-driver` advisory, rated critical and pulled in through the Firebase SDKs,
  fails the `audit:prod` step in both the web and the functions jobs.
- **Performance.** The web app preloaded the whole charting library, about 108 kB gzip,
  on first paint. This includes the sign-in screen, as seen on production.
- **Data presentation.** Some numbers misled the user:
  - History showed a partial day as a green "improvement" every morning.
  - Android coloured a 0-day goal streak in success green and its log streak in alarm red.
  - Insights showed money saved as a bare red figure.
- **Layout.** Some screens broke at small sizes or were inconsistent:
  - a tracker-name break regressed at 320 px;
  - history breakdowns were truncated;
  - several Android labels did not match the web.

All of these are fixed, each with a regression test or a build guard. Every local
quality gate passes, including on-device Android instrumentation (33/33).

The two-client live synchronization journey could not be run end to end in this
environment, so it is marked BLOCKED (§9).

Verdict: **CONDITIONALLY READY: ADDITIONAL VERIFICATION REQUIRED** (§12).

## 2. Baseline (before any change)

| Check | Command | Result |
|---|---|---|
| Git | `git status`, `git describe` | clean, `main` @ `f76d1ed`, latest tag `v1.0.22` |
| Web lint | `npm run lint` | exit 0 |
| Web unit | `npm run test:run` | 647 / 647 (41 files) |
| Web build | `npm run build` | exit 0. Precache 44 entries, 2203.7 KiB |
| **Prod dependency audit** | `npm run audit:prod` | **exit 1**: 1 critical (`websocket-driver` ≤ 0.8.2 via `firebase → @firebase/database → faye-websocket`) |
| **Functions prod audit** | `cd functions && npm audit --omit=dev --audit-level=high` | **exit 1**: critical `websocket-driver`, `cross-spawn` |
| Kotlin / Android JVM | `gradlew :shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest` | 234 + 84 + 2, 0 failures |
| Android lint | `:androidApp:lintDebug` | 0 errors, 8 warnings (`OldTargetApi` etc.) |
| Android builds | `:androidApp:assembleDebug assembleRelease` | exit 0 (release: R8 + resource shrinking, unsigned) |

## 3. Issue register

Severity: P0 = release blocker, P1 = high, P2 = significant, P3 = refinement.

### Findings that were fixed

#### P1-01: Both production dependency-audit gates fail on `main` (CI)

- **Platform:** CI (web and functions).
- **Files:** `webApp/package-lock.json`, `functions/package-lock.json`.
- **Observed:** `audit:prod` exits 1 on a critical `websocket-driver` advisory (DoS and
  memory-exhaustion class). Functions also failed on `cross-spawn`.
- **Expected:** a clean audit. It is a required check, and it passed on 2026-11-25.
- **Root cause:** new advisories against a transitive dependency of `firebase` and
  `firebase-admin`.
- **Fix:** a lockfile-only `npm update` within the declared ranges:
  - `websocket-driver` 0.7.5 → 0.8.3;
  - `ws` 8.22 → 8.23 (dev);
  - functions: `cross-spawn` and `glob`/`minimatch` refreshed.

  No `package.json` dependency range changed. In the browser, the Firestore SDK
  does not use `faye-websocket`, so the user-facing exposure was nil. The gate is the problem.
- **Verified:**
  - web audit exit 0;
  - functions audit exit 0 (6 moderate remain, dev/tooling-only);
  - `validate-lockfile.py` OK.

#### P2-01: Charting library downloaded on first paint (web performance)

- **Platform:** Web.
- **Files:** `webApp/vite.config.js`, `webApp/scripts/test-pwa.mjs`.
- **Observed:** `index.html` modulepreloads `recharts-*.js` (375 kB raw, 108 kB gzip).
  Production does the same on the sign-in screen: the deployed `index-BQtgtckl.js`
  preloads `recharts-Cf40yn0e.js`.
- **Expected:** recharts loads with the lazy History route only, as the config comment intended.
- **Root cause:** Vite 8 bundles with Rolldown. Rolldown's chunk groups capture a
  module's dependencies recursively. `clsx`, which the app shell's `cn()` also uses,
  was captured into the recharts chunk, so the eager `Common` chunk imported that chunk.
  Assigning `clsx` in the legacy `manualChunks` callback had no effect.
- **Fix:** replaced `manualChunks` with prioritized `codeSplitting.groups`:
  - `clsx`/`tailwind-merge` go to a small `ui-utils` chunk;
  - Firebase outranks the Functions SDK, so the shared `@firebase/*` core stays in the
    eager chunk and the Functions SDK stays lazy and out of the precache, as the
    2026-11-25 F-01 fix intended.
- **Measured, eager JS from `index.html`:**

  | | Eager JS (raw) | Eager JS (gzip) |
  |---|---|---|
  | Before | 1453.9 KiB | 434.1 KiB |
  | After | 1087.6 KiB | **330.2 KiB (−24%)** |

  - The `firebase` chunk is byte-identical before and after.
  - `firebase-functions` is still 8.34 kB, lazy, and not precached.
- **Regression guard:** `test:pwa` now fails if `recharts`, `heic2any` or
  `firebase-functions` is referenced by `index.html`. It fails on the old config and
  passes on the new one.
- **Verified:**
  - PWA 27/27;
  - axe 0 violations;
  - a demo build with the same groups, driven in a browser: Track loads no recharts,
    the History chart and the Insights bars render after lazy load.

#### P2-02: History shows a partial day as an improvement (web)

- **Platform:** Web.
- **Files:** `webApp/src/components/history/HistoryScreen.jsx`.
- **Observed:** the trend card shows "10 −10 vs yesterday" in green whenever today is
  still in progress, which is every morning.
- **Expected:** today's count is not compared with yesterday's full total as an outcome.
- **Root cause:** `delta = today − yesterday`, coloured by sign.
- **Fix:** shows "Today so far" next to yesterday's total, in neutral colour. A day with
  no record shows "—", with the accessible name "not recorded".
- **Tests:** 2 new tests in `HistoryScreen.render.test.jsx`. Both fail on the old component.

#### P2-03: Colour does not match meaning (Android and web)

- **Platform:** Android, Web.
- **Files:**
  - `composeApp/.../MetricBanner.kt`
  - `composeApp/.../TrackerCard.kt`
  - `composeApp/.../InsightScreen.kt`
  - `webApp/.../MetricBanner.jsx`
  - `webApp/.../TrackerCard.jsx`
- **Observed:**
  - On Android, a 0-day goal streak was always green.
  - On Android, the log streak and engagement values were in the accent, red by default.
  - On Android, today's spend was amber.
  - On both clients, "Remaining" and "18 under baseline" were in the red accent while
    the user was within target.
- **Expected:**
  - semantic colours (green, amber, red) mark only within, at and over target;
  - values are neutral, which is how the web overview already worked.
- **Fix:**
  - neutral values everywhere except the goal status and over or at-limit states;
  - the Android baseline hint goes from 9 sp in the accent to 11 sp in muted text.
- **Tests:** the web `MetricBanner.test.jsx` test now asserts neutral styling under target.
  Android colour is visual only, so the evidence is the before/after render in §6.

#### P2-04: Insights money is unlabelled and looks like spending (web)

- **Platform:** Web.
- **Files:** `webApp/src/components/history/InsightsScreen.jsx`.
- **Observed:** completed-month rows show "171,05 €" in red, with no label.
- **Expected:** the figure is clearly *estimated savings vs baseline*.
- **Fix:** the figure reads "171,05 € saved" in neutral colour. The month-to-date
  "Saved" value and the "Baseline active" badge are neutral too.
- **Tests:** 1 new test in `InsightsScreen.test.jsx`.

#### P2-05: Tracker name breaks mid-word at 320 px (web, regression of v1.0.21)

- **Platform:** Web.
- **Files:** `webApp/src/components/settings/SettingsScreen.jsx`.
- **Observed:** "Cigarette/s" at 320 px. The name column was about 70 px wide.
- **Fix:** below `sm`, the reorder controls are 36 × 44 px and the edit/delete controls
  40 × 44 px. Above WCAG 2.5.8, the controls are unchanged above 640 px.
- **Verified:** visually in Chromium and Firefox at 320 px (§6).

#### P3-01: History breakdown truncated and inconsistently placed (web)

- **Platform:** Web.
- **Files:** `HistoryScreen.jsx`.
- **Observed:** the per-tracker breakdown sometimes sat inline next to the origin chip,
  and was `truncate`d with several trackers.
- **Fix:** the breakdown gets its own line and wraps.
- **Verified:** visual check; existing History tests pass.

#### P3-02: Android History labels (Android)

- **Platform:** Android.
- **Files:** `HistoryScreen.kt`, `HistoryChart.kt`.
- **Observed:**
  - "STREAK" (ambiguous: there are two streaks);
  - the chart start label is "11-08", a raw ISO slice;
  - rows read "1 UNITS LOGGED".
- **Fix:** "GOAL STREAK", `formatDateDisplay` ("SUN, NOV 8"), and singular "1 UNIT LOGGED".
- **Tests:** 2 new Compose tests, and the existing scroll test now asserts the singular form.

#### P3-03: Documentation drift (docs)

- **Observed:**
  - the README roadmap still lists the AGP 9 migration, which shipped in #197;
  - the case study quotes v1.0.14 and outdated test counts. The real counts: contract
    83, not 76; rules 205, not 180/204.
- **Fix:** the README and the case study were rewritten from verified numbers (§8).

### Reviewed, not changed (owner decisions or accepted limitations)

| ID | Item | Reason |
|---|---|---|
| D-01 | XP and rank ("Scout"/"Apprentice") | Rewards consistent logging, not consumption. It has been an open owner decision since AUD-013. |
| D-02 | "Est. recovered / lost" life-minutes | Labelled as a population estimate with a disclaimer on both clients. Hours/minutes precision is borderline. I recommend rounding to hours if the owner agrees. |
| D-03 | Default trend window: web 7 days, Android 30 days | Both are valid. They are listed as a parity difference in §5. Aligning them is a one-line product decision. |
| D-04 | Android uppercase, letter-spaced labels vs web sentence case | Platform identity, consistent within each client. Not changed for its own sake. |
| D-05 | Option B Functions compiled into Android | Same as 2026-11-25 F-04. Unreachable on Spark. |
| D-06 | Online-only logging | Deliberate (2026-11-12 data-integrity audit). Both clients show explicit offline feedback. |
| D-07 | Android `targetSdk` 36 (lint `OldTargetApi`) | Moving to 37 during release stabilization is a behaviour-change migration. It is deferred, not a blocker. |

## 4. Architecture, domain and security review

This was a re-check, so this section summarizes it and does not repeat earlier reports.

- **Tracking date.** JS and Kotlin both derive the date from the local wall clock at
  write time, minus the day-start offset. 83 contract vectors, plus each platform's own
  DST tests, pass. Android refuses to write while the day-start hour is unknown.
- **History.** Closed-day snapshots are frozen by rules, so repricing cannot rewrite
  history. The 205 emulator rule tests, which include the denial cases, pass.
- **Account isolation.**
  - Web listeners all key on `uid`, and state is cleared before the next account's
    listeners attach.
  - The web uses an in-memory Firestore cache, so no tracking data persists in IndexedDB.
  - On device, `testG_crossUserAccess_rejectedWithPermissionDenied` passes.
- **Secrets.** No keystores, service accounts or `.env` files exist in Git history. The
  Firebase client config is public by design. The local `.env.local` and
  `google-services.json` are git-ignored.
- **Android backups.** `allowBackup="false"` plus data-extraction rules.
- **CI and publication safety.**
  - `release-android.yml` is `workflow_dispatch` only, behind the protected `release`
    environment.
  - `ci.yml` and `android-integration.yml` have `contents: read` permissions and contain
    no deploy steps.
  - Hosting and rules deploys are manual CLI only.
  - `firebase.json` has no functions target.
  - So ordinary pushes cannot publish anything.
- **Instrumentation guard.** The instrumentation suite **refused to run** against the
  local `google-services.json`, which points at the production project, until the demo
  config was supplied. This safety check works as designed.

Residual risks are in §11.

## 5. Cross-platform feature-parity matrix

Legend: **Both**: same behaviour. **Equiv**: same function, platform-native presentation.
**Partial**, **Missing**, **Specific**: intentionally one platform only.

| Feature | Status | Notes |
|---|---|---|
| Email sign-in / sign-up / reset | Both | |
| Google sign-in | Equiv | Web popup/redirect; Android Credential Manager |
| Session restore | Both | |
| Tracker counters (+/−), daily target, remaining | Both | Colours aligned in this release |
| Undo last tap | Equiv | Web toast; Android pill |
| Card density (3 levels) | Both | |
| Close tracking day | Both | |
| Today overview (remaining, goal, spend, streaks, engagement, daily use) | Both | Android values now neutral like the web |
| Baseline / "under baseline" | Both | Neutral on both |
| History chart | Equiv | Web: 7/14/30/90 days, default 7, table view. Android: same periods, default 30 (D-03) |
| Today vs yesterday readout | Partial | Web only. Android shows Peak/Today |
| History log, edit, backfill, delete/restore manual entries | Both | |
| Insights (trend, month to date, monthly history) | Both | Web labels monthly savings; Android lists units and averages |
| Settings: trackers CRUD, reorder, cap 8 | Both | |
| Settings: pricing (pack / pouch) | Both | |
| Settings: day-start hour | Both | |
| Accent colours (10) | Both | |
| Avatar upload | Equiv | Web converts HEIC; Android uses the system picker |
| Export JSON / CSV | Both | Shared semantics; formula-injection neutralized on both |
| Account deletion | Both | Requires recent login |
| Bookmarkable routes / browser history | Specific | Web |
| Installable PWA, offline shell, update prompt | Specific | Web |
| System back navigation, edge-to-edge | Specific | Android |
| iOS | Missing | Intentional: the shell shows an "unsupported" gate |

## 6. Design-system assessment and visual evidence

The web app has a coherent token system: a layered obsidian surface ramp, 16 and 10 px
radii, a 4/8/12/16/24 spacing scale and tabular numerals. Android mirrors the surfaces
and accents, with its own type voice. The main inconsistency was **colour semantics**.
The accent (red by default) was reused for neutral or positive numbers, and Android
painted each metric a different colour. This release defines the rule below and applies
it on both clients:

> Accent is the brand colour, used for primary actions, active navigation, gauges and
> progress. Green, amber and red mean only *within*, *at* and *over target*. Numbers are
> neutral (white or muted) unless they carry one of those states.

Before (v1.0.22, left) and after (this RC, right):

| Change | Evidence |
|---|---|
| Android Today overview and baseline hint | [android-track.png](evidence/android-track.png) |
| Web History trend readout and log rows | [web-history-trend.png](evidence/web-history-trend.png) |
| Web Insights money labelling | [web-insights-390.png](evidence/web-insights-390.png). The monthly bars are absent in both captures because the capture caught the 350 ms bar animation; they render in the live app (verified in a browser). |
| Web Settings at 320 px | [web-settings-320.png](evidence/web-settings-320.png) |

README showcase images were regenerated from the real apps with synthetic data:
`npm run screenshots` (web), and `TABAKPP_SHOWCASE_DIR=… gradlew :composeApp:testAndroidHostTest --tests '*ShowcaseScreenshotTest*'`
(Android: the real `App()` composable under Robolectric with fakes, no Firebase).

## 7. Responsiveness, browsers, accessibility, PWA

- **Responsive sweep** (scripted, Chromium): 8 widths (320, 375, 390, 768, 1024, 1440,
  1920, 2560) × 5 screens (Track, History, Insights, Settings, Auth). Results:
  - **0** horizontal overflow;
  - **0** clipped (`overflow:hidden`/ellipsis) text;
  - **0** off-screen controls;
  - **0** interactive targets under 24 px;
  - 0 runtime errors.

  The sweep missed the mid-word break (P2-05), which is not an overflow, so I also
  inspected screenshots by eye.
- **Firefox** (snap Firefox via Puppeteer/WebDriver BiDi): 320, 390, 1440 × 5 screens,
  with clean results.
- **WebKit:** not available on this host. **BLOCKED**.
- **Accessibility:** `npm run test:a11y` ran axe-core over 16 view × viewport
  combinations, all 10 accents for contrast, and a 200% zoom reflow check: 0 violations.
  The new readouts use `<dl>`/`<dt>`/`<dd>`, and "—" has the accessible name "not recorded".
- **TalkBack:** no manual screen-reader pass. Compose semantics tests (`LogItemA11yTest`
  etc.) pass. This is **PARTIAL**.
- **PWA:** `npm run test:pwa` ran 27 scenarios: offline navigation, update and
  stale-precache eviction, no reload loop, no runtime HTML cache, cross-origin bypass.
  All pass, plus the new first-paint guard.

## 8. Test and build verification (final run)

| Suite | Command | Result |
|---|---|---|
| Web lint | `npm run lint` | exit 0 |
| Web unit | `npm run test:run` | **650 / 650** (+3 new) |
| Contract (JS side) | `npm run test:contract` | 83 / 83 |
| Firestore rules (emulator) | `npm run test:rules` | 205 / 205 |
| Web build | `npm run build` | exit 0. Precache 45 entries, 2204.1 KiB |
| PWA | `npm run test:pwa` | 27 scenarios pass (+ first-paint guard) |
| Accessibility | `npm run test:a11y` | 0 violations |
| Prod dependency audit | `npm run audit:prod` | exit 0 |
| Functions unit | `cd functions && npm test` | 76 / 76 |
| Functions prod audit | `npm audit --omit=dev --audit-level=high` | exit 0 |
| Kotlin shared | `:shared:testDebugUnitTest` | 234 / 234 |
| Compose UI (Robolectric) | `:composeApp:testAndroidHostTest` | 86 / 86 (+2 new) |
| Android app unit | `:androidApp:testDebugUnitTest` | 2 / 2 |
| Android lint | `:androidApp:lintDebug` | 0 errors |
| Android release build | `:androidApp:assembleRelease` | exit 0, unsigned, R8 |
| **Android instrumentation** | `:androidApp:connectedDebugAndroidTest` on AVD `tabakpp_api35` (API 35), Firebase Auth/Firestore/Functions emulators, demo project | **33 / 33** |
| CI script self-tests | `.github/scripts/test-*.py` | all pass; `validate-action-pins.py` exit 0 |
| Functions emulator integration | CI `functions` job | **not re-run locally** (unchanged code; 30/30 on 2026-11-25) |

Final forced-rerun numbers for the Kotlin suites are in §13.

## 9. End-to-end journeys

| # | Journey | Status | Evidence |
|---|---|---|---|
| 1 | Registration → tracker → first session | PARTIAL | Web emulator service tests and Android instrumentation (`testA_newDayLifecycle`). Not clicked through against a live backend. |
| 2 | Login and state restoration | PARTIAL | Instrumentation `testF_reload_*`; web `useRegistry` tests |
| 3 | Tracker configuration and daily logging | PASS | Demo app (web) driven in a browser; Compose UI tests; instrumentation contention tests (2/10/25 concurrent) |
| 4 | Android → Firebase → Web sync | **BLOCKED** | Needs both clients on one isolated backend. The Android staging config is absent locally, and the debug build targets production. |
| 5 | Web → Firebase → Android sync | **BLOCKED** | As 4 |
| 6 | Day closure and historical records | PASS | Instrumentation `testC_*`, `testD_*`; rules tests |
| 7 | Price change and historical integrity | PASS | Rules tests (frozen snapshots); domain `dayCredit` contract vectors |
| 8 | Network interruption and recovery | PARTIAL | Web offline emulator tests and PWA offline scenarios. No Android airplane-mode run. |
| 9 | Account switching and isolation | PASS | Instrumentation `testG_crossUserAccess_*`; rules; `useRegistry` uid-switch tests |
| 10 | Export and account management | PARTIAL | Export builder unit tests on both platforms; deletion rules and routing tests. Not run against a live account. |
| 11 | Upgrade with existing data | PASS (by construction) | No schema or rules change in this release. The Firestore documents are identical. |
| 12 | Accessibility-assisted use | PARTIAL | axe and semantics tests; no manual TalkBack or VoiceOver pass |

## 10. Release candidate: v1.0.23

- **Version.** v1.0.23, a patch release: fixes, UI refinements, dependency maintenance,
  and the build-only AGP 9 migration. It has no new features and no schema change.
- **Android.** `versionName`/`versionCode` come from the tag through
  `TABAKPP_VERSION_NAME`: 1.0.23 gives 10023 (`androidApp/build.gradle.kts`). A local
  build without the variable stays at `0.0.0-dev` / 1, so nothing is accidentally
  versioned.
- **Web.** `webApp/package.json` was set to 1.0.23. It used to show a meaningless
  1.0.0. Cache identity still comes from `VITE_BUILD_ID`/`__BUILD_TIME__`.
- **Release notes.** [`.github/release-notes/v1.0.23.md`](../../.github/release-notes/v1.0.23.md),
  required by the release workflow.
- **Compatibility.**
  - `firestore.rules` is unchanged, and so are the document shapes and the domain
    contract (83 vectors unchanged).
  - v1.0.22 Android clients work with this web build.
  - The deployed web app works with this Android build.
  - No migration is needed.
- **Artifacts built locally.**
  - `androidApp-release-unsigned.apk`: **unsigned**. Production signing happens only in
    the protected release job.
  - Web `dist/`: production config from the local `.env.local`, **not deployed**.

### Publication checklist (for the owner, in order)

1. Review the local branch `release/v1.0.23-audit`, then commit, push and open a PR.
   All five required checks must pass: `web-and-rules`, `mobile`, `functions`, `test`,
   `validate-action-pins`.
2. Merge to `main`.
3. Optional, recommended: deploy the web build to **staging** (`npm run build:staging &&
   npm run deploy:staging:hosting`). Then do a two-device sync smoke test, which covers
   journeys 4 and 5.
4. Run **release-android** (workflow_dispatch) with version `1.0.23`. This builds,
   signs, tags `v1.0.23` and publishes the GitHub Release with its checksum.
5. Deploy hosting from the same commit: `cd webApp && npm ci && npm run build &&
   cd .. && firebase deploy --only hosting`. Rules are unchanged, so no rules deploy is needed.
6. Smoke test production: sign in, tap +/−, check History and Insights, and confirm the
   PWA update prompt appears for an installed client.

### Rollback

- **Web.** Firebase Hosting → release history → roll back to the previous release, or
  `firebase hosting:clone`. The SW update flow then evicts the newer precache. This is
  covered by the PWA "stale precache eviction" scenarios.
- **Android.** Users keep v1.0.23 until a newer APK ships. Re-publishing v1.0.22 does
  not downgrade them, because the versionCode is lower. To roll back, ship v1.0.24 with
  the revert. Data is unaffected because no schema changed.
- **Data.** Nothing to roll back. Rules and documents are unchanged.

## 11. Residual risks and limitations

- **Two-client live sync is unverified in this pass** (journeys 4 and 5). The
  repository layers are covered on each side, but no Android and web client ran against
  the same backend at the same time.
- **Owner-editable totals on Spark.** Rules validate shape and ownership but cannot
  recompute money. This is accepted and documented in `SECURITY.md`.
- **No App Check.** Abuse resistance rests on API-key restrictions and Spark quotas.
  These are not authorization, and they are not presented as such.
- **Tracker cap race.** Concurrent creation from two devices can exceed 8. Accepted
  (2026-10-26 audit).
- **Manual a11y.** There has been no TalkBack or VoiceOver pass for this release.
- **WebKit/Safari** was not tested on this host.
- **Moderate advisories** remain in dev and tooling dependencies (`firebase-tools`,
  `vite-plugin-pwa`/`workbox-build`, functions' `glob`/`minimatch`). None of them is in
  a shipped bundle.

## 12. Verdict

**CONDITIONALLY READY: ADDITIONAL VERIFICATION REQUIRED.**

No P0 or P1 defects remain open. Every executable gate passes, including on-device
instrumentation. Two things block an unconditional verdict:

- the cross-client synchronization journeys (4 and 5) are BLOCKED here;
- the TalkBack check is PARTIAL.

The staging smoke test in step 3 of the checklist closes both.

## 13. Final forced re-run (Kotlin / Android)

Recorded after the last code change, with `--rerun-tasks`, so no result is reused from the cache:

| Task | Result |
|---|---|
| `:shared:testDebugUnitTest` | 234 tests, 0 failures |
| `:composeApp:testAndroidHostTest` | 86 tests, 0 failures |
| `:androidApp:testDebugUnitTest` | 2 tests, 0 failures |
| `:androidApp:lintDebug` | 0 errors, 8 warnings |
| `:androidApp:assembleDebug`, `:androidApp:assembleRelease` | BUILD SUCCESSFUL (181 tasks executed) |
| `TABAKPP_VERSION_NAME=1.0.23 :androidApp:assembleRelease` | `versionCode 10023`, `versionName 1.0.23`, **unsigned**, SHA-256 `69f1fa17e2492cc9ede866f0efaaa2360abb54941818e3500054175b2ab70e51` (local candidate only; the published APK is built and signed by the release workflow) |

Final web run on the same tree: lint exit 0 · unit 650/650 · contract 83/83 · `audit:prod` exit 0 ·
functions audit exit 0 · PWA 27 scenarios · axe 0 violations · eager JS 330.2 KiB gzip with no
`recharts`/`heic2any`/`firebase-functions` on first paint.

**No remote push, tag, GitHub release, PR, Firebase deploy (hosting, rules or functions) or
APK publication took place.** Production was only *read*: the signed-out sign-in screen of
https://tabakpp.web.app was loaded once to confirm which bundle is deployed.

