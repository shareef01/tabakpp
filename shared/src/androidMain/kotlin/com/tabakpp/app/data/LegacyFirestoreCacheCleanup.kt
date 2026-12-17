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

/**
 * Result of scanning for legacy cache files.
 *
 * [scanComplete] is false when either the databases-directory listing failed
 * (e.g. `listFiles()` returned null for an existing directory) or the
 * framework `databaseList()` call threw. A failed listing is NEVER treated as
 * a confirmed absence and never as confirmed removal; the cleanup reports
 * INCOMPLETE and retries on the next startup.
 */
data class LegacyCacheScan(
    val files: List<File>,
    val scanComplete: Boolean,
    val databaseDirectoryListFailed: Boolean,
    val frameworkDatabaseListFailed: Boolean,
)

/**
 * Pure outcome decision (host-testable). A failed/incomplete scan can never
 * yield NOTHING_TO_DO or REMOVED: it returns INCOMPLETE so the next startup
 * retries. Removal is confirmed only when the post-deletion re-scan is complete
 * and no matching file remains and no deletion failed.
 */
internal fun legacyCleanupOutcome(
    initialScanComplete: Boolean,
    finalScanComplete: Boolean,
    matchedFiles: Int,
    remainingFiles: Int,
    failedFiles: Int,
): LegacyCleanupOutcome = when {
    !finalScanComplete -> LegacyCleanupOutcome.INCOMPLETE
    matchedFiles == 0 -> if (initialScanComplete && remainingFiles == 0 && failedFiles == 0) {
        LegacyCleanupOutcome.NOTHING_TO_DO
    } else {
        LegacyCleanupOutcome.INCOMPLETE
    }
    remainingFiles == 0 && failedFiles == 0 -> LegacyCleanupOutcome.REMOVED
    else -> LegacyCleanupOutcome.INCOMPLETE
}

