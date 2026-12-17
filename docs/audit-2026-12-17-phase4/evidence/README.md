# Phase 4 evidence directory

Raw artifacts for the IR-02-A release candidate (proposed v1.0.25). Environment:
`environment.txt`; git state: `git-log.txt`, `git-status.txt`,
`git-diff-check.txt`, `CANDIDATE_COMMIT.txt` in the package root. No production
access; no push/merge/tag/deploy. Synthetic emulator identifiers/test
credentials in text logs are redacted; raw legacy SQLite cache contents and
generated APKs are excluded by policy.

## Verification

| Artifact | Proves |
|---|---|
| `web-lint.log`, `web-unit.log`, `web-contract.log` | Lint clean; **709/709** unit; **96/96** contract |
| `web-rules-all.log`, `web-rules-junit-final.xml` | Rules + emulator **257/257**, JUnit 257 tests, 0 failures/errors/skips |
| `web-coverage-final.log`, `web-coverage-final-clover.xml` | Coverage 72.18/65.79/66.36/75.57 on 709 tests |
| `web-build.log`, `web-audit-prod.log` | Build 45 precache/2291.23 KiB; prod audit 0 |
| `pwa-regression.log`, `a11y.log` | PWA 27/27; axe 0 violations/16 combos/200% reflow |
| `functions-unit.log`, `functions-emulator-integration.log`, `functions-audit.log` | 77/77; 30/30; 0 high/critical, 7 moderate (`npm audit fix` available) |
| `host-and-apk-build.log`, `kotlin-test-results/*.xml` | Shared **278/278** at initial candidate; corrected count **291/291** in RC re-run above; compose **90/90**; androidApp **2/2**; 39 XML / 383 tests after RC |
| `android-mobile-build.log`, `android-lint-debug.txt`, `android-apk-sha256.txt` | Lint 0 errors/8 warnings; debug + release APK built (3m47s); hashes (candidate emulator APK hash in `apk-sha256.txt`) |
| `ios-compile.log` | iOS klib compile BUILD SUCCESSFUL 18 s (compile only; not iOS release qualification) |
| `android-instrumentation-gradle.log`, `android-instrumentation-junit.xml` | **51/51**, 0 failures/errors/skips, **GATE: PASS** on `emulator-5554` (pinned; no physical device) |
| `ci-selftests.log` | 5 CI helper self-tests, 28 action pins, lockfile, release-notes file check |

## RC-01 / RC-02 final sign-off evidence

| Artifact | Proves |
|---|---|
| `rc-host-tests.log`, `kotlin-test-results/*.xml` | Shared **291/291**, compose **90/90**, androidApp **2/2** (39 XML / 383 tests, 0 failures); includes store-persistence, scan-decision, cleanup guards and notice UI tests |
| `rc-build.log`, `android-lint-debug.txt`, `android-apk-sha256.txt` | Lint 0 errors/8 warnings; debug + instrumented test + unsigned release built (7m19s); corrected APK hashes |
| `rc-instrumentation-gradle.log`, `rc-instrumentation-junit.xml` | **54/54**, failures/errors/skips 0, **GATE: PASS** (14 cleanup/inspection/notice tests incl. RC-01 interruption/persistence-failure and RC-02 unreadable-directory) |
| `rc-instrumentation-junit.xml` classes | `LegacyFirestoreCacheCleanupInstrumentedTest` 14, `RegistryErrorStructuredCodeTest` 9, `FirebaseRegistryRepositoryTest` 31 |

Earlier Phase 4 full-matrix evidence (`web-*`, `functions-*`, `pwa-*`, `a11y.log`,
`ios-compile.log`, `android-mobile-build.log`) remains the last executed evidence
for sources not changed by RC-01/RC-02 (web/functions/PWA/a11y/iOS unchanged).

## IR-02-A implementation / upgrade evidence

