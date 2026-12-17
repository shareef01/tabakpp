# Final verification matrix — Phase 4 / v1.0.25 release candidate

> **RC-01/RC-02 correction re-runs (final sign-off):** after the reviewer's
> narrow corrections, affected gates were re-executed on the corrected tree:
> shared host **291/291** (21 suites; +13 RC tests), compose host **90/90**
> (unchanged tests), androidApp **2/2**, Android instrumentation **54/54**
> (`GATE: PASS`; 14 cleanup/inspection/notice tests + 9 error-map + 31 repo),
> lint **0 errors/8 warnings**, debug + release APK compilation **BUILD
> SUCCESSFUL** (7m19s combined), `git diff --check` clean. Web, Functions,
> PWA/a11y, rules and iOS sources were not changed by RC-01/RC-02 and their
> Phase 4 results below remain the last executed evidence (not re-run for the
> RC corrections). Exact corrected candidate hash is in `CANDIDATE_COMMIT.txt` /
> `evidence/git-log.txt`.

Environment: Linux x86_64, Node v24.22.3/npm 11.19.1, JDK 21, Gradle 9.9.3,
firebase-tools, Playwright Chromium 159, Android SDK 37 + AVD `aus_qa_api37`
(`emulator-5554`), emulator project `demo-tabakpp-test`. Base `f83c11a`;
Phase 3 HEAD `8a081bc`; Phase 4 candidate content commit recorded in
`CANDIDATE_COMMIT.txt` / `evidence/git-log.txt`. Raw artifacts: `evidence/`.
Executed on the final implementation tree; unexecuted items are marked NOT RUN
and never counted as pass. No production access; no push/merge/tag/deploy.

