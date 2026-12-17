# 04 — Android persistent cache, upgrade privacy and erasure

Phase 2 challenge to Phase 1 SEC-01. Sources: `evidence/android-cache/`,
`shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt`,
`shared/src/androidUnitTest/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanupTest.kt`,
`androidApp/src/androidTest/java/com/tabakpp/app/data/LegacyFirestoreCacheCleanupInstrumentedTest.kt`,
`shared/src/commonMain/kotlin/com/tabakpp/app/di/Koin.kt`, `TabakApp.kt`,
`FirebaseRegistryRepository.kt`, `FirebaseAuthRepository.kt`, `PRIVACY.md`.

## 1. Phase 1 gap (confirmed)

Phase 1 (`1347c06`) changed Koin to
`Firebase.firestore.apply { setSettings(persistenceEnabled = false) }`. That is
**prevention only**: it selects `MemoryPersistence` for new sessions and writes
no new SQLite cache. It does **not delete** a cache that already exists from an
installed v1.0.24 (or earlier) build, and it does not affect `clearLocalCache()`'s
existing failure mode (calling `clearPersistence()` against a running client
returns `FAILED_PRECONDITION`, which was swallowed).

Verified from the shipped SDK bytecode (`firebase-firestore` 27.2.0, also 27.1.0
and 26.6.0 — all versions used by v1.0.x tags):

- `SQLitePersistence.databaseName(appName, databaseId)` =
  `"firestore." + URLEncoder.encode(appName) + "." + URLEncoder.encode(project) + "." + URLEncoder.encode(dbId)`.
  Default app `[DEFAULT]` → `%5BDEFAULT%5D`; default DB `(default)` → `%28default%29`.
  Production cache file: `firestore.%5BDEFAULT%5D.<project>.%28default%29`
  under `<dataDir>/databases/`, plus `-journal`, `-wal`, `-shm`.
- `FirebaseFirestoreSettings.Builder()` defaults `persistenceEnabled = true`
  (100 MB cache). v1.0.24 Koin had `single { Firebase.firestore }` with no
  settings override, so every installed v1.0.24 production app wrote this cache.
- With `persistenceEnabled = false`, `ComponentProvider.defaultFactory` creates
  `MemoryComponentProvider` → `MemoryPersistence`; **no code deletes pre-existing
  SQLite files**.
- `clearPersistence()` deletes only the current app/DB database, `-journal` and
  `-wal` (27.2.0 does not remove `-shm`) and only while no client is running.

Thus on upgrade from v1.0.24 to a Phase 1 build, a signed-out/deleted account's
previously synced Firestore documents (counts, days, logs, configs) remain on
disk in the app-private databases directory indefinitely. On Android the app's
data dir is protected by device encryption/OS sandbox, but local erasure was
incomplete and contradicted the intended SEC-01 privacy posture.

## 2. What was implemented (Phase 2)

New `LegacyFirestoreCacheCleanup` (Android-only, `shared/src/androidMain`):

- Pure `isLegacyFirestoreCacheFile(name)` matches `firestore.<app>.<project>.<db>`
  (+ `-journal`/`-wal`/`-shm`) and rejects `firebase-auth`, `tabak.db`,
  `firestore_backup`, `firestore.db`, two-component names, paths, etc.
- `cleanup(context)` runs in `TabakApp.onCreate()` **after**
  `FirebaseApp.initializeApp(this)` and **before** `initKoin`:
  1. Enumerates `<dataDir>/databases` and `context.databaseList()`; deletes every
     matching legacy cache file from **all** app names/projects/database ids
     (covers old debug/QA/staging-style configs under the same package).
  2. Best-effort secondary `FirebaseFirestore.getInstance().clearPersistence()`
     only when files were matched. This runs while no client is configured
     (verified `getInstance()` does not start the client; `clearPersistence`
     uses `executeIfShutdown`); the Task is not awaited, the synchronous sweep
     already erased everything.
  3. Logs one line with counts only (`matched/deleted/failed`), never paths,
     project ids or user data; never throws; fresh install and subsequent
     launches are no-ops.
- Koin's `persistenceEnabled = false` remains the ongoing prevention.
- `TestTabakApp` is unchanged; instrumentation still configures the emulator
  itself.

Ordering contract is enforced by a host source guard; an on-device
instrumentation test creates real `firestore.*` files + sidecars and a decoy
unrelated database in the app's databases directory, invokes the production
cleanup, asserts legacy files are gone, the decoy remains, and a second invoke
is idempotent.

## 3. Verification

| Check | Result |
|---|---|
| SDK bytecode: filename/location/defaults/clearPersistence | Verified (`evidence/android-cache/sdk-inspection.txt`) |
| Host tests: predicate positives/negatives, mechanism guard, `TabakApp` ordering | **5/5 pass** (also 8/8 with existing production guards) |
| Full Kotlin host suite (`:shared:testDebugUnitTest` alias → host) | **PASS** (see 10) |
| On-device instrumentation cleanup test | **PASS** (see 10; real files created/deleted under `/data/data/com.tabakpp.app/databases`) |
| Real upgrade from installed v1.0.24 APK with persisted data | **Not executed** (v1.0.24 debug build does not point at the emulators; an old-device test would need a seeded on-device cache or an instrumented old build). The instrumentation test exercises the same cleanup path against the same filesystem/SDK naming. Verification status: **FIXED AND VERIFIED at unit+instrumentation level; real-APK upgrade remains a CI/device check.** |

## 4. Other local data and logging

- **Firebase Auth** stores the refresh/ID token in app-private SharedPreferences
  until sign-out; sign-out and account deletion clear it (existing flows tested).
  A wiped-but-Auth-retained account (documented tombstone recovery) stays signed
  in until re-auth/delete; the profile is a minimal tombstone and all data
  subcollections are gone. Offline startup after sign-out has no Auth session and
  no Firestore cache (new builds).
- **Local settings**: web localStorage `tabak_accent_last`/`tabak_build_id`,
  sessionStorage auth-intent flags; Android `LocalSettings` (accent/build id /
  preferences) — no consumption history or PII. No Room/SQLite databases of the
  app's own, no analytics/crash SDK, no external storage writes.
- **Diagnostic logs**: production Android sources contain no `Log.*` calls except
  the new cache-cleanup count line (no paths/PII); web `console.error` may include
  SDK error objects in devtools (documented residual, never transmitted). Test
  sources log test UIDs only.
- **Secure-erase caveat**: `File.delete()` is logical deletion, not cryptographic
  sanitisation (flash remanence/backups/forensics out of scope). It matches the
  SDK's own `clearPersistence` semantics; device file-based encryption is the
  at-rest boundary. This distinction is stated in `PRIVACY.md`? (Recommendation:
  add one clause that deletion is logical and OS-encryption-backed; tracked as
  documentation residual.)

## 5. Residual risk

- Real-APK upgrade verification is not executed locally (instrumentation test
  approximates it). Confirm in CI/device once.
- Synchronous directory listing/deletion on first launch after upgrade is small
  and bounded; non-root deletion failures are logged and retried next launch.
- If an app cannot delete a legacy file (I/O/permission), it remains; no
  escalation/force-delete.
- Preferences/Auth local state is cleared by sign-out/delete flows, not by the
  cache sweep; an Auth-retained tombstone is the documented wipe-recovery state.
- Logical deletion ≠ secure erase.
