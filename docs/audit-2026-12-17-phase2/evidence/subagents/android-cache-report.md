# Phase 2 — Android legacy Firestore cache cleanup (SEC-01 upgrade residual)

Branch: `audit/2026-12-17` · Author: `android-cache` subagent · No commit/push made.
Scope respected: no edits to `firestore.rules`, `webApp/**`, `RegistryViewModel`, `FirebaseRegistryRepository`, `TestTabakApp`, `docs/**`, or `ProductionFirestoreSettingsTest` (unchanged, not weakened).

## 1. Result

Implemented an Android-only, best-effort startup cleanup that deletes every pre-existing legacy Firestore SQLite cache database (`firestore.*` plus `-journal`/`-wal`/`-shm`) from the app's private databases directory **after `FirebaseApp.initializeApp(this)` and before `initKoin`**. This addresses the gap left by `1347c06`: `persistenceEnabled = false` prevents future on-disk writes but does **not** delete files already written by installed v1.0.24 (and earlier) builds.

- Prevention (ongoing): unchanged — `shared/src/commonMain/kotlin/com/tabakpp/app/di/Koin.kt:31` still sets `persistenceEnabled = false`.
- Deletion (upgrade): new `LegacyFirestoreCacheCleanup.cleanup(context)` wired at `androidApp/src/main/java/com/tabakpp/app/TabakApp.kt:29`, called once per process start; fresh install with no matching files is a no-op; idempotent on subsequent launches.

## 2. Files changed

| File | Change |
|---|---|
| `shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt` (new, 130 lines) | Pure selection predicate + cleanup object. Prefix/sidecars L20–L22; `isLegacyFirestoreCacheFile` L33–L41; `LegacyFirestoreCacheCleanup` object L59–L130; `cleanup` L63–L103; SDK `clearPersistence()` L90–L92; log L94–L98; directory + `databaseList()` sweep L105–L129. |
| `androidApp/src/main/java/com/tabakpp/app/TabakApp.kt` (modified) | Import L5; `LegacyFirestoreCacheCleanup.cleanup(this)` L29, immediately after `FirebaseApp.initializeApp(this)` L24 and before `initKoin {` L30. |
| `shared/src/androidUnitTest/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanupTest.kt` (new, 146 lines) | 5 host tests: sidecar/DB selection L41–L55; other apps/projects/DB ids L58–L73; negative cases L76–L100; mechanism guard L103–L114; `TabakApp.onCreate` ordering source guard L121–L146. |

No other files modified. No new dependencies; no Room; no admin credentials; no use of `RegistryRepository.clearLocalCache()` interface/fakes.

## 3. Cleanup semantics

**Ordering guarantee**
- `TabakApp.onCreate()` calls, in order: `super.onCreate()`, `FirebaseApp.initializeApp(this)`, `LegacyFirestoreCacheCleanup.cleanup(this)`, `initKoin { androidContext(...) }`.
- Cleanup runs before Koin exists, so before any `Firebase.firestore` injection / `setSettings(...)` / first Firestore operation. Koin's Firestore singleton is lazy; no client is configured or has SQLite open during the sweep.
- Why after `FirebaseApp.initializeApp`: the optional SDK `clearPersistence()` resolves the default app/project. `FirebaseInitProvider` may already have initialized the default app before `Application.onCreate`, which is compatible.
- `TestTabakApp` is a separate `Application` (`androidTest`) and does not invoke `TabakApp.onCreate`, so instrumentation harness behavior is unchanged.

