# Final implementation summary — IR-02-A release candidate

Phase 4 operationalises the binding product-owner decision **IR-02-A**
(privacy-priority deletion, approved 2026-12-17; see `PRODUCT_DECISION_IR02.md`).
It preserves all verified Phase 1–3 fixes and makes only the changes needed to
finish the Android privacy cleanup, correct pending-mutation detection, add the
one-time upgrade notice and prepare the release candidate. The dormant
Option B backlog (OB-1…OB-17) was not touched.

## 1. What changed

| Area | Change |
|---|---|
| Pending-mutation detection | New `LegacyPendingMutationInspection.kt` classifies each legacy DB as `NONE`/`DETECTED`/`UNKNOWN` by read-only SQLite `COUNT(*)` of `document_mutations`; `aggregatePendingMutationInspections` preserves confirmed detections and incomplete inspection together. Missing table, corrupt/unreadable/inaccessible DB and unsupported schema are `UNKNOWN`, never zero. No payload/path/UID/email is read or logged; row count is a lower-bound diagnostic, not distinct actions. |
| Cleanup result | `LegacyFirestoreCacheCleanup.cleanup` now returns `LegacyCleanupResult`: matched/deleted/failed/remaining files, `NOTHING_TO_DO`/`REMOVED`/`INCOMPLETE`, pending inspection, `sdkClearAttempted`. Removal is confirmed by **filesystem re-scan**, never by `clearPersistence()`'s return value. Deletion failures leave `INCOMPLETE`, retry on next startup, never block launch or reset the app. |
| Notice state | New `LegacyUpgradeNotice.kt`: pure transitions + `LegacyUpgradeNoticeStore` using the existing `tabakpp_prefs` SharedPreferences file with **three booleans only** (`noticePending`, `acknowledged`, `cleanupPending`). Provisional state is written **before** deletion so an interrupted upgrade still shows an accurate notice; clean installs/synchronized upgrades persist nothing; acknowledgement is one-time and never changes cleanup policy. |
| Upgrade notice | New Android Compose `LegacyUpgradeNoticeHost` (in `composeApp/androidMain`), shown from `MainActivity` over the app; Material3 `AlertDialog` with one **OK** action, theme colours, Android string resources (`composeApp/src/androidMain/res/values/strings.xml`), retry variant when cleanup still pending. Wired only after cleanup state is read; no new screens/onboarding. |
| Startup ordering | `TabakApp.onCreate`: `FirebaseApp.initializeApp` → `LegacyFirestoreCacheCleanup.cleanup` (inspection, provisional notice, deletion, re-scan, final state) → `initKoin` (memory-only Firestore). Cleanup never configures a normal client; `clearPersistence()` remains a secondary best-effort call. |
| Logging | Privacy-safe diagnostic counts/status only: `databases`, `inspected`, `detected`, `unknown`, `rowsLowerBound`, `matched`, `deleted`, `failed`, `remaining`, `pendingStatus`, `sdkClearAttempted`, exception class name. No UIDs, emails, paths, payloads or tracking info. "Product decision required" removed; logs reference approved IR-02-A privacy-priority deletion. |
| Backup/restore | Verified `allowBackup="false"`, `fullBackupContent="false"`, and `data_extraction_rules.xml` excluding `root`/`sharedpref`/`database`/`file` from cloud backup and device transfer. If a matching cache is restored by any other means (device clone/ADB etc.), the same startup cleanup removes it; host source guard test added. |
| Release notes / advisory | New `.github/release-notes/v1.0.25.md` (repository convention) and `RELEASE_NOTES.md`: required pre-upgrade advisory text, full Android notes, web notes, short store variants (English; English is the only currently supported application language). |
| Phase 3 records | Status transition recorded in Phase 3 documents: IR-02 pending legacy mutations **BLOCKED → ACCEPTED RESIDUAL RISK**; privacy cleanup **FIXED AND VERIFIED**; historical evidence preserved; accepted data loss never labelled FIXED AND VERIFIED or data preservation. |
| Version | Proposed **v1.0.25** (not present as tag/release); Android `versionName 1.0.25` / derived `versionCode 10025`; release notes file added; no tag/release created. |

