# 08 — Before/after verification report

> **Phase 2 audit (2026-12-17, second pass) corrections:** this report was challenged by an independent Phase 2 review. The Android instrumentation result was a harness project-ID misconfiguration (corrected run: **38/38 pass**); the coverage baseline was misstated (measured base 71.94% stmts / 65.25% branch; Phase 2 72.16% / 65.75%); rules rollback to v1.0.24 is unsafe for rev-bearing docs; released Android v1.0.6/v1.0.7 full-replace resets `rev` (reset-tolerant handling added); legacy Android cache files are now erased on upgrade; release build and iOS compile were executed and pass; dormant Option B has unresolved P1/P2 activation blockers. See `../audit-2026-12-17-phase2/` (especially `01_PREVIOUS_AUDIT_CHALLENGE.md`, `07_INSTRUMENTATION_ROOT_CAUSE.md`, `11_COVERAGE_ANALYSIS.md`, `14_FINAL_RELEASE_VERDICT.md`).

Environment: Linux x86_64 16 cores, 14 GiB RAM (shared with desktop apps; ~2–4 GiB available),
Node v24.22.3, npm 11.19.1 locally (lockfile canonical npm 10.9.8), Java 21.0.13.1, Gradle 9.9.3,
firebase-tools 15.38.1, Playwright Chromium 1255 (Chrome/159.0.8154.6), Android SDK + AVD
`aus_qa_api37` (Play-Store x86_64). All runtime tests used the Firestore/Auth/Functions emulators
and synthetic accounts; production was never contacted except the baseline read-only fact that
`v1.0.24` is the latest tag.

Timings are wall-clock on this host and are indicative, not benchmarking. Exit code 0 unless
stated. "Base" = `f83c11a` before any edit (recorded before changes); "Final" = audit tree.

## 1. Web

| Gate | Command | Base | Final |
|---|---|---|---|
| Lint | `cd webApp && npm run lint` | exit 0, 0 errors/0 warnings | **exit 0, 0 errors/0 warnings** |
| Unit | `cd webApp && npm run test:run` | **650/650** (41 files, 9.08 s) | **693/693** (42 files, 7.63 s) |
| Coverage | `cd webApp && npm run coverage` | **measured in Phase 2: 71.94% stmts / 65.25% branch / 68.76% funcs / 74.85% lines** (the earlier '72.73/66.24' figure was not base and is withdrawn — see Phase 2 `11_COVERAGE_ANALYSIS.md`) | **exit 0; 693/693; 71.77% stmts / 65.37% branch / 65.71% funcs / 75.17% lines (8.07 s)** — non-gating; no test failures; aggregate function % shifted because App.jsx entered the measured set |
| Contract | `cd webApp && npm run test:contract` | **83/83** (0.71 s) | **96/96** (1.38 s) |
| Rules + emulator | `cd webApp && npm run test:rules` | **205/205** (4 files, 40.4 s; rules 136, registry 52, ledger 15, offline 2) | **218/218** (4 files, 41.74 s; **rules 142**, **registry 59**, ledger 15, offline 2) |
| Build | `cd webApp && npm run build` | exit 0 (0.79 s); 45 precache entries / 2287.07 KiB; eager JS no recharts/heic2any/functions | **exit 0 (0.85–1.57 s); 45 entries / 2290.25 KiB; same lazy split** |
| Prod audit | `cd webApp && npm run audit:prod` | exit 0; **1 moderate** (`protobufjs ≤7.6.5`) | **exit 0; 0 vulnerabilities** |
| PWA regression | `cd webApp && npm run test:pwa` | 27/27 scenarios with `PUPPETEER_EXECUTABLE_PATH=...`; **exit 1 without it** (OPS-01) | **27/27 scenarios without env var**; Chrome/159.0.8154.6; 0 workerErrors/consoleErrors; exit 0 |
| Accessibility | `cd webApp && npm run test:a11y` | exit 0; 16 combos, 0 axe violations, 10 accents, 200% reflow PASS | **exit 0; 16 combos, 0 axe violations, 10 accents, 200% reflow PASS** |
| CI helper self-tests | `python3 .github/scripts/test-*.py`, `validate-action-pins.py`, `validate-lockfile.py` | all exit 0 | **all exit 0** (unchanged scripts; lockfile validator re-run after bump) |

New web tests: 43 (650 → 693): 5 L-01 rev overlay + 1 L-03 endDay wait + 1 QA-01 timezone +
4 L-01 service rev + 4 L-02 tombstone (unit) + 3 DOM-02 restamp (unit) + 2 count hardening +
1 error-mapping + 2 export (timeZone/rev) + 1 rounding + 1 recovery + 2 `App.test.jsx` + contract 13
(9 new vectors: 7 `moneyRounding`, 2 large-tie `formatCurrency`; plus 4 `recoveryMinutes` = 13).
Rules: +6 rev (including `rev: null` and old full-replace compatibility, added after the Android
instrumentation run exposed them — see §4). Emulator: +5 registry (3 rev, 2 tombstone) + 7 (2
L-02 reconcile, 3 DOM-02, 3 DOM-03 lease assertions embedded in an existing test) — registry 52 → 59.

## 2. Functions (parked Option B, emulator only)