**What is deleted (primary mechanism)**
- Enumerates `<dataDir>/databases` directly (Firestore's SQLiteOpenHelper location) **and** `context.databaseList()`, deduplicating by name.
- Keeps only files whose basename matches `isLegacyFirestoreCacheFile(name)`:
  - base: `firestore.<URL-encoded app>.<URL-encoded project>.<URL-encoded database>`, with at least three non-empty encoded segments;
  - optional SQLite sidecar suffix: `-journal`, `-wal`, `-shm`.
- Matches all app names/projects/database ids present in that directory (prod, staging-style configs, old debug/QA/placeholder caches under package `com.tabakpp.app`), not just the current project.
- Deletes only regular files matched by the predicate; never preferences, `tabak.db`, `firebase-auth`, `google_app_measurement_local.db`, or `firestore_backup`. No recursion.
- Idempotent; missing files tolerated; counts `matched/deleted/failed`; at most one concise `Log.i` line containing counts and booleans only (no paths, project ids, or user data). Recovery logs only exception class name.
- Wrapped in `try/catch (Throwable)` and per-file `try/catch`: best-effort, never crashes startup.

**SDK `clearPersistence()` (secondary safety net)**
- Only attempted when at least one legacy file was matched (so a fresh install does not even construct a Firestore instance).
- `runCatching { FirebaseFirestore.getInstance().clearPersistence() }` — called after the synchronous sweep, while the default Firestore client is still unconfigured (verified below: `getInstance()` does not configure/start the client; `clearPersistence()` uses `executeIfShutdown` and returns `FAILED_PRECONDITION` only if a client is running).
- Covers only the current default app + default database and only DB/`-journal`/`-wal` (27.2.0 omits `-shm`); the synchronous sweep is the primary, complete mechanism.
- Task is intentionally not awaited; app startup must not block on Firestore's async queue. If the Task later fails, the sweep has already removed the files.

**Fresh install**: `databases` directory absent/empty → empty candidate list → immediate return, no Firestore instance created, no log.

**Left unchanged**: `RegistryRepository.clearLocalCache()` and `FirebaseRegistryRepository.clearLocalCache()` (best-effort `firestore.clearPersistence()`, still called on sign-out/deletion). It cannot clear a running client and cannot reach legacy files for old projects when persistence is disabled; the startup file sweep is the correct layer for the upgrade gap. Changing that interface would ripple through fakes for no added erasure guarantee.

## 4. Evidence for legacy cache path and behaviour

Static bytecode/source inspection only (no device/production access). AARs from `~/.gradle/caches/modules-2/files-2.1/`:

- `com.google.firebase/firebase-firestore/27.2.0/.../firebase-firestore-27.2.0.aar` (sha256 `414e2cc4…8259`; BOM 35.2.0, current / v1.0.24)
- `.../27.1.0/.../firebase-firestore-27.1.0.aar` (sha256 `be0376c8…26a2`; BOM 35.1.0, v1.0.20–v1.0.23)
- `.../26.6.0/.../firebase-firestore-26.6.0.aar` (sha256 `3ed67862…8ab0`; BOM 34.18/34.19, older tags; `databaseName` bytecode identical)
- `dev.gitlive/firebase-firestore-android/2.8.0/.../firebase-firestore-release.aar` (sha256 `37e13cec…5969c`)

Commands used:
```bash
unzip -q firebase-firestore-27.2.0.aar -d /tmp/fs-aar-27.2.0          # then unzip classes.jar
javap -p -c com/google/firebase/firestore/local/SQLitePersistence.class
javap -p -c 'com/google/firebase/firestore/local/SQLitePersistence$OpenHelper.class'
javap -p -c com/google/firebase/firestore/FirebaseFirestore.class
javap -p -c com/google/firebase/firestore/core/ComponentProvider.class
javap -p -c com/google/firebase/firestore/core/MemoryComponentProvider.class
javap -p -c com/google/firebase/firestore/FirebaseFirestoreSettings\$Builder.class
javap -p -c com/google/firebase/firestore/FirestoreClientProvider.class
javap -p -c dev/gitlive/firebase/firestore/android.class   # GitLive AAR
```

Findings (27.2.0; same format in 26.6.0 and 27.1.0):

1. **Exact filename** — `SQLitePersistence.databaseName(String appName, DatabaseId)` builds:
   `"firestore." + URLEncoder.encode(appName, "utf-8") + "." + URLEncoder.encode(projectId, "utf-8") + "." + URLEncoder.encode(databaseId, "utf-8")`.
2. **Defaults** — `firebase-common` 23.0.0 `FirebaseApp.DEFAULT_APP_NAME = "[DEFAULT]"`; `FirebaseFirestore.getInstance()` passes database name `"(default)"`; `DatabaseId.forProject` uses `"(default)"`. With `URLEncoder` (verified via `jshell`): `[DEFAULT]` → `%5BDEFAULT%5D`, `(default)` → `%28default%29`. Default prod cache name: `firestore.%5BDEFAULT%5D.<project>.%28default%29` (e.g. project `tabakpp-ff036`).
3. **Exact location** — `SQLitePersistence` constructs `SQLitePersistence$OpenHelper`, which extends `android.database.sqlite.SQLiteOpenHelper` and calls `super(context, databaseName, null, 18)`; `SQLiteOpenHelper` resolves via `Context.getDatabasePath(name)` → `/data/data/com.tabakpp.app/databases/<name>`. `clearPersistence` bytecode likewise uses `context.getDatabasePath(databaseName)` and deletes `<db>`, `<db>-journal`, `<db>-wal` (does not delete `-shm`).
4. **Why disabled persistence leaves files** — `FirebaseFirestoreSettings$Builder()` defaults `persistenceEnabled = true` and `cacheSizeBytes = 104857600`. `ComponentProvider.defaultFactory(settings)` chooses `new SQLiteComponentProvider(settings)` when persistence is enabled; otherwise `new MemoryComponentProvider(settings)`, whose `createPersistence` returns `MemoryPersistence` only and never touches SQLite files. So `persistenceEnabled = false` prevents future disk writes but does not erase existing `firestore.*` files.
5. **`clearPersistence()` safety** — `FirebaseFirestore.clearPersistence()` calls `FirestoreClientProvider.executeIfShutdown`: if `client == null || client.isTerminated()` it enqueues `SQLitePersistence.clearPersistence(context, databaseId, persistenceKey)`; otherwise returns a `FAILED_PRECONDITION` Task. `FirebaseFirestore.getInstance()` only constructs the object/`FirestoreClientProvider`; it does not configure/start the client (`setFirestoreSettings` only rejects when `clientProvider.isConfigured()`), so calling `clearPersistence()` in `onCreate` before Koin is safe. GitLive `firestore` getter (`dev/gitlive/firebase/firestore/android.getFirestore`) calls native `FirebaseFirestore.getInstance()`, i.e. the same singleton Koin later configures via `setSettings`.
6. **Git/tag evidence** — v1.0.24 `Koin.kt` had `single { Firebase.firestore }` with no `setSettings` (defaults to persistence on); v1.0.20–v1.0.23 same with BOM 35.1.0; v1.0.0 BOM 34.16.0 (Firestore 26.x). `1347c06` later added `persistenceEnabled = false`. All v1.0.x tags therefore use the verified three-component naming.

## 5. Tests / verification

**Static and compile checks**
- Sources compile in the shared Android target: `:shared:compileAndroidMain` emitted `shared/build/classes/kotlin/android/main/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.class` and `LegacyFirestoreCacheCleanupKt.class` at 02:58:19; host test compiled to `.../hostTest/com/tabakpp/app/data/LegacyFirestoreCacheCleanupTest.class` at 02:58:57.
- `javap` confirms public API for `androidApp`: `public final void cleanup(android.content.Context)`.
- Predicate classification was independently checked against all positive/negative names (including `firestore.%5BDEFAULT%5D.proj.%28default%29`, `-wal`, `-shm`, `-journal`, other projects/app names/DB ids; and `firebase-auth`, `tabak.db`, `firestore_backup`, etc.).

**Gradle invocation**
```bash
bash .github/scripts/gradle-retry.sh phase2-cache :shared:testDebugUnitTest --console=plain --quiet
```
- Run started while lead instrumentation had just finished. It compiled the changed `shared` main/host-test sources successfully (classes emitted at 02:58), but the invocation did not reach/produce test-result XML for the new class before it was still running long and was stopped per lead instruction ("do not run more Gradle"). No Gradle test report exists for `LegacyFirestoreCacheCleanupTest`.
- `ProductionFirestoreSettingsTest` was not modified.

**Direct JUnit execution against the Gradle-compiled classes (host JVM, no Gradle/emulator)**
```bash
STDLIB=$(ls ~/.gradle/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib/2.5.0/*/kotlin-stdlib-2.5.0.jar)
CP="shared/build/classes/kotlin/android/hostTest:shared/build/classes/kotlin/android/main:$STDLIB"
CP="$CP:$HOME/.gradle/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-test/2.5.0/84cacd3f282b9b07e48ba67f804308d3782615ed/kotlin-test-2.5.0.jar"
CP="$CP:$HOME/.gradle/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-test-junit/2.5.0/9e14f24b8e30dd9813ef7c5e4dadc16e82dd0e8d/kotlin-test-junit-2.5.0.jar"
CP="$CP:$HOME/.gradle/caches/modules-2/files-2.1/junit/junit/4.13.2/8ac9e16d933b6fb43bc7f576336b8f4d7eb5ba12/junit-4.13.2.jar"
CP="$CP:$HOME/.gradle/caches/modules-2/files-2.1/org.hamcrest/hamcrest-core/1.3/42a25dc3219429f0e5d060061f71acb49bf010a0/hamcrest-core-1.3.jar"
java -cp "$CP" org.junit.runner.JUnitCore com.tabakpp.app.data.LegacyFirestoreCacheCleanupTest
# JUnit version 4.13.2
# .....
# Time: 3.189
# OK (5 tests)

java -cp "$CP" org.junit.runner.JUnitCore \
  com.tabakpp.app.di.ProductionFirestoreSettingsTest \
  com.tabakpp.app.data.AccountWipeCoverageTest \
  com.tabakpp.app.data.LegacyFirestoreCacheCleanupTest
# JUnit version 4.13.2
# ........
# Time: 6.607
# OK (8 tests)
```
Passing tests cover: base + all three sidecars; other app names/projects/DB ids; negative non-Firestore names; cleanup source mechanisms; `TabakApp.onCreate` ordering (`initializeApp` < `cleanup` < `initKoin`) and exactly-one invocation. Existing `ProductionFirestoreSettingsTest` (2) and `AccountWipeCoverageTest` (1) also pass.

**Not run by this subagent (per instructions)**
- No emulator instrumentation or Firebase emulator tests; no full `:androidApp:compileDebugKotlin`/`assemble` after the `TabakApp` edit. The `TabakApp` source guard passed and shared class API is verified public; final validation should include androidApp assembly/compile and, ideally, an emulator upgrade test (install v1.0.24-like build with persistence on, sync data, install fixed build, confirm `/data/data/com.tabakpp.app/databases/firestore.*` removed after launch).

## 6. Limitations and residual risk

- **Deletion is not cryptographic sanitisation.** `File.delete()` removes directory entries; flash storage remanence, filesystem/journal copies, backups, or forensic recovery are out of scope. This matches the SDK's own `clearPersistence()` deletion mechanism and the audit expectation for local erasure; it is not a secure-erase guarantee. Device file-based encryption is the at-rest protection boundary.
- **Synchronous main-thread I/O** in `Application.onCreate` on first launch after upgrade (one directory listing + a few `delete()` calls; skipped entirely on fresh installs and subsequent launches). Kept synchronous to preserve the ordering guarantee; the work is small and bounded to `firestore.*`.
- **App-local scope only.** Staging builds use `applicationIdSuffix = ".staging"` → separate data dir `com.tabakpp.app.staging`; production cleanup cannot and does not delete another package's files. Old debug/QA caches under the same package `com.tabakpp.app` are covered. Only `<dataDir>/databases` is swept (verified to be the SDK location); no other directories/preferences are touched.
- **Failed deletions retry on next launch**; failures are counted in the log, not alerted. Files the app cannot delete (non-root, permission/IO errors) are not force-deleted; no root is used.
- **Predicate strictness**: matching requires the SDK's three encoded components (`app.project.database`) + sidecars. Pre-multi-database two-component names (not present in any v1.0.x tag) would not match; all v1.0.x releases use Firestore 26/27 with the verified three-part name.
- **SDK `clearPersistence()` limitations**: asynchronous Task not awaited; covers only current default app/default DB; 27.2.0 deletes DB/`-journal`/`-wal` but not `-shm`. The synchronous sweep is what ensures complete erasure (including `-shm` and all projects).
- **Instrumentation harness**: `TestTabakApp` is a separate Application and does not exercise `LegacyFirestoreCacheCleanup`; the startup path needs a production-Application/instrumentation or adb validation as noted above.
- **No online/backend effect**: no Firestore rules, functions, web, or auth changes; no credentials/admin use.
