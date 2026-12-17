# Final verification matrix — Phase 3

> **Phase 4 status transition (2026-12-17) — supersedes the status/condition below:** the product owner explicitly approved **IR-02-A (privacy-priority deletion)** on 2026-12-17 (`../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`). Phase 3's historical record is preserved; the IR-02 pending-legacy-mutations item transitions **BLOCKED → ACCEPTED RESIDUAL RISK** and the IR-02 privacy cleanup is **FIXED AND VERIFIED** in the Phase 4 release candidate, subject to the Phase 4 verification scope (`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`, `FINAL_RELEASE_VERDICT.md` in `../audit-2026-12-17-phase4/`). The accepted data-loss trade-off is never classified as FIXED AND VERIFIED. The Phase 4 release candidate adds detection semantics, failure/retry reporting and a localized one-time Android upgrade notice. The Phase 3 verdict is superseded by the Phase 4 verdict.

Environment: Linux x86_64, Node v24.22.3/npm 11.19.1, JDK 21.0.13.1, Gradle
9.9.3, firebase-tools 15.38.1, Playwright Chromium 159, Android SDK 37 + AVD
`aus_qa_api37` (`emulator-5554`). emulator project `demo-tabakpp-test`.
Source: final tree on `audit/2026-12-17` after Phase 3 commits (hashes in
`evidence/git-log.txt`); base `f83c11a`, Phase 2 reviewed HEAD `6234930`.
Raw artifacts: `evidence/`. No production access; no push/merge/tag/deploy.

Legend: **PASS** executed green; **CONDITIONAL** green with documented residual;
**BLOCKED** requires product decision; **NOT RUN** not claimed.

## Web