## 2. Privacy cleanup invariants (all retained)

1. Cleanup runs after `FirebaseApp.initializeApp` and **before** Koin/normal
   Firestore client configuration; `clearPersistence` is secondary.
2. Legacy `firestore.<app>.<project>.<db>` DBs and `-journal`/`-wal`/`-shm`
   sidecars are removed; actual filesystem state verified by re-scan.
3. New Firestore instances use memory-only persistence
   (`Koin: persistenceEnabled = false`; verified by existing
   `ProductionFirestoreSettingsTest`/Phase 3 runtime).
4. Synchronized server data is never modified (real upgrade rerun verified).
5. Auth state and unrelated preferences/files are preserved (notice store uses
   only three keys in `tabakpp_prefs`; auth prefs separate; tests verify).
6. Cleanup is idempotent (repeated startup/cleanup verified).
7. No legacy mutation replay, importer, persistent recovery DB or cache
   retention is introduced.
8. Narrow `isLegacyFirestoreCacheFile` predicate unchanged; unrelated DBs/files
   preserved (host + on-device tests).
9. Cleanup never transmits legacy cache contents or pending mutations (no
   network path; only counts read/logged locally).
10. Ordinary filesystem deletion only; no forensic/cryptographic secure-erasure
    claim (documented in product decision and residual risks).

## 3. Notice behaviour matrix

| Situation | Notice | Copy variant |
|---|---|---|
| Fresh install, no legacy files | No | — (no preference keys written) |
| Legacy cache, zero pending mutations, removal confirmed | No | — |
| Pending mutations DETECTED (even after confirmed removal) | Yes | Base message |
| Inspection UNKNOWN (corrupt/unreadable/missing table/unsupported) | Yes | Base message |
| Multiple DBs mixed DETECTED + UNKNOWN | Yes | Base message |
| Removal incomplete/failed, or interrupted upgrade | Yes | Retry message if files still remain; base if cleanup later confirmed |
| Restart before OK | Yes (persisted) | Per current cleanup state |
| After OK | No (one-time) | — |
| Later startup after OK, even with repeated detection/retry | No | Cleanup still retries, policy unchanged |
| Synchronized upgrade with cleanup failure (no pending detected) | Yes | Retry message (privacy cleanup incomplete) |

Dismissing via OK/back/outside tap acknowledges the notice; it never changes
deletion/retry policy. Cleanup is never gated on user confirmation.

## 4. Files

Production/UI: `shared/src/androidMain/.../LegacyPendingMutationInspection.kt`
(new), `LegacyUpgradeNotice.kt` (new), `LegacyFirestoreCacheCleanup.kt`
(rewritten), `composeApp/src/androidMain/.../LegacyUpgradeNoticeHost.kt` (new),
`composeApp/src/androidMain/res/values/strings.xml` (new),
`androidApp/src/main/java/com/tabakpp/app/MainActivity.kt` (host wiring),
`TabakApp.kt` (comment/IR-02-A semantics).

Tests: `shared/src/androidUnitTest/.../LegacyPendingMutationInspectionTest.kt`
(new), `LegacyUpgradeNoticeStateTest.kt` (new), `LegacyFirestoreCacheCleanupTest.kt`
(extended), `composeApp/src/androidUnitTest/.../LegacyUpgradeNoticeHostTest.kt`
(new), `androidApp/src/androidTest/.../LegacyFirestoreCacheCleanupInstrumentedTest.kt`
(expanded to 11 tests). Existing Phase 1–3 tests unchanged except fixture
corrections in the new instrumentation test.

Docs/release: `PRODUCT_DECISION_IR02.md`, `FINAL_IMPLEMENTATION_SUMMARY.md`,
`FINAL_VERIFICATION_MATRIX.md`, `RELEASE_NOTES.md`, `RELEASE_CANDIDATE_CHECKLIST.md`,
`DEPLOYMENT_RUNBOOK.md`, `ROLLBACK_RUNBOOK.md`, `POST_RELEASE_MONITORING.md`,
`ACCEPTED_RESIDUAL_RISKS.md`, `FINAL_RELEASE_VERDICT.md`,
`.github/release-notes/v1.0.25.md`, Phase 3 status-transition notes.

