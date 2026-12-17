package com.tabakpp.app.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.util.Log
import com.google.firebase.firestore.FirebaseFirestore
import java.io.File

/**
 * Prefix of the SQLite database names Firestore creates for its on-disk
 * persistence cache. Verified from `firebase-firestore` 27.2.0
 * `SQLitePersistence.databaseName(...)`:
 *
 *     "firestore." + URLEncoder.encode(appName, "utf-8")
 *         + "." + URLEncoder.encode(projectId, "utf-8")
 *         + "." + URLEncoder.encode(databaseId, "utf-8")
 *
 * For the default app that is e.g.
 * `firestore.%5BDEFAULT%5D.<project>.%28default%29` under `<dataDir>/databases/`.
 */
private const val LEGACY_FIRESTORE_DB_PREFIX = "firestore."

private val LEGACY_FIRESTORE_SIDECAR_SUFFIXES = listOf("-journal", "-wal", "-shm")

/**
 * True when [name] is a legacy Firestore persistent-cache SQLite database or
 * one of its SQLite sidecar files (`-journal`, `-wal`, `-shm`).
 *
 * Pure and host-testable (no Android or Firebase types). The predicate keeps
 * the SDK's `<app>.<project>.<database>` encoding shape by requiring three
 * non-empty encoded components after `firestore.`, so unrelated files such as
 * `firestore.db` or `firestore_backup` are left alone.
 */
internal fun isLegacyFirestoreCacheFile(name: String): Boolean {
    val databaseName = LEGACY_FIRESTORE_SIDECAR_SUFFIXES
        .firstOrNull { suffix -> name.endsWith(suffix) }
        ?.let { suffix -> name.removeSuffix(suffix) }
        ?: name
    if (!databaseName.startsWith(LEGACY_FIRESTORE_DB_PREFIX)) return false
    val encodedParts = databaseName.removePrefix(LEGACY_FIRESTORE_DB_PREFIX).split('.')
    return encodedParts.size >= 3 && encodedParts.all { it.isNotEmpty() }
}

/**
 * One-shot cleanup for Firestore's legacy on-disk cache (SEC-01 follow-up).
 *
 * Koin disables Firestore persistence (`persistenceEnabled = false`), which
 * stops NEW SQLite writes but does NOT delete cache files written by older app
 * builds. Firestore selects `SQLiteComponentProvider` only while persistence is
 * enabled and otherwise uses `MemoryPersistence`, so those pre-existing
 * `firestore.*` files would survive upgrade, sign-out and account deletion.
 *
 * Ordering contract: must run after `FirebaseApp.initializeApp` (so the
 * optional SDK `clearPersistence()` can resolve the default app) and before
 * Koin or any `Firebase.firestore` call (so no Firestore client is configured
 * or holding the SQLite database while files are removed). A fresh install has
 * no matching files and returns without doing any work. Idempotent: later
 * launches find nothing to delete.
 *
 * IR-02 trade-off: a released v1.0.24 client can queue plain writes offline
 * (config/profile/avatar `set`/`updateFields`; transactions fail and do not
 * queue). Those pending mutations live in `document_mutations` inside the
 * legacy SQLite DB and the new client cannot replay them. The sweep still
 * deletes the DB (privacy priority: an unencrypted cache of user data must not
 * survive upgrade), so unsynchronised legacy edits are discarded. To avoid
 * silent loss we count pending mutations first and log a warning; the product
 * decision for this trade-off is recorded in
 * `docs/audit-2026-12-17-phase3/ANDROID_REAL_UPGRADE_VERIFICATION.md`.
 */
object LegacyFirestoreCacheCleanup {
    private const val TAG = "LegacyFirestoreCache"
    private const val DATABASES_DIRECTORY = "databases"

    fun cleanup(context: Context) {
        try {
            val cacheFiles = legacyCacheFiles(context)
            if (cacheFiles.isEmpty()) return

            val pendingMutations = countPendingLegacyMutations(cacheFiles)
            if (pendingMutations > 0) {
                Log.w(
                    TAG,
                    "IR-02: legacy cache holds $pendingMutations unsynchronised mutation(s) " +
                        "from the old app; deleting cache as privacy-priority (offline edits " +
                        "cannot be replayed by the new client). Product decision required.",
                )
            }

            var deleted = 0
            var failed = 0
            for (file in cacheFiles) {
                try {
                    if (file.delete()) {
                        deleted++
                    } else if (file.exists()) {
                        failed++
                    }
                } catch (_: Exception) {
                    failed++
                }
            }

            // Secondary safety net: the SDK's own clearPersistence() for the
            // current default app/database. It only covers that one database and
            // deletes just the DB plus -journal/-wal (not -shm), so the sweep
            // above is the primary mechanism. Calling it is safe only because we
            // are before any client configuration; otherwise it fails with
            // FAILED_PRECONDITION. The Task is deliberately not awaited: the
            // sweep already removed the files and Application.onCreate must not
            // block on Firestore's async queue.
            val sdkClearAttempted = runCatching {
                FirebaseFirestore.getInstance().clearPersistence()
            }.isSuccess

            Log.i(
                TAG,
                "Legacy Firestore cache cleanup: matched=${cacheFiles.size} deleted=$deleted " +
                    "failed=$failed pendingMutations=$pendingMutations sdkClearAttempted=$sdkClearAttempted",
            )
        } catch (t: Throwable) {
            // Best-effort startup hygiene: never let cleanup prevent launch.
            runCatching { Log.w(TAG, "Legacy Firestore cache cleanup skipped: ${t.javaClass.simpleName}") }
        }
    }

    /**
     * Best-effort count of queued legacy writes in the Firestore SQLite DB
     * (`document_mutations`). Read-only; never blocks or fails cleanup.
     */
    private fun countPendingLegacyMutations(cacheFiles: List<File>): Int {
        var total = 0
        for (file in cacheFiles) {
            if (LEGACY_FIRESTORE_SIDECAR_SUFFIXES.any { file.name.endsWith(it) }) continue
            var db: SQLiteDatabase? = null
            try {
                db = SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
                db.rawQuery("SELECT COUNT(*) FROM document_mutations", null).use { c ->
                    if (c.moveToFirst()) total += c.getInt(0)
                }
            } catch (_: Throwable) {
                // Missing table / corrupt DB: treat as unknown (0) and continue.
            } finally {
                runCatching { db?.close() }
            }
        }
        return total
    }

    private fun legacyCacheFiles(context: Context): List<File> {
        val candidates = LinkedHashMap<String, File>()

        // Firestore's SQLiteOpenHelper resolves the DB via
        // Context.getDatabasePath(databaseName): <dataDir>/databases/<name>.
        // SQLite sidecars sit beside it; list the directory directly because
        // Context.databaseList() is not guaranteed to include them.
        val databasesDirectory = File(context.dataDir, DATABASES_DIRECTORY)
        databasesDirectory.listFiles()?.forEach { file ->
            if (file.isFile && isLegacyFirestoreCacheFile(file.name)) {
                candidates[file.name] = file
            }
        }

        // Also honor Context.databaseList() (covers any Context/database path
        // override and keeps the sweep tied to what the framework reports).
        for (name in context.databaseList()) {
            if (isLegacyFirestoreCacheFile(name)) {
                val file = context.getDatabasePath(name)
                if (file.isFile) candidates.putIfAbsent(name, file)
            }
        }

        return candidates.values.toList()
    }
}