| # | Gate | Command | Result |
|---|---|---|---|
| W1 | Lint | `cd webApp && npm run lint` | **PASS** — 0 errors, 0 warnings (`evidence/web-lint.log`) |
| W2 | Unit | `npm run test:run` | **PASS** — **709/709**, 42 files (`evidence/web-unit.log`); 702 Phase 2 + 7 Phase 3 (2 revision unit, 3 IR-01 hook, 2 new IR-04 tests; one IR-04 test replaced) |
| W3 | Contract | `npm run test:contract` | **PASS** — **96/96** |
| W4 | Rules + emulator | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.js` | **PASS** — **257/257**, 7 files; final JUnit XML **257** tests (`evidence/web-rules-junit-final.xml`, `web-rules-all.log`); includes 4 real-SDK metadata tests + 15 real-mutation revision tests + 19 compat tests |
| W5 | Coverage | `npm run coverage` | **PASS (non-gating)** — 72.18% stmts / 65.79% branch / 66.36% funcs / 75.57% lines, 709 tests (`evidence/web-coverage-final.log`, `-clover.xml`) |
| W6 | Build | `npm run build` | **PASS** — built in 1.14 s; 45 precache entries / 2291.23 KiB (`evidence/web-build.log`) |
| W7 | PWA regression | `npm run test:pwa` | **PASS** — 27/27 scenarios, Chrome 159.0.8154.6 (`evidence/pwa-regression.log`); first attempt failed Chromium launch timeout under external load; clean retry passed |
| W8 | Accessibility | `npm run test:a11y` | **PASS** — 0 violations, 16 view/viewport combos, 200% reflow PASS (`evidence/a11y.log`) |
| W9 | Web prod audit | `npm run audit:prod` | **PASS** — 0 vulnerabilities (`evidence/web-audit-prod.log`) |
| W10 | Rules JUnit reconciliation | `python3` count on `web-rules-junit-final.xml` | **PASS** — 7 suites, 257 tests, 0 failures/errors/skips; replaces stale 218 file |

## Functions

| # | Gate | Command | Result |
|---|---|---|---|
| F1 | Unit | `cd functions && npm test` | **PASS** — **77/77** (`evidence/functions-unit.log`) |
| F2 | Emulator integration | emulators on correct project; `GCLOUD_PROJECT=demo-tabakpp-test node emulator.integration.mjs` | **PASS** — **30/30 suites**, exit 0 (`evidence/functions-emulator-integration.log`) |
| F3 | Audit | `npm audit --omit=dev --audit-level=high` | **PASS (high/critical)** — 0 high/critical; **7 moderate** (`glob`/`minimatch`/`semver` chain); output states **`npm audit fix` available**; not applied (`evidence/functions-audit.log`) |

## Kotlin / Android host / builds

| # | Gate | Command | Result |
|---|---|---|---|
| K1 | Shared host | `:shared:testDebugUnitTest` (or `testAndroidHostTest`) | **PASS** — **262/262**, 17 suites (`evidence/kotlin-test-results/`); includes +2 VM IR-01 metadata tests and 6 `DayRevTest` cases. JUnit XML across shared/compose/androidApp = 34 files / 350 tests, 0 failures/errors/skips |
| K2 | Compose host | `:composeApp:testDebugUnitTest` | **PASS** — **86/86**, 16 suites |
| K3 | androidApp host | `:androidApp:testDebugUnitTest` | **PASS** — **2/2** |
| K4 | Android lint | `:androidApp:lintDebug` | **PASS** — 0 errors, 8 warnings (`evidence/android-lint-debug.txt`); mobile rerun `BUILD SUCCESSFUL in 3m42s`, exit 0 (`evidence/android-mobile-build.log`) |
| K5 | Android builds | `:androidApp:assembleDebug` / `assembleRelease` | **PASS** — debug 28 MB (sha256 `2c97c355…`), release unsigned 4.0 MB (sha256 `7222ca87…`); `evidence/android-apk-sha256.txt`; debug APK 05:00, release 05:31 |
| K6 | iOS compile | `:shared:compileKotlinIosSimulatorArm64 :composeApp:compileKotlinIosSimulatorArm64` | **PASS** — BUILD SUCCESSFUL in 52 s, exit 0 (`evidence/ios-compile.log`); klib compile only (no Xcode/link on Linux; iOS not release target) |

Note: the combined mobile task was interrupted when the environment cleaned
`/tmp` mid-run after R8 started; the tests above had already completed (05:21),
and lint/builds were rerun with their log written directly into `evidence/`
(exit 0, 3m42s). iOS compile followed (exit 0, 52 s).

## Android instrumentation

| # | Gate | Command | Result |
|---|---|---|---|
| A1 | Direct new tests | `adb -s emulator-5554 shell am instrument … -e class '…testS1…,testS2…,testS3…'` | **PASS** — `OK (3 tests)`, 3.988 s (`evidence/android-instrumentation-new-tests.txt`); S1 memory-cache metadata, S2 11 malformed/valid rev cases, S3 wrap→increment |
| A2 | Full suite + JUnit gate | `ANDROID_SERIAL=emulator-5554 ./gradlew :androidApp:connectedDebugAndroidTest …`; `android-test-results-gate.py` | **PASS** — BUILD SUCCESSFUL 3m16s; **41/41**, failures=0, errors=0, skipped=0; **GATE: PASS** (`evidence/android-instrumentation-gradle.log`, `android-instrumentation-junit.xml`: 31 repo + 9 error-map + 1 cache) |
| A3 | Physical-device collision (transparency) | first Gradle attempt (no `ANDROID_SERIAL`) enumerated an attached physical Pixel 7 alongside the AVD | **FAILED (harness, not app)** — install attempt on physical device rejected `INSTALL_FAILED_VERSION_DOWNGRADE`; main package not uninstalled; no test ran there. Rerun pinned to `emulator-5554` via `ANDROID_SERIAL` (A2). Log: `android-instrumentation-first-run-device-collision.log` |
| A4 | IR-02 real upgrade | emulator-only v1.0.24 APK → real SQLite cache → new APK over it | **PASS/see report** — see `ANDROID_REAL_UPGRADE_VERIFICATION.md`, `evidence/ir02-*`, `legacy-*`, screenshots, SQLite copy |

## CI helpers / repo hygiene

| # | Gate | Result |
|---|---|---|
| C1 | `test-android-test-results-gate.py`, `test-gradle-retry.py`, `test-gradle-transient-failure.py`, `test-release-safety.py`, `test-validate-action-pins.py` | **PASS** (`evidence/ci-selftests.log`) |
| C2 | `validate-action-pins.py` (28 pins) | **PASS** |
| C3 | `validate-lockfile.py` | **PASS** |
| C4 | `git diff --check` | **PASS** (no output) |
| C5 | `python3` fail-before evidence (Phase 2) | Retained in Phase 2 package (web 5 failures, rules PERMISSION_DENIED) |

## IR-02 upgrade matrix (summary; details in ANDROID_REAL_UPGRADE_VERIFICATION.md)

| Scenario | Result |
|---|---|
| Real legacy v1.0.24 SQLite cache created (`firestore.%5BDEFAULT%5D.demo-tabakpp-test.%28default%29`, 159–168 KB; `document_mutations=0`, `remote_documents=7`) | **PASS** |
| Clean synchronized upgrade (no data clear): cleanup log `matched=2 deleted=2 failed=0 pendingMutations=0`; server cig10/coffee6 preserved; DB/sidecars gone; new tap → cig11/rev2, `databases/` empty | **PASS** |
| Pending legacy writes: offline plain config/profile/avatar writes → `document_mutations=3`; transaction `UNAVAILABLE` not queued; upgrade logs `pendingMutations=3` + warning, deletes DB; pending edits lost (not on server); documented trade-off | **BLOCKED on product decision** |
| Failure handling: `databases/` chmod 555 → `failed=2`, app launches; chmod 755 + relaunch → `matched=2 deleted=2`; retry verified | **PASS** |
| Sign-out / account switch / account deletion / offline restart | **PASS** (no persistent cache recreated; second user isolated; deletion removed Auth user; offline launch network error then reconnect recovered) |
| Async `clearPersistence` race | **PASS (ordering + runtime)** — sweep before Koin; `sdkClearAttempted=true`; no SQLite recreated; artificial worst-case scheduling not injected (residual) |

## Not verified / limitations

- Real Play/real-device production upgrade (emulator-only patched v1.0.24 build;
  no production APK/project access). Real device cache/performance not measured.
- Listener reconnect complete cycle (`disableNetwork`→`enableNetwork`) not
  completed in rules-unit harness (probe timed out); cache/pending events and
  hook reconnect tests only.
- Background browser timer throttling not measured in a real background tab;
  1500 ms is a bounded fallback, **not** a freshness SLA.
- Manual TalkBack/VoiceOver/real Safari; PWA/axe are Chromium automated.
- iOS runtime/linking (klib compile only; iOS not a release target).
- Coverage non-gating; `smokingCalculator.js` branch % dipped 0.1 pp due to 13
  new branches (covered branches rose 561→571); Phase 1 statements dipped
  71.94→71.77 before Phase 2/3 recovery.
- Functions 7 moderate advisories remain (`npm audit fix` available, not
  applied).
- OB-1…OB-17 dormant Option B defects remain documented activation backlog.
