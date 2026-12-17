# Android real upgrade and pending-write verification (IR-02)

> **Phase 4 update (2026-12-17):** the product owner approved **IR-02-A (privacy-priority deletion)**; the pending-write trade-off below is now an **ACCEPTED RESIDUAL RISK** (not BLOCKED). Phase 4 adds explicit NONE/DETECTED/UNKNOWN inspection, filesystem-verified removal/retry reporting, a localized one-time upgrade notice and release notes; see `../audit-2026-12-17-phase4/`. Historical Phase 3 observations are preserved.

Environment: Android emulator AVD `aus_qa_api37` (API 37, `emulator-5554`), Linux
x86_64, JDK 21, Gradle 9.9.3, firebase-tools emulators (Firestore 8080, Auth
9099) on project **`demo-tabakpp-test`**, `adb reverse` for device→host. No
production project, data or credentials were touched. A physical device that
happened to be attached (`31071FDH2007WT`) was **never** used; every command was
pinned to `-s emulator-5554` (its accidental `adb reverse` entries were removed).

## 1. Builds used

| Build | How produced | SHA-256 |
|---|---|---|
| Legacy **v1.0.24** emulator-only | `git worktree add /tmp/tabakpp-legacy f83c11a`; minimal bootstrap patch (`LegacyQualification.kt` + `TabakApp.kt` + demo debug `google-services.json`): point GitLive Auth/Firestore at loopback emulators, sign in an emulator Auth user, write representative data through the **unmodified v1.0.24 repository**, opt-in offline queue mode via `files/queue_test`. **Persistence stays at the released v1.0.24 default (enabled)** and no write path was altered. Patch: `evidence/legacy-build/legacy-emulator-only.patch`; APK `28 MB`. | `e6791cb00a30437b15db86fd1bb261f1943646df87d8f1cc7d92510d3c2e60c7` |
| Fixed app emulator-only | Current Phase 3 tree; temporary build-only `EmulatorQualificationConfig` (`Auth.useEmulator`, `Firestore.useEmulator`) called **after** `LegacyFirestoreCacheCleanup.cleanup` and before `initKoin`; production `TabakApp.kt` restored afterwards (not committed). | `65ff5177893c52011157148d21da663ac55b5d6dad2fc21eab4e3618d3c6a84d` |

Both are debug APKs signed with the same local debug keystore, same
`applicationId` (`com.tabakpp.app`), so `adb install -r` performs a real
in-place upgrade without clearing data. Build logs: `evidence/legacy-build/`.

Legacy seed (`evidence/legacy-offline-queue.log`, `legacy-server-before-pending.json`):
`ensureUserDocument("Legacy Upgrade User")`, two trackers (`cig0` limit 10,
`coffee0` limit 5), three counter writes on `2026-12-16` (cig 3, coffee 2), one
manual log on `2026-12-15`, avatar meta write. Server docs verified by REST.

## 2. Real legacy cache creation (not synthetic files)

After the first legacy launch, `run-as com.tabakpp.app ls -la databases` showed
the **real Firestore SDK-generated** persistent cache:

```
-rw-rw---- 1 u0_a235 u0_a235 159744 2026-12-17 04:42 firestore.%5BDEFAULT%5D.demo-tabakpp-test.%28default%29
-rw-rw---- 1 u0_a235 u0_a235      0 2026-12-17 04:42 firestore.%5BDEFAULT%5D.demo-tabakpp-test.%28default%29-journal
```

Copied DB: `evidence/legacy-pending-sqlite/firestore-synced-before-queue.db`
(SQLite 3, user_version 18, `remote_documents=7`, `document_mutations=0`).
This confirms the `firestore.<app>.<project>.<db>` naming from `firebase-firestore`
27.2.0 and `LegacyFirestoreCacheCleanup`'s predicate against real SDK output.

