# Phase 2 evidence directory

Raw, machine-generated artifacts from the Phase 2 adversarial audit. Commands
were run against the final code tree (commits `bcbcaf2`, `b4caf9a`, `8a4c0db`,
`42f99b8` on top of Phase 1 `3126a49` and base `f83c11a`). No production data
was accessed. Some `/tmp` logs from the Phase 1 run were removed by external
`/tmp` cleanup; Phase 2 artifacts below were copied into this directory as soon
as they were produced. Evidence is intentionally untracked in git (to keep
`complete-remediation.diff` reviewable) and is included in the ZIP.

| Artifact | What it proves |
|---|---|
| `environment-and-git.txt` | Host/toolchain versions, branch, HEAD list, working-tree status |
| `git-log.txt`, `git-status.txt`, `git-diff-check.txt` | Commit history, status, whitespace check (`git diff --check` empty) |
| `../complete-remediation.diff` | `git diff f83c11a..HEAD` (all tracked Phase 1 + Phase 2 code/docs/tests) |
| `../phase2-uncommitted.diff`, `phase2-uncommitted-diff.txt` | Uncommitted tracked change (final changelog hash note) + untracked list; evidence itself is untracked |
| `web-unit-phase2.log` | Web unit: **702/702**, 42 files (`web-unit.log` is the earlier 700-test run before two D4 guard tests) |
| `web-contract.log` | Contract fixtures: **96/96** |
| `rules-full-and-compat.log`, `web-rules-junit.xml` | Rules + emulator: **235/235** in 5 files (rules 142, compat 17, registry 59, ledger 15, offline 2) |
| `web-coverage-phase2.log`, `web-coverage-phase2-clover.xml` | Final coverage: 72.16% stmts / 65.75% branch / 66.36% funcs / 75.54% lines; 702 tests |
| `web-coverage-base-f83c11a.log`, `web-coverage-base-clover.xml` | Base `f83c11a` measured coverage: 71.94 / 65.25 / 68.76 / 74.85; 650 tests |
| `web-build.log`, `web-audit-prod.log` | Build OK (45 precache / 2291.14 KiB); prod audit 0 vulnerabilities |
| `pwa-regression.log`, `a11y.log` | PWA 27/27 scenarios (Chrome 159); axe 0 violations / 16 combos / 200% reflow |
| `functions-unit.log` | Functions unit 77/77 |
| `functions-emulator-integration.log` | Functions emulator integration 30/30 suites (correct project) |
| `android-mobile-build.log` | Kotlin/Android Gradle: host tests, compose, androidApp, lint, assembleDebug, assembleRelease — BUILD SUCCESSFUL 3m51s |
| `kotlin-test-results/*.xml` | JUnit XML: shared host 253 at mobile-build time; `kotlin-shared-retest.log` + refreshed XML = **254/254** after the D4 VM test; compose 86; androidApp 2 |
| `android-lint-debug.txt` | Android lint: 0 errors, 8 pre-existing warnings |
| `ios-compile.log` | iOS simulator-arm64 klib compile: BUILD SUCCESSFUL 58 s |
| `android-instrumentation-adb.txt` | Direct AndroidJUnitRunner run: **OK (38 tests)**, 59.435 s, including testL/testM/O/P/Q/R + 9 error-map + cache test |
| `functions-proxy-5001.log`, `firebase-emulators.log` | Proxy/emulator traffic during corrected instrumentation run (correct project, 5 callable executions) |
| `project-mismatch-repro.txt` | Controlled wrong-project 404 vs correct-project 401 (root cause of Phase 1 NOT_FOUND) |
| `firestore-project-mismatch-warning.txt` | Firestore emulator tolerated the project mismatch with warnings (why Firestore worked while Functions 404'd) |
| `released-write-shapes.txt`, `day-write-audit.txt` | Evidence for Android v1.0.6/v1.0.7 full-replace and current-client rev write audit |
| `ci-selftests.log` | CI helper script self-tests, action pin validation, lockfile validation, web lint — all pass |
| `subagents/optionb-audit-report.md` | Independent Option B/trusted-boundary review (D1–D17, probes, test gaps) |
| `subagents/android-cache-report.md` | Independent Android legacy-cache investigation/implementation report (SDK bytecode evidence) |

## Commands (exact)

See `../10_VERIFICATION_MATRIX.md` for the complete table. Key commands:

```bash
# web
cd webApp && npm run lint && npm run test:run && npm run test:contract && npm run coverage \
  && npm run build && npm run audit:prod && npm run test:pwa && npm run test:a11y
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.js
# functions
cd functions && npm test
GCLOUD_PROJECT=demo-tabakpp-test node emulator.integration.mjs   # against running emulators (correct project)
# Kotlin/Android
bash .github/scripts/gradle-retry.sh p2-mobile :shared:testDebugUnitTest :composeApp:testDebugUnitTest \
  :androidApp:testDebugUnitTest :androidApp:lintDebug :androidApp:assembleDebug :androidApp:assembleRelease --no-daemon
bash .github/scripts/gradle-retry.sh p2-ios :shared:compileKotlinIosSimulatorArm64 \
  :composeApp:compileKotlinIosSimulatorArm64 --no-daemon
# instrumentation (correct project, AVD aus_qa_api37, adb reverse 8080/9099/5001)
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb install -r androidApp/build/outputs/apk/androidTest/debug/androidApp-debug-androidTest.apk
adb shell am instrument -w -r -e debug false -e timeout_msec 420000 \
  com.tabakpp.app.test/androidx.test.runner.AndroidJUnitRunner
# base coverage (temporary worktree at f83c11a, current node_modules symlinked)
git worktree add /tmp/tabakpp-base f83c11a && cd /tmp/tabakpp-base/webApp && npm run coverage
```

## Not present / limitations

- No Gradle-generated JUnit XML for the 38-test instrumentation run: Gradle
  configuration was repeatedly starved by unrelated external host load, so the
  tests were executed directly through `adb am instrument` and the raw runner
  output is archived. CI must run `connectedDebugAndroidTest` + the JUnit gate.
- No real old-APK (v1.0.24) upgrade capture: old debug builds do not point at
  the emulator. The on-device instrumentation test creates the same legacy
  files + sidecars under the app databases directory and verifies cleanup.
- No production or staging access; no deploy; no Functions/Blaze/App Check.
- Phase 1 emulator logs (`/tmp/emulators-instr*.log`) were removed by external
  `/tmp` cleanup before Phase 2; the Phase 2 controlled mismatch reproduction
  and `firestore-debug.log` warning excerpt corroborate the corrected root
  cause.
