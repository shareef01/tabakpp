package com.tabakpp.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** IR-02-A — inspection classification and multi-database aggregation (pure). */
class LegacyPendingMutationInspectionTest {
    private fun none() = DatabaseInspection(DatabaseInspectionOutcome.NONE)
    private fun detected(rows: Int) = DatabaseInspection(DatabaseInspectionOutcome.DETECTED, rows)
    private fun unknown() = DatabaseInspection(DatabaseInspectionOutcome.UNKNOWN)

    @Test
    fun singleDatabaseOutcomesAreDistinct() {
        val n = aggregatePendingMutationInspections(listOf(none()))
        assertEquals(PendingMutationStatus.NONE, n.status)
        assertEquals(1, n.databasesTotal)
        assertEquals(1, n.databasesInspected)
        assertEquals(0, n.databasesWithPending)
        assertEquals(0, n.databasesUnknown)
        assertEquals(0, n.pendingRowsLowerBound)
        assertTrue(n.inspectionComplete)
        assertFalse(n.needsNotice)

        val d = aggregatePendingMutationInspections(listOf(detected(3)))
        assertEquals(PendingMutationStatus.DETECTED, d.status)
        assertEquals(1, d.databasesWithPending)
        assertEquals(0, d.databasesUnknown)
        assertEquals(3, d.pendingRowsLowerBound)
        assertTrue(d.inspectionComplete)
        assertTrue(d.needsNotice)

        val u = aggregatePendingMutationInspections(listOf(unknown()))
        assertEquals(PendingMutationStatus.UNKNOWN, u.status)
        assertEquals(0, u.databasesWithPending)
        assertEquals(1, u.databasesUnknown)
        assertEquals(0, u.databasesInspected)
        assertEquals(0, u.pendingRowsLowerBound)
        assertFalse(u.inspectionComplete)
        assertTrue(u.needsNotice)
    }

    @Test
    fun multipleDatabasesPreserveConfirmedDetectionAndIncompleteInspection() {
        // One DB with pending rows + one unreadable/corrupt DB: status is
        // DETECTED, but incomplete inspection is preserved explicitly.
        val mixed = aggregatePendingMutationInspections(listOf(detected(2), unknown()))
        assertEquals(PendingMutationStatus.DETECTED, mixed.status)
        assertEquals(2, mixed.databasesTotal)
        assertEquals(1, mixed.databasesInspected)
        assertEquals(1, mixed.databasesWithPending)
        assertEquals(1, mixed.databasesUnknown)
        assertEquals(2, mixed.pendingRowsLowerBound)
        assertFalse(mixed.inspectionComplete)
        assertTrue(mixed.needsNotice)

        // Confirmed zero + unknown: no confirmed detection, but inspection is
        // inconclusive -> UNKNOWN (not NONE).
        val noneAndUnknown = aggregatePendingMutationInspections(listOf(none(), unknown()))
        assertEquals(PendingMutationStatus.UNKNOWN, noneAndUnknown.status)
        assertEquals(2, noneAndUnknown.databasesTotal)
        assertEquals(1, noneAndUnknown.databasesInspected)
        assertEquals(0, noneAndUnknown.databasesWithPending)
        assertEquals(1, noneAndUnknown.databasesUnknown)
        assertFalse(noneAndUnknown.inspectionComplete)
        assertTrue(noneAndUnknown.needsNotice)

        // Multiple detected DBs sum rows (diagnostic lower bound only).
        val twoDetected = aggregatePendingMutationInspections(listOf(detected(2), detected(1), none()))
        assertEquals(PendingMutationStatus.DETECTED, twoDetected.status)
        assertEquals(3, twoDetected.databasesTotal)
        assertEquals(3, twoDetected.databasesInspected)
        assertEquals(2, twoDetected.databasesWithPending)
        assertEquals(0, twoDetected.databasesUnknown)
        assertEquals(3, twoDetected.pendingRowsLowerBound)
        assertTrue(twoDetected.inspectionComplete)
        assertTrue(twoDetected.needsNotice)
    }

    @Test
    fun allNoneAcrossMultipleDatabasesIsCompleteAndNoNotice() {
        val clean = aggregatePendingMutationInspections(listOf(none(), none()))
        assertEquals(PendingMutationStatus.NONE, clean.status)
        assertEquals(2, clean.databasesInspected)
        assertEquals(0, clean.databasesUnknown)
        assertTrue(clean.inspectionComplete)
        assertFalse(clean.needsNotice)
    }

    @Test
    fun noDatabasesIsNone() {
        val empty = aggregatePendingMutationInspections(emptyList())
        assertEquals(PendingMutationStatus.NONE, empty.status)
        assertEquals(0, empty.databasesTotal)
        assertTrue(empty.inspectionComplete)
        assertFalse(empty.needsNotice)
    }
}