## 3. Requirement-by-requirement results

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Upgrade with all writes synchronized | **PASS** — clean legacy seed, `adb install -r` new APK over it, launch: `Legacy Firestore cache cleanup: matched=2 deleted=2 failed=0 pendingMutations=0 sdkClearAttempted=true`; `databases/` empty; server counts preserved (`cig=10.0 coffee=6.0` before and after); UI showed signed-in data; new tap → server `cig=11.0 rev=2`, `databases/` still empty. | logcat `clean upgrade`; `ir02-cleanup-pending-log`; `home-after-clean-upgrade.png`; `server-user-after-upgrade.json` |
| 2 | Every supported legacy path that can create queued/unsynchronised writes | **Investigated** — v1.0.24 plain writes have **no online guard** in the ViewModel: `addTracker` → `addConfig` (`set`), `updateTracker` → `updateConfig` (`set merge`), `updateProfile` → `updateProfileSettings` (`updateFields`), `updateAvatar` → `updateAvatar` (`set`), plus startup `migrateAvatarToProfileMeta` (`set`). These queue offline. Transactions (`updateLiveCounter`, `closeDay`, manual log edits, `adjustCounterAtomic`, `updateHistoricalDay`, `deleteConfig`/reorder/delete) either have online guards or fail offline (`UNAVAILABLE`) and do **not** queue. Web v1.0.24 has memory-only persistence (no durable pending writes across close). | source review + `legacy-offline-queue.log` |
| 3 | Upgrade with outstanding queued writes (if reachable) | **REACHABLE & EXECUTED** — with emulators kept running and only `adb reverse` removed (device offline), queue mode produced 3 queued mutations in `document_mutations`: `users/<uid>/configs/cig0`, `users/<uid>` (profile), `users/<uid>/meta/profile`; the attempted transaction failed `UNAVAILABLE` and was not queued. Server still had old values (`config name=Cigarettes limit=10`). After upgrade: cleanup logged `IR-02: legacy cache holds 3 unsynchronised mutation(s)... deleting cache as privacy-priority` + `matched=2 deleted=2 failed=0 pendingMutations=3`; DB/sidecars removed; pending edits are not on the server (they were never synced and the new client cannot replay them). | `legacy-offline-queue.log`, `legacy-pending-sqlite/firestore-with-3-pending-mutations.db`, `ir02-pending-cleanup-log.txt` |
| 4 | Upgrade without clearing application data | **PASS** — `adb install -r` over the installed legacy app; prefs/Auth session/data retained (UI signed in as the same legacy UID after launch). No `pm clear` before upgrades (only before re-seeding in later scenarios). | screenshots + logs |
| 5 | Preservation of synchronized server data | **PASS** — after upgrade REST showed user/profile/configs/day/manual log present (HTTP 200); UI showed Cigarettes 3/10, Coffee 2/5, spent 1.50 €; clean-sync run preserved cig10/coffee6; manual log `2026-12-15_M…` remained. | `server-user-after-upgrade.json`, `home-after-upgrade.png` |
| 6 | Removal of legacy SQLite DBs and sidecars | **PASS** — `matched=2` (DB + `-journal`) deleted; `-wal`/`-shm` were not created by this SDK run but are covered by the predicate and host tests; `databases/` empty after clean, pending and retried runs. | logcat + `ls` outputs |
| 7 | New writes do not recreate persistent caches | **PASS** — after several new-app writes (counter taps), `databases/` remained empty; server counts/rev updated (`3→4`, then `10→11 rev=2`). | logcat/server/`ls`; `home-after-clean-upgrade.png` |
| 8a | Sign-out | **PASS** — profile menu → confirm Sign out → Auth screen; `databases/` empty; no `firestore.*` files created. | `signed-out.png`, `signed-out-authscreen.png` |
| 8b | Account switching | **PASS** — signed in a second Auth user (`second-user@example.test`); app showed fresh empty state ("Start tracking"/"CREATE TRACKER"), no first-user data; `databases/` empty; switched back to legacy user and saw preserved data. | `account-switch-second-user.png` |
| 8c | Account deletion | **PASS** — Settings → DELETE ACCOUNT → password confirm; Auth emulator login for second user returned `EMAIL_NOT_FOUND`; app returned to sign-in; `databases/` empty. | `delete-account-dialog.png`, `after-account-deletion.png` |
| 8d | Offline restart | **PASS** — with `adb reverse` removed and app force-stopped, new app launched offline (showed "Network error. Check your connection."), did **not** crash, `databases/` empty; re-adding reverse restored data on the home screen. | `offline-restart.png` |
| 9 | Asynchronous `clearPersistence` does not race with app initialization | **VERIFIED BY ORDERING + RUNTIME** — cleanup completes the synchronous sweep before `EmulatorQualificationConfig`/Koin create a Firestore client; `sdkClearAttempted=true`; runtime showed no crash, no SQLite recreated, no Firestore error in logcat. `clearPersistence()` is intentionally not awaited; its SDK `executeIfShutdown` semantics mean if it runs after client start it fails harmlessly (`FAILED_PRECONDITION`), and if it runs first the sweep has already removed the files. Residual: no artificial worst-case scheduling injection was added; a race that leaves a client-created DB cannot occur because the new client uses memory persistence. | logcat + source ordering |
| 10 | Cleanup failure handling | **PASS** — legacy DB present, `run-as chmod 555 databases`, upgrade/launch: `matched=2 deleted=0 failed=2 pendingMutations=0 sdkClearAttempted=true`; app still launched; files remained. After `chmod 755` + relaunch: `matched=2 deleted=2 failed=0`; `databases/` empty; UI/data intact. | failure/retry logcat, `cleanup-failure.png` |

