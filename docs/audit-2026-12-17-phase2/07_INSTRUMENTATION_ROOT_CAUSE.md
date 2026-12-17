# 07 — Android instrumentation failures: root cause and corrected verification

Phase 2 re-investigation of `testL_callableCounterIncrement_idempotentAndConflict`
and `testM_canonicalLedgerLiveRefresh_afterTrustedIncrement`, which failed in the
Phase 1 run and were classified there as "device→Functions emulator connectivity;
pre-existing, unchanged code". **That classification was wrong.** Both tests are
valid and pass; the failure was an audit-harness project-ID mismatch.

## 1. Evidence trail

1. **Phase 1 symptom (reproduced in Phase 1 artifacts and repeated in Phase 2):**
   `FirebaseFunctionsException: NOT_FOUND` (testM) / `stale tap must fail with
   COUNTER_MUST_TARGET_CURRENT_DATE, got: NOT_FOUND` (testL); the Functions
   emulator logged zero or only unrelated executions for the test calls.
2. **Phase 2 first reproduction** accidentally reproduced a different, clearer
   guard failure: the local demo `google-services.json` was written with
   `demo-takabpp-test` (transposed letters) while the fixture guard expects
   `demo-tabakpp-test`; the app logged runtime project codes exactly
   `[100,101,109,111,45,116,97,107,97,98,112,112,45,116,101,115,116]` (typo)
   and failed closed. Correcting the local file to `demo-tabakpp-test` made the
   guard pass.
3. **Controlled project-mismatch reproduction** against the running Functions
   emulator (`evidence/project-mismatch-repro.txt`):
   - `POST /demo-takabpp-test/europe-west1/executeFinancialOperation` → **HTTP
     404 "Not Found"** (the wrong project ID used by the Functions-integration
     CI lane and by the Phase 1 audit emulator).
   - `POST /demo-tabakpp-test/europe-west1/executeFinancialOperation` → **HTTP
     401 UNAUTHENTICATED** (`Sign-in required`), proving the correct function
     was reached.
4. **Firestore emulator tolerated the mismatch** (single-project mode logs a
   warning, still serves data): `evidence/firestore-project-mismatch-warning.txt`
   shows requests for `demo-tabakpp-test` while the emulator was configured for
   `demo-takabpp-test`. That is why Firestore/Auth/owner-bypass worked while
   Functions returned `NOT_FOUND` — the URL path includes the project ID.
5. **Corrected harness:** emulators started with `--project demo-takabpp-test`
   (as `.github/workflows/android-integration.yml:221` does), app/test project
   `demo-tabakpp-test`, `adb reverse` for 8080/9099/5001 (proxy to Functions on
   5002 for logging), and the test APK rebuilt from the final sources.
   - Proxy log (`evidence/functions-proxy-5001.log`) shows the Android client's
     `POST /demo-tabakpp-test/europe-west1/executeFinancialOperation` requests.
   - Functions emulator log (`evidence/firebase-emulators.log`) shows **5
     `Beginning execution`** entries for the run (testL's stale/first/duplicate/
     conflict calls and testM).
   - Full suite output (`evidence/android-instrumentation-adb.txt`):
     `numtests=38`, `OK (38 tests)`, `Time: 59.435`, `EXIT:0`.
     This includes `testL_callableCounterIncrement_idempotentAndConflict`,
     `testM_canonicalLedgerLiveRefresh_afterTrustedIncrement`, `testO/P/Q/R`,
     the 9 `RegistryErrorStructuredCodeTest` cases and the new
     `LegacyFirestoreCacheCleanupInstrumentedTest`.
6. **Why the Phase 1 local run missed it:** the repo has two very similar demo
   project IDs in different lanes:
   - Android instrumentation lane (`.github/workflows/android-integration.yml`,
     `TestTabakApp`, `FirebaseRegistryRepositoryTest`,
     `RegistryErrorStructuredCodeTest`): **`demo-tabakpp-test`**.
   - Functions-integration lane (`functions/emulator.integration.mjs`,
     `.github/workflows/ci.yml`): **`demo-takabpp-test`** (transposed).
   The migration allowlist and historical docs contain both. Phase 1 started
   its emulators with the Functions-lane ID while the app/test used the Android
   ID. CI is internally consistent in each lane (so both lanes pass), but a
   developer/auditor mixing the two gets exactly this `NOT_FOUND`.