| Gate | Command | Base | Final |
|---|---|---|---|
| Unit | `cd functions && npm test` | **76/76**, 0 fail (0.32 s) | **77/77**, 0 fail |
| Emulator integration | `cd webApp && npx firebase emulators:exec --config ../firebase.functions.json --project demo-takabpp-test --only functions,firestore,auth "node ../functions/emulator.integration.mjs"` | **30/30 suites**, exit 0 | **30/30 suites**, exit 0 (~4 min) |
| Audit | `cd functions && npm audit --omit=dev --audit-level=high` | (not run at base) | exit 0; 0 high/critical; 7 moderate transitive (`glob`/`minimatch`/`semver` chain via `google-gax`/`rimraf`); the audit output states **`npm audit fix` is available**; not applied (unrelated upgrade) — corrected in Phase 3 |

Changes exercised: `requireBackfillDate` on `MANUAL_CREATE` (unit test; integration suites still
pass because clients never sent future dates), magnitude-scaled `roundMoney` (unit test; all
integration money assertions pass).

## 3. Kotlin / Android JVM

| Gate | Command | Base | Final |
|---|---|---|---|
| Shared host tests | `:shared:testDebugUnitTest` (alias → `:shared:testAndroidHostTest`) | stale XML in `testDebugUnitTest/` (Nov 30) reported 234; prior audit recorded 234 | **244 tests, 0 failures/errors/skipped** (15 suites, fresh) |
| Compose host tests | `:composeApp:testAndroidHostTest` (+ alias task) | prior audit 86 | **86 tests, 0 failures** (16 suites) |
| Android unit | `:androidApp:testDebugUnitTest` | **2/2** | **2/2** |
| Android lint | `:androidApp:lintDebug` | 0 errors, 8 warnings | **0 errors, 8 warnings** (baseline warnings unchanged) |
| Combined | `bash .github/scripts/gradle-retry.sh kotlin-final :shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest :androidApp:lintDebug --console=plain` | BUILD SUCCESSFUL 1 m 11 s (warm) | **BUILD SUCCESSFUL in 52 s (101 tasks, 24 executed)** |

Fresh Kotlin test deltas (+10 shared host): RegistryViewModelTest 78 → 84 (2 updateTracker +
4 L-01 rev; baseline 72 prior-audit), SmokingCalculatorTest 47 → 49 (rounding-magnitude +
recovery), ProductionFirestoreSettingsTest +2 (new source guard), DomainContractFixturesTest
(1 dynamic fixture suite), AccountWipeCoverageTest unchanged. `testDebugUnitTest/` XML is a stale
Nov-30 directory that the alias task no longer writes; **authoritative results come from
`testAndroidHostTest/`** (documented here so nobody re-reads the stale counts).

Test APK prebuild: `:androidApp:assembleDebug :androidApp:assembleDebugAndroidTest --no-daemon`
**BUILD SUCCESSFUL** (debug APK 30.1 MB, androidTest APK 1.72 MB) with the demo
`google-services.json`; one initial compile error (missing `LifetimeAggregates` import in the new
instrumentation test) was fixed and the prebuild passed.

## 4. Android instrumentation (on-device emulator)

> **Phase 2 correction.** The 35/37 result below was caused by an audit-harness
> project-ID error, not by connectivity or a code defect: emulators were started
> with the Functions-integration project ID `demo-takabpp-test`, while the
> Android lane uses `demo-tabakpp-test` (Functions returned 404/NOT_FOUND;
> Firestore tolerated the mismatch). With the correct project the full suite is
> **38/38 OK** (including testL, testM, testO/P/Q/R and the new legacy-cache
> instrumentation test). Details and raw output:
> `../audit-2026-12-17-phase2/07_INSTRUMENTATION_ROOT_CAUSE.md`,
> `evidence/android-instrumentation-adb.txt`. The original 35/37 notes are kept
> below only as historical context.

**Historical Phase 1 attempt (superseded):** 37 tests, 35 passed; `testD3b`
initially failed on a `rev`-compat rules gap (fixed, then passed); testL/testM
returned `NOT_FOUND`. The Phase 1 claim that this was device→Functions
connectivity was incorrect. **Corrected Phase 2 result: `OK (38 tests)` in
59.4 s on the corrected harness.**

## 5. Other gates / limitations

- **Phase 2 verification:** `:androidApp:assembleRelease` **BUILD SUCCESSFUL** (unsigned 4.13 MB APK; signing is CI-protected) and `:shared:compileKotlinIosSimulatorArm64 :composeApp:compileKotlinIosSimulatorArm64` **BUILD SUCCESSFUL** in 58 s. `:androidApp:lintDebug` 0 errors / 8 pre-existing warnings. Functions were unit- and emulator-integration tested (77 + 30/30) but **not deployed**.
- No production/staging Firebase access, no deploy, no migration, no real user data.
- No manual screen-reader (TalkBack/VoiceOver) or real-device Safari run; axe (automated) passed.
- No on-device Android startup/render performance measurement (see `09_PERFORMANCE.md`).
- `androidApp/src/debug/google-services.json` was temporarily replaced with the CI demo config
  for the APK build and restored to the original file afterwards (git-ignored local file).
- `npm audit fix --omit=dev` pruned dev deps from `node_modules`; `npm ci` restored them from the
  committed lockfile before the final web runs (lockfile delta remains the single `protobufjs`
  patch bump).

## 6. Independent QA sign-off

`qa-audit` produced the verification plan and A01–A32 dispositions (`findings/qa.md`). The lead
executed every gate above after the fixes; the independent specialist's probes found QA-01…QA-04
against base, all fixed with regression tests. Android instrumentation ran locally (§4); the Phase 1
35/37 result was later traced to an audit-harness project-ID mismatch and corrected to **38/38 OK**
in Phase 2. The rules `rev` compatibility gap found by that run was fixed and re-verified. Remaining
QA test-gap items are recorded in `10_RESIDUAL_RISK_REGISTER.md` R16.