## 4. Exact trade-off: pending legacy writes vs privacy cleanup

**Confirmed conflict.** A supported v1.0.24 user can edit tracker settings,
profile or avatar while offline; those plain writes are queued in the legacy
Firestore SQLite DB (`document_mutations`). The released v1.0.24 UI does not
block those edits offline. If the app is killed before reconnecting and then
upgraded, the new client:

- has no mechanism to read or replay the old `document_mutations` (different
  persistence layer; new client is memory-only by design — SEC-01/Phase 1); and
- deletes the legacy DB for privacy (posture: no unencrypted historical cache
  may survive upgrade/sign-out/account deletion).

The 3 queued mutations observed here were therefore **discarded** during
cleanup. This was not silent: the new `LegacyFirestoreCacheCleanup` counts
`document_mutations` read-only, logs a warning with the count, and includes
`pendingMutations` in the cleanup summary. **Preserving these mutations is not
possible in the new client without building an unsupported legacy-mutation
importer or shipping the old Firestore persistence engine.** Options:

- **A (current, privacy-priority):** delete the legacy cache including pending
  mutations; document that offline edits unsynced before upgrade are lost; warn
  users (release notes / in-app upgrade notice if desired). *Requires explicit
  product acceptance of this data-loss trade-off.*
- **B (retain-for-downgrade):** if pending mutations exist, skip/rename the DB
  instead of deleting. This preserves a downgrade recovery path but leaves user
  data (and the queued edits) on disk indefinitely and leaves the new app unable
  to show/sync them — a privacy regression against SEC-01.
- **C (pre-upgrade flush):** require old-app users to open the app online and
  sync before upgrading (e.g., staged rollout/notice); not enforceable for
  sideloaded/auto-updated installs.
- **D (importer):** build a tested legacy SQLite→new-client mutation migration;
  large, risky, and conflicts with "smallest justified change" for this release.

**Required decision:** product owner must explicitly accept **Option A**
(privacy-priority deletion of unsynchronised legacy edits, with detection log
and user-facing note) for this release, or choose B/C/D and fund the associated
work. Without that decision, IR-02's pending-write sub-item is **BLOCKED** and
the release must not proceed as-is. No unsynchronised writes are silently
discarded without the warning and this documentation.

## 5. What this does and does not prove

- It uses the **real** released v1.0.24 repository code and the real Firestore
  Android SDK with persistence enabled to generate the cache — not synthetic
  dummy files. The only legacy-build changes are emulator endpoints and the
  seed/queue bootstrap (patch archived).
- It is **not** a Play Store/real-device upgrade and does not test a production
  APK or real production project; no production access was permitted.
- The legacy seed/queue hooks are emulator-only and are not part of the
  shipped app; the fixed app APK was built with a temporary emulator endpoint
  hook that is not committed.
- Failure handling was tested by making the `databases/` directory read-only,
  not by simulating every possible filesystem/SDK failure (e.g., ENOSPC, SELinux
  denial); the cleanup catches exceptions and never blocks launch.
- Real old-device performance/thermal behaviour was not measured.