data class LegacyCleanupResult(
    val matchedFiles: Int,
    val deletedFiles: Int,
    val failedFiles: Int,
    val remainingFiles: Int,
    val outcome: LegacyCleanupOutcome,
    val pendingInspection: PendingMutationInspection?,
    val sdkClearAttempted: Boolean,
    /** Initial and final filesystem scans were both complete. */
    val scanComplete: Boolean,
    val databaseDirectoryListFailed: Boolean,
    val frameworkDatabaseListFailed: Boolean,
    /** Null when no destructive deletion was attempted (nothing matched). */
    val preDeletionNoticePersisted: Boolean?,
    /** Final cleanup-result notice state was durably committed. */
    val noticeStatePersisted: Boolean,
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
 *  - Distinguishes confirmed absence (directory + framework listing both
 *    succeeded) from an unsuccessful directory/framework inspection. A failed
 *    listing returns INCOMPLETE, retries on the next startup and is never
 *    reported as "nothing to do" or "removed".
 *  - Persists the pre-deletion notice marker with a synchronous commit BEFORE
 *    deleting files so an interrupted upgrade still delivers an accurate
 *    notice. If the device cannot persist preferences, deletion still proceeds
 *    (privacy priority) and a privacy-safe warning is logged; the notice may
 *    then not survive process death (documented residual limitation).
 *  - Deletes files, re-scans the filesystem and reports REMOVED only when the
 *    final scan is complete, no matching file remains and no deletion failed;
 *    otherwise INCOMPLETE with a retry on the next startup. Failure never blocks
 *    launch and never resets the app.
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
            val initialScan = scanLegacyCacheFiles(context)
            val cacheFiles = initialScan.files

            if (cacheFiles.isEmpty()) {
                val outcome = legacyCleanupOutcome(
                    initialScanComplete = initialScan.scanComplete,
                    finalScanComplete = true,
                    matchedFiles = 0,
                    remainingFiles = 0,
                    failedFiles = 0,
                )
                val noticeStatePersisted = runCatching {
                    store?.recordCleanupResult(null, outcome, priorCleanupPending)
                }.getOrNull() ?: false
                if (!noticeStatePersisted) logNoticePersistenceFailure("final")
                val result = LegacyCleanupResult(
                    matchedFiles = 0,
                    deletedFiles = 0,
                    failedFiles = 0,
                    remainingFiles = 0,
                    outcome = outcome,
                    pendingInspection = null,
                    sdkClearAttempted = false,
                    scanComplete = initialScan.scanComplete,
                    databaseDirectoryListFailed = initialScan.databaseDirectoryListFailed,
                    frameworkDatabaseListFailed = initialScan.frameworkDatabaseListFailed,
                    preDeletionNoticePersisted = null,
                    noticeStatePersisted = noticeStatePersisted,
                )
                logResult(result)
                return result
            }

            val databaseFiles = cacheFiles.filter { !isLegacySidecar(it.name) }
            val inspection = if (databaseFiles.isEmpty()) null else inspectLegacyPendingMutations(databaseFiles)
            logInspection(inspection)

            // Durably persist the provisional notice/cleanup marker BEFORE
            // deleting any file. commit() is synchronous; a false result is
            // handled explicitly and never blocks the approved deletion policy.
            val preDeletionNoticePersisted = runCatching {
                store?.markCleanupStarted(inspection)
            }.getOrNull() ?: false
            if (!preDeletionNoticePersisted) logNoticePersistenceFailure("pre-deletion")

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
            val finalScan = scanLegacyCacheFiles(context)
            val remaining = finalScan.files
            val outcome = legacyCleanupOutcome(
                initialScanComplete = initialScan.scanComplete,
                finalScanComplete = finalScan.scanComplete,
                matchedFiles = cacheFiles.size,
                remainingFiles = remaining.size,
                failedFiles = failed,
            )
            val noticeStatePersisted = runCatching {
                store?.recordCleanupResult(inspection, outcome, priorCleanupPending)
            }.getOrNull() ?: false
            if (!noticeStatePersisted) logNoticePersistenceFailure("final")
            val result = LegacyCleanupResult(
                matchedFiles = cacheFiles.size,
                deletedFiles = deleted,
                failedFiles = failed,
                remainingFiles = remaining.size,
                outcome = outcome,
                pendingInspection = inspection,
                sdkClearAttempted = sdkClearAttempted,
                scanComplete = initialScan.scanComplete && finalScan.scanComplete,
                databaseDirectoryListFailed = initialScan.databaseDirectoryListFailed || finalScan.databaseDirectoryListFailed,
                frameworkDatabaseListFailed = initialScan.frameworkDatabaseListFailed || finalScan.frameworkDatabaseListFailed,
                preDeletionNoticePersisted = preDeletionNoticePersisted,
                noticeStatePersisted = noticeStatePersisted,
            )
            logResult(result)
            result
        } catch (t: Throwable) {
            // Never let cleanup block launch; report INCOMPLETE (not success)
            // and let the notice/retry state handle the next startup.
            val noticeStatePersisted = runCatching {
                LegacyUpgradeNoticeStore(context).recordCleanupResult(
                    null,
                    LegacyCleanupOutcome.INCOMPLETE,
                    priorCleanupPending = true,
                )
            }.getOrNull() ?: false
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
                scanComplete = false,
                databaseDirectoryListFailed = false,
                frameworkDatabaseListFailed = false,
                preDeletionNoticePersisted = null,
                noticeStatePersisted = noticeStatePersisted,
            )
        }
    }

    /** Privacy-safe diagnostic only: operation stage, never user/path content. */
    private fun logNoticePersistenceFailure(stage: String) {
        runCatching {
            Log.w(
                TAG,
                "IR-02-A: notice state could not be durably persisted at stage=$stage; " +
                    "device may be unable to persist preferences; privacy-priority cleanup policy unchanged; " +
                    "notice may not survive process death",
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
            "sdkClearAttempted=${result.sdkClearAttempted} scanComplete=${result.scanComplete} " +
            "dirListFailed=${result.databaseDirectoryListFailed} " +
            "frameworkListFailed=${result.frameworkDatabaseListFailed} " +
            "preDeletionNoticePersisted=${result.preDeletionNoticePersisted ?: "n/a"} " +
            "noticeStatePersisted=${result.noticeStatePersisted}"
        when (result.outcome) {
            LegacyCleanupOutcome.NOTHING_TO_DO -> Log.i(
                TAG,
                "Legacy cache cleanup outcome=NOTHING_TO_DO; no matching legacy files found and scan was complete ($summary)",
            )
            LegacyCleanupOutcome.REMOVED -> Log.i(
                TAG,
                "Legacy cache cleanup outcome=REMOVED; removal confirmed by complete filesystem re-scan ($summary)",
            )
            LegacyCleanupOutcome.INCOMPLETE -> Log.w(
                TAG,
                "Legacy cache cleanup outcome=INCOMPLETE; files may remain or scan was incomplete and will be retried " +
                    "on next startup; removal not confirmed ($summary)",
            )
        }
    }

    /**
     * Scan for legacy cache files, distinguishing confirmed absence from an
     * unsuccessful inspection. The narrow predicate is unchanged and unrelated
     * files are never selected.
     */
    private fun scanLegacyCacheFiles(context: Context): LegacyCacheScan {
        val candidates = LinkedHashMap<String, File>()

        // Firestore's SQLiteOpenHelper resolves the DB via
        // Context.getDatabasePath(databaseName): <dataDir>/databases/<name>.
        // SQLite sidecars sit beside it; list the directory directly because
        // Context.databaseList() is not guaranteed to include them.
        val databasesDirectory = File(context.dataDir, DATABASES_DIRECTORY)
        var directoryListFailed = false
        val directoryExists = runCatching { databasesDirectory.exists() }.getOrDefault(true)
        if (directoryExists) {
            val listed = runCatching { databasesDirectory.listFiles() }.getOrNull()
            if (listed == null) {
                // Existing directory could not be listed (permission/I/O):
                // absence is NOT confirmed; fall through to the framework list
                // and report an incomplete scan.
                directoryListFailed = true
            } else {
                listed.forEach { file ->
                    if (file.isFile && isLegacyFirestoreCacheFile(file.name)) {
                        candidates[file.name] = file
                    }
                }
            }
        }
        // If the directory does not exist, the filesystem listing confirms
        // absence; the framework listing below is still consulted.

        var frameworkListFailed = false
        try {
            for (name in context.databaseList()) {
                if (isLegacyFirestoreCacheFile(name)) {
                    val file = context.getDatabasePath(name)
                    if (file.isFile) candidates.putIfAbsent(name, file)
                }
            }
        } catch (_: Throwable) {
            frameworkListFailed = true
        }

        return LegacyCacheScan(
            files = candidates.values.toList(),
            scanComplete = !directoryListFailed && !frameworkListFailed,
            databaseDirectoryListFailed = directoryListFailed,
            frameworkDatabaseListFailed = frameworkListFailed,
        )
    }
}