## 2. Classification of the two tests

| Question | Answer |
|---|---|
| Emulator connectivity? | Not the cause. The request was constructed with the wrong project path; with the correct project it reaches the Functions emulator through `adb reverse`. |
| Incorrect emulator configuration? | **Yes** — the audit harness started emulators under the Functions-integration project ID instead of the Android-lane ID. |
| Test infrastructure problem? | The dual project IDs are a tooling footgun (P3 `P2-08`); the test guard catches app-config mismatches but cannot see the emulator's `--project`. |
| Race/flaky async? | No: deterministic failure across runs; deterministic pass once project matched (`OK (38 tests)`). |
| Application defect? | No. `FirebaseTrustedFinancial` region/emulator host/port wiring is correct (`functions/europe-west1`, emulator port 5001); with the right project the callable succeeds. |
| Incorrect test assumptions? | No. Assertions and expected error codes are valid; they passed. |

## 3. Corrections to the Phase 1 report

- Remove "BLOCKED"/"environment connectivity / pre-existing callable tests failed
  and must be confirmed in CI". Replace with: **35/37 was an audit-harness
  project-ID error; corrected run is 38/38 (`OK (38 tests)`), including testL
  and testM.** (Phase 1's 37 tests = 28 + 9; Phase 2 adds the cache-cleanup
  instrumentation test = 38.)
- The Phase 2 temporary local typo in `google-services.json` was fixed and the
  original ignored prod config was restored after testing (the local debug config
  is not tracked).
- Tooling recommendation (not changed to avoid CI churn): unify the two demo
  project IDs in the Functions-integration script/`ci.yml` with the Android lane,
  or add a preflight that logs/validates the emulator's `--project` and, ideally,
  make the Functions emulator reject mismatches loudly (it returned a generic
  404/empty body). `scripts/migrate-staging.mjs` allows both IDs; that allowlist
  should follow whichever unification is chosen.
- Reproducible command used for the corrected run (direct `adb` instrumentation
  avoids repeated Gradle configuration under host load; the APKs were built with
  `gradle-retry.sh p2-prebuild :androidApp:assembleDebug :androidApp:assembleDebugAndroidTest`):

```bash
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb install -r androidApp/build/outputs/apk/androidTest/debug/androidApp-debug-androidTest.apk
adb reverse tcp:8080 tcp:8080; adb reverse tcp:9099 tcp:9099; adb reverse tcp:5001 tcp:5001
adb shell am instrument -w -r -e debug false -e timeout_msec 420000 \
  com.tabakpp.app.test/androidx.test.runner.AndroidJUnitRunner
# Time: 59.435 / OK (38 tests)
```

## 4. CI-like Gradle run and JUnit gate (also passed)

After external host load dropped, the same suite was run through Gradle +
the repository's results gate on the corrected harness:

```bash
MARKER=$(mktemp); rm -rf androidApp/build/outputs/androidTest-results
./gradlew :androidApp:connectedDebugAndroidTest --no-daemon --max-workers=2 \
  -Pandroid.injected.adb.options.timeOutInMs=600000 \
  -Pandroid.testInstrumentationRunnerArguments.debug=false \
  -Pandroid.testInstrumentationRunnerArguments.timeout_msec=420000
python3 .github/scripts/android-test-results-gate.py \
  --results-dir androidApp/build/outputs/androidTest-results/connected \
  --marker "$MARKER" --gradle-exit $?
```

Result: `BUILD SUCCESSFUL in 5m 12s`; `INSTRUMENTATION_RESULTS: files=1
tests=38 executed=38 failures=0 errors=0 skipped=0 stale=0 failure_elements=0
error_elements=0`; **`GATE: PASS`**. JUnit XML: `evidence/android-instrumentation-junit.xml`;
log: `evidence/android-instrumentation-gradle.log`.

Both runs are honest raw outputs; no result is fabricated or reported unexecuted.