## 5. Verification

See `FINAL_VERIFICATION_MATRIX.md` and `evidence/` for exact commands, exit
codes, logs, JUnit XML, UI notice screenshots and real-upgrade rerun. The full
matrix was rerun on the candidate tree: web unit 709, contract 96, rules 257
(unchanged); shared host **278** (+16 new); compose host **90** (+4 notice UI
tests); androidApp 2; Android instrumentation **51** (+10 cleanup/notice tests);
functions 77 + 30/30; PWA 27; a11y 0; coverage 72.18/65.79/66.36/75.57. Real emulator-only v1.0.24 upgrade scenarios were repeated with the
candidate APK (pending/clean/failure/notice). No unexecuted test is reported as
passing.

## 6. Final sign-off corrections (RC-01, RC-02)

**RC-01 — durable notice state.**
- `LegacyUpgradeNoticeStore` now writes through an injectable persistence
  boundary whose SharedPreferences implementation uses synchronous
  `Editor.commit()` (not `apply()`) and returns `Boolean`; every mutator
  (`markCleanupStarted`, `recordCleanupResult`, `acknowledge`) reports whether
  the new state was durably committed. No retry loop is used; the write is a
  tiny three-boolean update so startup is not blocked indefinitely.
- `LegacyFirestoreCacheCleanup` commits the pre-deletion marker **before**
  deleting any file. If commit fails, it logs a privacy-safe warning
  (`notice state could not be durably persisted at stage=pre-deletion`), still
  performs the approved privacy-priority deletion, and records
  `preDeletionNoticePersisted=false`/`noticeStatePersisted=false` in the
  result. The notice UI similarly logs a privacy-safe warning if
  acknowledgement cannot be committed.
- Residual limitation (documented): if the device cannot persist preferences,
  the marker is not durable and the notice may not survive process death; no
  in-memory state is claimed as durable. Cleanup/deletion policy is unchanged.
- Tests: new `LegacyUpgradeNoticeStoreTest` (injectable fake persistence:
  restart survival, commit-failure reporting/no-throw, no-op no-write);
  on-device interruption marker verified on disk in
  `shared_prefs/tabakpp_prefs.xml` before deletion with a new store instance
  observing it; on-device prefs-directory failure proves deletion still
  proceeds and returns `preDeletionNoticePersisted=false`; Robolectric UI tests
  remain green.

**RC-02 — failed filesystem inspection.**
- `scanLegacyCacheFiles` now returns `LegacyCacheScan(files, scanComplete,
  databaseDirectoryListFailed, frameworkDatabaseListFailed)`. A missing
  `databases/` directory is confirmed absence; an existing directory whose
  `listFiles()` returns null (permission/I/O) or a throwing
  `Context.databaseList()` sets `scanComplete=false`. Failed scans are never
  treated as "nothing to do" or confirmed removal.
- Pure `legacyCleanupOutcome(...)` returns `INCOMPLETE` whenever the initial or
  final scan is incomplete, remaining files exist or deletion failed; only a
  complete final scan with no remaining files and zero failures confirms
  `REMOVED`, and only a complete empty scan yields `NOTHING_TO_DO`.
- INCOMPLETE retries on the next startup, shows the retry notice, logs
  privacy-safe scan booleans/counts, never blocks launch, and leaves the narrow
  file-matching predicate unchanged.
- Tests: pure `LegacyCleanupScanDecisionTest`; on-device unreadable
  `databases/` test proves `INCOMPLETE` (matched 0, scan incomplete, notice
  retry) rather than `NOTHING_TO_DO`, then retry after permission restore
  confirms `REMOVED`; source guards ensure scan completeness is used.

Affected verification re-run after these corrections: shared host **291/291**
(+13 RC tests), compose host **90/90**, androidApp **2/2**, Android
instrumentation **54/54** with `GATE: PASS`, lint **0 errors/8 warnings**,
debug + release APK compilation passed. Full-matrix values in
`FINAL_VERIFICATION_MATRIX.md`; prior Phase 1–3 fixes unchanged.