| # | Gate | Command | Result |
|---|---|---|---|
| W1 | Web lint | `cd webApp && npm run lint` | **PASS** — 0 errors/0 warnings (`web-lint.log`) |
| W2 | Web unit | `npm run test:run` | **PASS** — **709/709**, 42 files (`web-unit.log`) |
| W3 | Domain contract | `npm run test:contract` | **PASS** — **96/96** (`web-contract.log`) |
| W4 | Rules + emulator | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.js` | **PASS** — **257/257**, 7 suites; JUnit XML **257** tests, 0 failures/errors/skips (`web-rules-junit-final.xml`) |
| W5 | Coverage | `npm run coverage` | **PASS (non-gating)** — 72.18% stmts / 65.79% branch / 66.36% funcs / 75.57% lines, 709 tests (`web-coverage-final.log`, clover) |
| W6 | Build | `npm run build` | **PASS** — 45 precache / 2291.23 KiB (`web-build.log`) |
| W7 | PWA regression | `npm run test:pwa` | **PASS** — 27/27 scenarios, Chrome 159 (`pwa-regression.log`) |
| W8 | Automated a11y | `npm run test:a11y` | **PASS** — 0 axe violations, 16 combos, 200% reflow (`a11y.log`) |
| W9 | Web prod audit | `npm run audit:prod` | **PASS** — 0 vulnerabilities (`web-audit-prod.log`) |
| F1 | Functions unit | `cd functions && npm test` | **PASS** — **77/77** (`functions-unit.log`) |
| F2 | Functions integration | emulators correct project; `GCLOUD_PROJECT=demo-tabakpp-test node emulator.integration.mjs` | **PASS** — **30/30 suites** (`functions-emulator-integration.log`) |
| F3 | Functions audit | `npm audit --omit=dev --audit-level=high` | **PASS (high/critical)** — 7 moderate, `npm audit fix` available, not applied (`functions-audit.log`) |
| K1 | Shared host | `:shared:testDebugUnitTest` | **PASS** — **291/291**, 21 suites (RC re-run; `rc-host-tests.log`); includes 4 inspection, 10 notice-state, 5 store-persistence tests, 5 scan-decision tests, cleanup-source guards |
| K2 | Compose host | `:composeApp:testDebugUnitTest` | **PASS** — **90/90**, 17 suites; includes 4 Robolectric upgrade-notice UI tests (unchanged tests; re-run in RC host invocation) |
| K3 | androidApp host | `:androidApp:testDebugUnitTest` | **PASS** — **2/2** |
| K4 | Android lint | `:androidApp:lintDebug` | **PASS** — 0 errors, 8 warnings (`android-lint-debug.txt`; RC build `rc-build.log` BUILD SUCCESSFUL 7m19s with debug/test/release) |
| K5 | Android builds | `:androidApp:assembleDebug` / `assembleRelease` | **PASS** — corrected debug sha256 `3ae0bb71…`; unsigned release sha256 `8d1c1486…` (`android-apk-sha256.txt`; local qualification only, not production signing) |
| K6 | iOS klib compile | `:shared:compileKotlinIosSimulatorArm64 :composeApp:compileKotlinIosSimulatorArm64` | **PASS** — BUILD SUCCESSFUL 18 s (`ios-compile.log`); compile only, NOT native iOS release qualification |
| A1 | Android instrumentation | `ANDROID_SERIAL=emulator-5554 ./gradlew :androidApp:connectedDebugAndroidTest …`; `android-test-results-gate.py` | **PASS** — **54/54**, failures=0 errors=0 skipped=0, **GATE: PASS** (`rc-instrumentation-gradle.log`, `rc-instrumentation-junit.xml`; 31 repo + 9 error-map + **14** legacy cleanup/inspection/notice tests) |
| A2 | Device pinning | `ANDROID_SERIAL=emulator-5554`, `adb devices` | **PASS** — only AVD used; no physical device attached/used in Phase 4; emulator stopped via `adb emu kill` and verified gone (`pgrep qemu-system` empty) |
| C1 | CI helper self-tests / pins / lockfile | scripts + validators | **PASS** — see `ci-selftests.log` / matrix note; 5 self-tests, 28 pins, lockfile, release-note path consistency |
| C2 | `git diff --check` | repo | **PASS** — no output |
| U1 | Real v1.0.24 upgrade — pending legacy mutations + notice | emulator-only legacy APK → offline queue (`adb reverse` removed) → candidate APK over it | **PASS** — legacy DB `document_mutations=3`; upgrade logs `inspection DETECTED (databases=1 inspected=1 detected=1 unknown=0 rowsLowerBound=3)` + `outcome=REMOVED matched=2 deleted=2 failed=0 remaining=0 pendingStatus=DETECTED`; DB/sidecars gone; server synced data preserved (`Cigarettes limit=10`, `cig=3.0 coffee=2.0`); pending offline edits absent (expected under IR-02-A); **notice shown** ("Privacy protection update" + exact copy + OK), prefs three booleans only; OK → acknowledged; restart → no notice; new tap → server `cig=1.0 rev=1`, `databases/` empty. |
| U2 | Real upgrade — clean synchronized | legacy seed online → candidate over it | **PASS** — `inspection NONE (databases=1 inspected=1 detected=0 unknown=0 rowsLowerBound=0)`; `outcome=REMOVED matched=2 deleted=2`; **no notice**; DBs gone; synced server data preserved. |
| U3 | Real upgrade — cleanup failure + retry notice | legacy seed → `chmod 555 databases` → candidate → OK → `chmod 755` → relaunch | **PASS** — first launch: `inspection NONE`, `outcome=INCOMPLETE matched=2 deleted=0 failed=2 remaining=2`; DB remains; **retry copy** shown; prefs `noticePending=true cleanupPending=true`; OK ack; second launch: `outcome=REMOVED matched=2 deleted=2 remaining=0`; DBs gone; no notice; prefs `acknowledged=true cleanupPending=false`; app works. |
| U4 | Offline startup after upgrade | remove `adb reverse`, force-stop/launch candidate | **PASS** — app launches offline (Track/History/Settings visible), `databases/` empty; re-adding reverse reconnects and shows synced counts. |
| U5 | Sign-out / account switch / account deletion | Phase 3 real AVD evidence (`../audit-2026-12-17-phase3/evidence/`) + Phase 4 host/instrumentation tests for prefs/auth preservation | **PASS (carried + regression-tested)** — Phase 4 changes do not alter auth/account flows; `cleanupDeletes…` verifies unrelated/auth-like prefs preserved; notice store separate booleans; Phase 3 real AVD flows verified no cache recreated. (Phase 4 did not repeat the full UI account-deletion script on the candidate; see limitations.) |
| U6 | Async `clearPersistence` race / new persistence | runtime + `ProductionFirestoreSettingsTest` + DB state | **PASS** — sweep before Koin; `sdkClearAttempted=true`; filesystem re-scan authoritative; after upgrade/writes `databases/` stays empty; no SQLite recreated. Artificial worst-case scheduling not injected (residual). |
| U7 | Backup/restore config | source/manifest + host guard test | **PASS** — `allowBackup=false`, `fullBackupContent=false`, extraction rules exclude root/sharedpref/database/file; restored matching cache handled by same startup cleanup. |
| RC-01 | Durable pre-deletion notice state | `LegacyUpgradeNoticeStoreTest` + on-device tests | **PASS** — synchronous `commit()` before deletion; interrupt marker verified in `shared_prefs/tabakpp_prefs.xml` on disk with new store instance observing pending; commit failure returns false, cleanup still deletes and reports `preDeletionNoticePersisted=false`/`noticeStatePersisted=false`; no in-memory durability claim; residual documented (`R-23`). |
| RC-02 | Failed filesystem inspection | `LegacyCleanupScanDecisionTest` + on-device unreadable-dir test | **PASS** — unreadable `databases/`: `INCOMPLETE`, matched 0, `scanComplete=false`, dir/framework failure flagged, notice retry, never `NOTHING_TO_DO`/`REMOVED`; retry after restore → `REMOVED`; pure decision tests cover incomplete initial/final scans; residual `R-24`. |

## Test timing notes

- Mobile rerun: BUILD SUCCESSFUL in 3m47s (tests + lint + debug + release);
  iOS compile 18 s.
- Android instrumentation: BUILD SUCCESSFUL in 2m, 51/51, GATE PASS.
- Real upgrade logs/screenshots: `ir02a-*`, `legacy-*` in `evidence/`.

## Not run / limitations

- Real Play/real-device production upgrade (emulator-only patched v1.0.24 build;
  no production APK/project access).
- Full UI sign-out/account-switch/deletion script was run on the Phase 3 build,
  not repeated end-to-end on the Phase 4 candidate; Phase 4 covers the changed
  paths (prefs/notice/cleanup) via host + on-device tests and reran offline
  startup. No auth/account code changed in Phase 4.
- Complete real-SDK reconnect (`disableNetwork`→`enableNetwork`) not automated;
  offline startup + cache/pending probes + hook tests only.
- Browser background timer throttling; 1500 ms is bounded fallback, not SLA.
- Manual TalkBack/VoiceOver/Safari/real-device matrix; automated axe + Robolectric
  Compose UI tests.
- Native iOS runtime; only klib compile.
- Functions 7 moderate advisories; not upgraded.
- Option B dormant backlog OB-1…OB-17; not remediated, must stay disabled.
- Production config checks (Spark/LEGACY, no functions/App Check, backup policy)
  require human operator access; assigned in `DEPLOYMENT_RUNBOOK.md`.
- Staged Android rollout unsupported by existing GitHub Releases distribution;
  documented.
