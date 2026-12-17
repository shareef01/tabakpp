package com.tabakpp.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * RC-01 — durable notice-store behaviour with an injectable persistence
 * boundary. Verifies commit success/failure is surfaced (never claimed
 * durable on failure), pre-deletion marker survives simulated restart, and
 * persistence failure does not throw or alter cleanup policy.
 */
class LegacyUpgradeNoticeStoreTest {
    private class FakePersistence(
        var stored: LegacyUpgradeNoticeState = LegacyUpgradeNoticeState(),
        var failWrites: Boolean = false,
    ) : LegacyUpgradeNoticePersistence {
        var writes: Int = 0
        override fun read(): LegacyUpgradeNoticeState = stored
        override fun write(state: LegacyUpgradeNoticeState): Boolean {
            writes++
            if (failWrites) return false
            stored = state
            return true
        }
    }

    private val detected = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.DETECTED, pendingRows = 2))
    )
    private val none = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.NONE))
    )

    @Test
    fun preDeletionMarkerSurvivesSimulatedProcessRestart() {
        val storage = FakePersistence()
        val firstProcess = LegacyUpgradeNoticeStore(storage)
        assertTrue(firstProcess.markCleanupStarted(detected))
        assertTrue(storage.writes >= 1)
        // Simulated process death after commit, before recordCleanupResult.
        val nextProcess = LegacyUpgradeNoticeStore(storage)
        val state = nextProcess.read()
        assertTrue(state.noticePending)
        assertTrue(state.cleanupPending)
        assertTrue(state.shouldShowNotice)

        // Next launch finds no legacy files; the durable marker keeps the notice.
        assertTrue(nextProcess.recordCleanupResult(null, LegacyCleanupOutcome.NOTHING_TO_DO, priorCleanupPending = true))
        val recovered = LegacyUpgradeNoticeStore(storage).read()
        assertTrue(recovered.noticePending)
        assertTrue(recovered.shouldShowNotice)
        assertFalse(recovered.cleanupPending)
    }

    @Test
    fun cleanSynchronizedMarkerResultPersistsNoNotice() {
        val storage = FakePersistence()
        val store = LegacyUpgradeNoticeStore(storage)
        assertTrue(store.markCleanupStarted(none))
        assertTrue(store.recordCleanupResult(none, LegacyCleanupOutcome.REMOVED, priorCleanupPending = false))
        val state = LegacyUpgradeNoticeStore(storage).read()
        assertFalse(state.noticePending)
        assertFalse(state.cleanupPending)
        assertFalse(state.shouldShowNotice)
    }

    @Test
    fun acknowledgementIsDurableAndOneTime() {
        val storage = FakePersistence()
        val store = LegacyUpgradeNoticeStore(storage)
        assertTrue(store.markCleanupStarted(detected))
        assertTrue(store.recordCleanupResult(detected, LegacyCleanupOutcome.REMOVED, priorCleanupPending = false))
        assertTrue(store.acknowledge())
        val restarted = LegacyUpgradeNoticeStore(storage).read()
        assertTrue(restarted.acknowledged)
        assertFalse(restarted.shouldShowNotice)
    }

    @Test
    fun persistenceFailureIsReportedAndNeverThrows() {
        val storage = FakePersistence(failWrites = true)
        val store = LegacyUpgradeNoticeStore(storage)
        // Pre-deletion marker write fails: caller is told it is NOT durable.
        assertFalse(store.markCleanupStarted(detected))
        assertFalse(store.read().noticePending)
        // Final state / acknowledgement also report failure rather than lying.
        assertFalse(store.recordCleanupResult(detected, LegacyCleanupOutcome.REMOVED, priorCleanupPending = false))
        assertFalse(store.acknowledge())
        assertFalse(store.read().acknowledged)
        assertTrue(storage.writes >= 1)
    }

    @Test
    fun persistenceFailureDoesNotChangeCleanupStateOrThrowOnSecondAttempt() {
        val storage = FakePersistence(failWrites = true)
        val store = LegacyUpgradeNoticeStore(storage)
        assertFalse(store.markCleanupStarted(detected))
        // Even after a failed write, repeated calls are safe and still report false.
        assertFalse(store.markCleanupStarted(detected))
        assertEquals(false, store.read().shouldShowNotice)
        // No exception escaped; state remains the last durable value.
        assertEquals(LegacyUpgradeNoticeState(), storage.stored)
    }

    @Test
    fun noOpStateChangeIsAlreadyDurableWithoutWrite() {
        val storage = FakePersistence()
        val store = LegacyUpgradeNoticeStore(storage)
        // Clean install: nothing changed, nothing written, reported durable.
        assertTrue(store.recordCleanupResult(null, LegacyCleanupOutcome.NOTHING_TO_DO, priorCleanupPending = false))
        assertEquals(0, storage.writes)
        assertFalse(store.read().shouldShowNotice)
    }
}