| Artifact | Proves |
|---|---|
| `legacy-emulator-only.patch`, `legacy-build.log`, `apk-sha256.txt` | Reproducible emulator-only v1.0.24 build (patch sanitized for test credentials); APK hashes |
| `legacy-offline-queue.log`, `pending-mutation-summary.txt` | Offline queue: config/profile/avatar plain writes; transaction `UNAVAILABLE`; SQLite `document_mutations=3`; server old values; **raw DB content not included** |
| `ir02a-pending-cleanup-log.txt`, `ir02a-notice-pending.png`, `ir02a-notice-prefs.xml` | Pending upgrade: `DETECTED rowsLowerBound=3`, `outcome=REMOVED matched=2`, notice title/copy/OK displayed; prefs three booleans only |
| `ir02a-notice-prefs-after-ack.xml`, `ir02a-home-after-notice.png` | OK acknowledges; one-time state; no notice after restart; new tap works; `databases/` empty |
| `ir02a-clean-upgrade-log.txt`, `legacy-clean-seed.log`, `ir02a-clean-upgrade-no-notice.png` | Clean synchronized upgrade: `inspection NONE`, `outcome=REMOVED`, no notice, DBs gone |
| `ir02a-failure-upgrade-log.txt`, `ir02a-notice-retry.png`, `ir02a-notice-prefs-retry.xml` | Read-only dir: `outcome=INCOMPLETE matched=2 deleted=0 failed=2 remaining=2`, retry notice copy, DB remains |
| `ir02a-retry-success-log.txt`, `ir02a-notice-prefs-after-retry.xml` | Retry after permissions restored: `outcome=REMOVED matched=2`, DBs gone, acknowledged=true/cleanupPending=false, no notice |
| `ir02a-offline-restart.png` | Offline startup after upgrade: app launches, `databases/` empty; reconnect restores counts |

Real upgrade evidence was captured with synthetic emulator data only; pending
edits were intentionally removed under approved IR-02-A and are **not**
recovered or claimed as preserved.

## Commands (key; exact same as Phase 4 matrix)

```bash
cd webApp && npm run lint && npm run test:run && npm run test:contract && npm run coverage \
  && npm run build && npm run audit:prod && npm run test:pwa && npm run test:a11y
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.js
cd functions && npm test
GCLOUD_PROJECT=demo-tabakpp-test node emulator.integration.mjs
bash .github/scripts/gradle-retry.sh p4-mobile :shared:testDebugUnitTest :composeApp:testDebugUnitTest \
  :androidApp:testDebugUnitTest :androidApp:lintDebug :androidApp:assembleDebug :androidApp:assembleRelease --no-daemon
bash .github/scripts/gradle-retry.sh p4-ios :shared:compileKotlinIosSimulatorArm64 \
  :composeApp:compileKotlinIosSimulatorArm64 --no-daemon
ANDROID_SERIAL=emulator-5554 ./gradlew :androidApp:connectedDebugAndroidTest --no-daemon --max-workers=2 \
  -Pandroid.injected.adb.options.timeOutInMs=600000 \
  -Pandroid.testInstrumentationRunnerArguments.debug=false \
  -Pandroid.testInstrumentationRunnerArguments.timeout_msec=420000
python3 .github/scripts/android-test-results-gate.py --results-dir androidApp/build/outputs/androidTest-results/connected \
  --marker "$MARKER" --gradle-exit $?
```

## Limitations

- Emulator-only patched v1.0.24 upgrade, not a Play/real-device production APK;
  raw cache content excluded, counts only.
- Full sign-out/account-switch/deletion UI script not repeated end-to-end on the
  Phase 4 candidate; carried from Phase 3 real AVD evidence + Phase 4 prefs/auth
  preservation tests.
- Reconnect cycle, background timer throttling, manual a11y, native iOS runtime,
  exceptional filesystem failures: see `ACCEPTED_RESIDUAL_RISKS.md`.
- AVD stopped with `adb emu kill`; `adb devices`/`pgrep qemu-system` verified
  clear before packaging.
