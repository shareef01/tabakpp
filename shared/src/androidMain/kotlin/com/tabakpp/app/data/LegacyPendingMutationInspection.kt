package com.tabakpp.app.data

import android.database.sqlite.SQLiteDatabase
import java.io.File

/**
 * IR-02-A diagnostic classification of pending legacy Firestore mutations.
 *
 * `document_mutations` rows are inspected generically (COUNT only) for
 * diagnostic classification. No mutation payload, document path, UID, email or
 * tracking content is read, deserialised, exported or replayed. A row count is
 * a lower-bound diagnostic, not an exact number of distinct user actions.
 */
enum class PendingMutationStatus { NONE, DETECTED, UNKNOWN }

/** Per-database diagnostic outcome (pure, host-testable). */
enum class DatabaseInspectionOutcome { NONE, DETECTED, UNKNOWN }

data class DatabaseInspection(
    val outcome: DatabaseInspectionOutcome,
    /** Rows observed when [outcome] == DETECTED; diagnostic lower bound only. */
    val pendingRows: Int = 0,
)

data class PendingMutationInspection(
    val status: PendingMutationStatus,
    val databasesTotal: Int,
    /** Databases classified as NONE or DETECTED (not UNKNOWN). */
    val databasesInspected: Int,
    val databasesWithPending: Int,
    val databasesUnknown: Int,
    /** Lower-bound row count from DETECTED databases only (diagnostic). */
    val pendingRowsLowerBound: Int,
) {
    val inspectionComplete: Boolean get() = databasesUnknown == 0

    /**
     * True when the upgrade notice must be shown for this inspection:
     * confirmed pending mutations (DETECTED) or inconclusive inspection
     * (UNKNOWN / any unknown database alongside detections).
     */
    val needsNotice: Boolean get() = status != PendingMutationStatus.NONE
}

/**
 * Aggregate per-database results while preserving confirmed detections and
 * incomplete inspection simultaneously (e.g. one DB DETECTED + one DB UNKNOWN
 * => status DETECTED, databasesWithPending=1, databasesUnknown=1, incomplete).
 */
fun aggregatePendingMutationInspections(inspections: List<DatabaseInspection>): PendingMutationInspection {
    val total = inspections.size
    val detected = inspections.count { it.outcome == DatabaseInspectionOutcome.DETECTED }
    val unknown = inspections.count { it.outcome == DatabaseInspectionOutcome.UNKNOWN }
    val inspected = total - unknown
    val rows = inspections.filter { it.outcome == DatabaseInspectionOutcome.DETECTED }.sumOf { it.pendingRows }
    val status = when {
        detected > 0 -> PendingMutationStatus.DETECTED
        unknown > 0 -> PendingMutationStatus.UNKNOWN
        else -> PendingMutationStatus.NONE
    }
    return PendingMutationInspection(
        status = status,
        databasesTotal = total,
        databasesInspected = inspected,
        databasesWithPending = detected,
        databasesUnknown = unknown,
        pendingRowsLowerBound = rows,
    )
}

/**
 * Inspect legacy Firestore database files (sidecars excluded) using read-only
 * SQLite access. Any failure (unreadable/corrupt/inaccessible/unsupported
 * schema/missing `document_mutations` table) is classified UNKNOWN, never
 * treated as zero. Inspection is diagnostic only and never prevents cleanup.
 */
internal fun inspectLegacyPendingMutations(databaseFiles: List<File>): PendingMutationInspection {
    val inspections = databaseFiles.map { file -> inspectOne(file) }
    return aggregatePendingMutationInspections(inspections)
}

private fun inspectOne(file: File): DatabaseInspection {
    var db: SQLiteDatabase? = null
    return try {
        db = SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
        db.rawQuery("SELECT COUNT(*) FROM document_mutations", null).use { cursor ->
            if (!cursor.moveToFirst()) {
                DatabaseInspection(DatabaseInspectionOutcome.UNKNOWN)
            } else {
                val rows = cursor.getInt(0)
                if (rows > 0) DatabaseInspection(DatabaseInspectionOutcome.DETECTED, pendingRows = rows)
                else DatabaseInspection(DatabaseInspectionOutcome.NONE)
            }
        }
    } catch (_: Throwable) {
        // Missing table (unsupported schema), corrupt/unreadable DB, etc.
        DatabaseInspection(DatabaseInspectionOutcome.UNKNOWN)
    } finally {
        runCatching { db?.close() }
    }
}
