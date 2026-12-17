package com.tabakpp.app.data

import android.content.Context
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

private fun isLegacySidecar(name: String): Boolean =
    LEGACY_FIRESTORE_SIDECAR_SUFFIXES.any { name.endsWith(it) }

/** Filesystem-verified cleanup outcome. Only [REMOVED] is a confirmed removal. */
enum class LegacyCleanupOutcome { NOTHING_TO_DO, REMOVED, INCOMPLETE }

data class LegacyCleanupResult(
    val matchedFiles: Int,
    val deletedFiles: Int,
    val failedFiles: Int,
    val remainingFiles: Int,
    val outcome: LegacyCleanupOutcome,
    val pendingInspection: PendingMutationInspection?,
    val sdkClearAttempted: Boolean,
) {
    val removalConfirmed: Boolean get() = outcome == LegacyCleanupOutcome.REMOVED
    val retryRequired: Boolean get() = outcome == LegacyCleanupOutcome.INCOMPLETE
}

/**
 * Privacy-priority cleanup for Firestore's legacy on-disk cache (SEC-01, IR-02-A).
 *
 * Product decision IR-02-A (APPROVED, 2026-12-17): unsynchronised offline
 * mutations stored exclusively in legacy Android Firestore SQLite caches may
 * be permanently discarded on upgrade. Synchronised server data is untouched.
 *
 * Ordering contract: runs after `FirebaseApp.initializeApp` and before Koin or
 * any normal Firestore client configuration; Koin then sets
 * `persistenceEnabled = false`, so no new persistent cache is created.
 *
 * Behaviour:
 *  - Selects only `firestore.<app>.<project>.<db>` + SQLite sidecars; other
 *    databases/files are never touched.
 *  - Classifies pending mutations as NONE/DETECTED/UNKNOWN using read-only
 *    COUNT inspection of `document_mutations` (diagnostic only; no payloads,
 *    paths, UIDs or tracking data are read/logged/exported/replayed).
 *  - Persists minimal notice state before deletion so an interrupted upgrade
 *    still delivers an accurate notice; all outcomes use the same
 *    privacy-priority deletion policy.
 *  - Deletes files, re-scans the filesystem and reports REMOVED only when no
 *    matching file remains and no deletion failed; otherwise INCOMPLETE with a
 *    retry on the next startup. Failure never blocks launch and never resets
 *    the app.
 *  - `firebaseFirestore.clearPersistence()` is a secondary best-effort call; its
 *    return value is not used as confirmation of removal.
 *  - Ordinary filesystem deletion is not forensic or cryptographic secure
 *    erasure (flash/backups/OS copies are outside its control).
 */
object LegacyFirestoreCacheCleanup {
    private const val TAG = "LegacyFirestoreCache"
    private const val DATABASES_DIRECTORY = "databases"

