# 10 — Complete verification matrix (Phase 2)

Environment: Linux x86_64, 16 cores, 14 GiB (shared with unrelated external
workloads; load average 12–18 during the run), Node v24.22.3, npm 11.19.1, JDK
21.0.13.1, Gradle 9.9.3, firebase-tools 15.38.1, Playwright Chromium 1255,
Android SDK 37 + AVD `aus_qa_api37`. Raw artifacts: `evidence/`.

Status legend: **PASS** = executed on final code and green; **PASS (with
condition)** = green with a stated limitation; **BLOCKED** = environment
prevented execution; **NOT APPLICABLE** = not applicable. No unexecuted test is
reported as passing.

| # | Gate | Command / artifact | Result |
|---|---|---|---|
| 1 | Git hygiene | `git diff --check`; working tree review; `evidence/git-diff-check.txt`, `complete-remediation.diff`, `phase2-uncommitted.diff` | **PASS** (details in evidence) |
| 2 | Web lint | `cd webApp && npm run lint` | **PASS** — 0 errors, 0 warnings |
| 3 | Web unit | `cd webApp && npm run test:run` | **PASS** — **702/702**, 42 files (`evidence/web-unit-phase2.log`); **Phase 3 final: 714/714** (IR-01/03/04 tests; see Phase 3 matrix). |
| 4 | Web coverage | `npm run coverage` | **PASS (non-gating)** — 72.16% stmts / 65.75% branch / 66.36% funcs / 75.54% lines (`evidence/web-coverage-phase2.log`) |
| 5 | Contract fixtures | `npm run test:contract` | **PASS** — 96/96 (`evidence/web-contract.log`) |
| 6 | Rules + emulator (all) | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.js` against running emulator | **PASS** — **235/235** in 5 files at Phase 2 (rules 142, compat 17, registry 59, ledger 15, offline 2). **Phase 3 final: 257/257**, JUnit XML `web-rules-junit-final.xml` (`evidence/rules-full-and-compat.log` carries the final run). |
| 7 | Mixed-version/rollback matrix | `src/firestore.compat.rules.test.js` (part of #6) | **PASS** — 17/17 (old rules + new rules, v1.0.6/7 payloads, malformed rev, scrub recovery) |
| 8 | Web build | `npm run build` | **PASS** — built in ~1 s; 45 precache entries / 2291.14 KiB (`evidence/web-build.log`) |
| 9 | PWA regression | `npm run test:pwa` (no env var) | **PASS** — 27/27 scenarios, Chrome 159.0.8154.6, exit 0 (`evidence/pwa-regression.log`) |
| 10 | Accessibility (axe) | `npm run test:a11y` | **PASS** — 0 violations, 16 view/viewport combos, 10 accents, 200% reflow PASS, exit 0 (`evidence/a11y.log`) |
| 11 | Web production dependency audit | `npm run audit:prod` (`npm audit --omit=dev --audit-level=high`) | **PASS** — 0 vulnerabilities (`evidence/web-audit-prod.log`) |
| 11b | Functions dependency audit | `cd functions && npm audit --omit=dev --audit-level=high` | **PASS (high/critical gate)** — 0 high/critical; **7 moderate** transitive (`glob`/`minimatch`/`semver` chain via google-gax/rimraf); audit states **`npm audit fix` is available**; not applied (unrelated upgrade); exit 0 (`evidence/functions-audit.log`). Phase 3 correction: earlier 'no fix within range' wording was wrong. |
| 12 | Functions unit | `cd functions && npm test` | **PASS** — 77/77 (`evidence/functions-unit.log`) |
| 13 | Functions emulator integration | running emulators `--project demo-tabakpp-test`, `GCLOUD_PROJECT=demo-tabakpp-test node functions/emulator.integration.mjs` | **PASS** — 30/30 suites (`evidence/functions-emulator-integration.log`) |
| 14 | Kotlin/Android mobile task | `gradle-retry.sh :shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest :androidApp:lintDebug :androidApp:assembleDebug :androidApp:assembleRelease --no-daemon` | **PASS** — BUILD SUCCESSFUL in 3m51s (`evidence/android-mobile-build.log`) |
| 15 | ↳ shared host tests | XML in `evidence/kotlin-test-results/` (after re-run with D4 test) | **PASS** — **254/254**, 16 suites (244 Phase 1 + 4 VM reset + 5 cache cleanup + 1 D4 guard) |
| 16 | ↳ compose host tests | same | **PASS** — **86/86**, 16 suites |
| 17 | ↳ androidApp unit | same | **PASS** — **2/2** |
| 18 | ↳ Android lint | `androidApp/build/reports/lint-results-debug.txt` | **PASS** — 0 errors, 8 warnings (same baseline warnings) |
| 19 | ↳ assembleDebug | Gradle | **PASS** — debug APK 30,093,504 bytes |
| 20 | ↳ assembleRelease | Gradle | **PASS** — unsigned release APK 4,130,557 bytes (`androidApp-release-unsigned.apk`); signing is CI-protected release workflow only |
| 21 | iOS compile | `gradle-retry.sh :shared:compileKotlinIosSimulatorArm64 :composeApp:compileKotlinIosSimulatorArm64 --no-daemon` | **PASS** — BUILD SUCCESSFUL in 58 s, exit 0 (`evidence/ios-compile.log`); klib compile only — linking/Xcode requires macOS (not a release target) |
| 22 | Android instrumentation (direct) | built APKs installed directly; `adb shell am instrument -w -r -e debug false -e timeout_msec 420000 com.tabakpp.app.test/androidx.test.runner.AndroidJUnitRunner` with emulators `--project demo-tabakpp-test`, `adb reverse` 8080/9099/5001 | **PASS** — **38/38**, `Time: 59.435`, `OK (38 tests)` (`evidence/android-instrumentation-adb.txt`); includes testL, testM, testO/P/Q/R, 9 error-map tests, 1 cache-cleanup test |
| 22b | Android instrumentation (CI-like Gradle + JUnit gate) | `./gradlew :androidApp:connectedDebugAndroidTest --no-daemon --max-workers=2 -Pandroid.injected.adb.options.timeOutInMs=600000 -Pandroid.testInstrumentationRunnerArguments.debug=false -Pandroid.testInstrumentationRunnerArguments.timeout_msec=420000`; then `android-test-results-gate.py --results-dir ... --marker ... --gradle-exit $?` | **PASS** — BUILD SUCCESSFUL 5m12s; `INSTRUMENTATION_RESULTS: files=1 tests=38 executed=38 failures=0 errors=0 skipped=0 stale=0`; **GATE: PASS**; JUnit XML in `evidence/android-instrumentation-junit.xml`, log `evidence/android-instrumentation-gradle.log` |
| 23 | Real old-APK upgrade (v1.0.24 → fixed) | needs installed old build + seeded cache | **BLOCKED locally / FIXED BUT NOT VERIFIED** — synthetic on-device file test passes; confirm in CI/device (04, 13) |
| 24 | CI helper self-tests, action pins, lockfile | `python3 .github/scripts/test-*.py`, `validate-action-pins.py`, `validate-lockfile.py` | **PASS** (all exit 0; `evidence/ci-selftests.log`) |
| 25 | Git diff whitespace/consistency | `git diff --check` on committed + uncommitted changes | **PASS** (`evidence/git-diff-check.txt`, empty output = clean) |
| 25b | Fail-before reproduction evidence | new tests run against Phase 1 tree `3126a49` in a temp worktree | **CONFIRMED FAIL BEFORE / PASS AFTER** — web reset+D4: 5 failed/4 passed pre-fix → 77/77 final; malformed-rev rules: PERMISSION_DENIED pre-fix → 17/17 compat final (`evidence/pre-fix-regressions/`) |
| 26 | Android instrumentation via Gradle/JUnit gate (retry) | second attempt after external host load dropped | **PASS** — 38/38, GATE PASS (row 22b) |
| 27 | iOS linking/Xcode | requires macOS | **NOT APPLICABLE** (iOS not a release target; klib compile only) |
| 28 | Real-device/TalkBack/Safari | manual | **NOT RUN** — automated axe/PWA only (same limitation as Phase 1) |

## Failure/warning explanations

- **Gradle configuration timeouts** (`EXIT:124` on `connectedDebugAndroidTest`
  runs): caused by unrelated host load (other sessions running emulators/tests)
  plus configuration-cache invalidation (`ANDROID_HOME` key mismatch) — not a
  repository failure. APKs were built successfully; tests were executed directly
  via `adb am instrument`.
- **Lint warnings (8)**: pre-existing Compose deprecations/unused warnings; no
  new errors. One new Kotlin warning in test sources (unnecessary `!!` in
  existing instrumentation file) is unchanged/pre-existing.
- **Rules logs**: some expected-`assertFails` cases emit "maximum 1000
  expressions" rules diagnostics; they are denials (see 03/05), not passes.
- **Coverage**: non-gating; function-coverage aggregate explanation in 11.
- **Instrumentation**: no skips; `OK (38 tests)`.
- **PWA/a11y/iOS**: recorded in evidence logs; see 00/14 for status.