    fun cleanup(context: Context): LegacyCleanupResult {
        return try {
            val store = runCatching { LegacyUpgradeNoticeStore(context) }.getOrNull()
            // Captured BEFORE any provisional markCleanupStarted write so a
            // clean synchronized upgrade in this same launch is not mistaken
            // for an interrupted prior launch.
            val priorCleanupPending = runCatching { store?.read()?.cleanupPending }.getOrNull() ?: false
            val cacheFiles = legacyCacheFiles(context)
            if (cacheFiles.isEmpty()) {
                val result = LegacyCleanupResult(
                    matchedFiles = 0,
                    deletedFiles = 0,
                    failedFiles = 0,
                    remainingFiles = 0,
                    outcome = LegacyCleanupOutcome.NOTHING_TO_DO,
                    pendingInspection = null,
                    sdkClearAttempted = false,
                )
                // A prior INCOMPLETE/interrupted run may still require a notice
                // even when this run finds nothing left to delete.
                runCatching { store?.recordCleanupResult(null, result.outcome, priorCleanupPending) }
                logResult(result)
                return result
            }

            val databaseFiles = cacheFiles.filter { !isLegacySidecar(it.name) }
            val inspection = if (databaseFiles.isEmpty()) null else inspectLegacyPendingMutations(databaseFiles)
            logInspection(inspection)
            // Persist the provisional notice/cleanup state BEFORE deleting any
            // file so process death mid-cleanup still shows an accurate notice.
            runCatching { store?.markCleanupStarted(inspection) }

            var deleted = 0
            var failed = 0
            for (file in cacheFiles) {
                try {
                    if (file.delete()) {
                        deleted++
                    } else if (file.exists()) {
                        failed++
                    }
                } catch (_: Throwable) {
                    failed++
                }
            }

            // Secondary best-effort SDK call; never confirmation of removal.
            val sdkClearAttempted = runCatching {
                FirebaseFirestore.getInstance().clearPersistence()
            }.isSuccess

            // Actual filesystem state is authoritative, not clearPersistence().
            val remaining = legacyCacheFiles(context)
            val outcome = if (remaining.isEmpty() && failed == 0) {
                LegacyCleanupOutcome.REMOVED
            } else {
                LegacyCleanupOutcome.INCOMPLETE
            }
            val result = LegacyCleanupResult(
                matchedFiles = cacheFiles.size,
                deletedFiles = deleted,
                failedFiles = failed,
                remainingFiles = remaining.size,
                outcome = outcome,
                pendingInspection = inspection,
                sdkClearAttempted = sdkClearAttempted,
            )
            runCatching { store?.recordCleanupResult(inspection, outcome, priorCleanupPending) }
            logResult(result)
            result
        } catch (t: Throwable) {
            // Never let cleanup block launch; report INCOMPLETE (not success)
            // and let the notice/retry state handle the next startup.
            runCatching { LegacyUpgradeNoticeStore(context).recordCleanupResult(null, LegacyCleanupOutcome.INCOMPLETE, priorCleanupPending = true) }
            runCatching {
                Log.w(
                    TAG,
                    "Legacy cache cleanup outcome=INCOMPLETE errorType=${t.javaClass.simpleName}; " +
                        "files may remain and will be retried on next startup; removal not confirmed",
                )
            }
            LegacyCleanupResult(
                matchedFiles = 0,
                deletedFiles = 0,
                failedFiles = 0,
                remainingFiles = 0,
                outcome = LegacyCleanupOutcome.INCOMPLETE,
                pendingInspection = null,
                sdkClearAttempted = false,
            )
        }
    }

    private fun logInspection(inspection: PendingMutationInspection?) {
        if (inspection == null) return
        val counts = "databases=${inspection.databasesTotal} inspected=${inspection.databasesInspected} " +
            "detected=${inspection.databasesWithPending} unknown=${inspection.databasesUnknown} " +
            "rowsLowerBound=${inspection.pendingRowsLowerBound}"
        when (inspection.status) {
            PendingMutationStatus.NONE -> Log.i(
                TAG,
                "IR-02-A: legacy pending-mutation inspection NONE ($counts)",
            )
            PendingMutationStatus.DETECTED -> Log.w(
                TAG,
                "IR-02-A: legacy pending-mutation inspection DETECTED ($counts); " +
                    "product-approved privacy-priority deletion proceeds; upgrade notice required",
            )
            PendingMutationStatus.UNKNOWN -> Log.w(
                TAG,
                "IR-02-A: legacy pending-mutation inspection UNKNOWN " +
                    "(incomplete=true, $counts); product-approved privacy-priority deletion proceeds; " +
                    "upgrade notice required",
            )
        }
    }

    private fun logResult(result: LegacyCleanupResult) {
        val pending = result.pendingInspection
        val pendingStatus = pending?.status?.name ?: "NOT_INSPECTED"
        val pendingRows = pending?.pendingRowsLowerBound ?: 0
        val summary = "matched=${result.matchedFiles} deleted=${result.deletedFiles} " +
            "failed=${result.failedFiles} remaining=${result.remainingFiles} " +
            "pendingStatus=$pendingStatus pendingRowsLowerBound=$pendingRows " +
            "sdkClearAttempted=${result.sdkClearAttempted}"
        when (result.outcome) {
            LegacyCleanupOutcome.NOTHING_TO_DO -> Log.i(
                TAG,
                "Legacy cache cleanup outcome=NOTHING_TO_DO; no matching legacy files found ($summary)",
            )
            LegacyCleanupOutcome.REMOVED -> Log.i(
                TAG,
                "Legacy cache cleanup outcome=REMOVED; removal confirmed by filesystem re-scan ($summary)",
            )
            LegacyCleanupOutcome.INCOMPLETE -> Log.w(
                TAG,
                "Legacy cache cleanup outcome=INCOMPLETE; files remain and will be retried on next startup; " +
                    "removal not confirmed ($summary)",
            )
        }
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
