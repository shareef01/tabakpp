package com.tabakpp.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** IR-02-A — minimal one-time notice state machine (pure, host-testable). */
class LegacyUpgradeNoticeStateTest {
    private val noneInspection = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.NONE))
    )
    private val detectedInspection = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.DETECTED, pendingRows = 2))
    )
    private val unknownInspection = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.UNKNOWN))
    )
    private val clean = LegacyUpgradeNoticeState()

    @Test
    fun cleanInstallAndSynchronizedUpgradeDoNotShowNotice() {
        val cleanInstall = legacyUpgradeNoticeAfterCleanupResult(clean, null, LegacyCleanupOutcome.NOTHING_TO_DO)
        assertFalse(cleanInstall.noticePending)
        assertFalse(cleanInstall.cleanupPending)
        assertFalse(cleanInstall.shouldShowNotice)

        val synchronized = legacyUpgradeNoticeAfterCleanupResult(clean, noneInspection, LegacyCleanupOutcome.REMOVED)
        assertFalse(synchronized.noticePending)
        assertFalse(synchronized.cleanupPending)
        assertFalse(synchronized.shouldShowNotice)
    }

    @Test
    fun sameRunStartThenCleanResultDoesNotCreateNotice() {
        // Regression caught on-device: markCleanupStarted sets cleanupPending
        // for the CURRENT launch; a clean synchronized result in the same launch
        // must pass the pre-run priorCleanupPending=false and show no notice.
        val started = legacyUpgradeNoticeAfterCleanupStart(clean, noneInspection)
        assertTrue(started.cleanupPending)
        val sameRun = legacyUpgradeNoticeAfterCleanupResult(
            started, noneInspection, LegacyCleanupOutcome.REMOVED, priorCleanupPending = false,
        )
        assertFalse(sameRun.noticePending)
        assertFalse(sameRun.cleanupPending)
        assertFalse(sameRun.shouldShowNotice)
    }

    @Test
    fun detectedPendingMutationsRequireNoticeEvenAfterConfirmedRemoval() {
        val afterStart = legacyUpgradeNoticeAfterCleanupStart(clean, detectedInspection)
        assertTrue(afterStart.noticePending)
        assertTrue(afterStart.cleanupPending)

        val afterResult = legacyUpgradeNoticeAfterCleanupResult(afterStart, detectedInspection, LegacyCleanupOutcome.REMOVED)
        assertTrue(afterResult.noticePending)
        assertFalse(afterResult.cleanupPending)
        assertTrue(afterResult.shouldShowNotice)
    }

    @Test
    fun unknownInspectionRequiresNotice() {
        val state = legacyUpgradeNoticeAfterCleanupResult(clean, unknownInspection, LegacyCleanupOutcome.REMOVED)
        assertTrue(state.noticePending)
        assertFalse(state.cleanupPending)
        assertTrue(state.shouldShowNotice)

        val incompleteUnknown = legacyUpgradeNoticeAfterCleanupResult(clean, unknownInspection, LegacyCleanupOutcome.INCOMPLETE)
        assertTrue(incompleteUnknown.noticePending)
        assertTrue(incompleteUnknown.cleanupPending)
        assertTrue(incompleteUnknown.shouldShowNotice)
    }

    @Test
    fun cleanupFailureShowsRetryNoticeEvenWhenInspectionWasNone() {
        val state = legacyUpgradeNoticeAfterCleanupResult(clean, noneInspection, LegacyCleanupOutcome.INCOMPLETE)
        assertTrue(state.noticePending)
        assertTrue(state.cleanupPending)
        assertTrue(state.shouldShowNotice)
    }

    @Test
    fun interruptedCleanupIsRecoveredAsNoticeOnNextLaunch() {
        // Process death after markCleanupStarted, before recordCleanupResult:
        // the persisted state has cleanupPending=true and (for detected) notice.
        val started = legacyUpgradeNoticeAfterCleanupStart(clean, detectedInspection)
        assertTrue(started.noticePending)
        assertTrue(started.cleanupPending)

        // Next launch sees leftover/no files and a prior incomplete run.
        val recoveredAfterRemoval = legacyUpgradeNoticeAfterCleanupResult(started, noneInspection, LegacyCleanupOutcome.REMOVED)
        assertTrue(recoveredAfterRemoval.noticePending)
        assertFalse(recoveredAfterRemoval.cleanupPending)
        assertTrue(recoveredAfterRemoval.shouldShowNotice)

        // Interrupted before pending state was persisted (NONE inspection):
        // cleanupPending alone is enough to surface an accurate notice.
        val startedNone = legacyUpgradeNoticeAfterCleanupStart(clean, noneInspection)
        assertFalse(startedNone.noticePending)
        assertTrue(startedNone.cleanupPending)
        val recoveredFromNone = legacyUpgradeNoticeAfterCleanupResult(startedNone, null, LegacyCleanupOutcome.NOTHING_TO_DO)
        assertTrue(recoveredFromNone.noticePending)
        assertFalse(recoveredFromNone.cleanupPending)
        assertTrue(recoveredFromNone.shouldShowNotice)
    }

    @Test
    fun restartBeforeAcknowledgementKeepsNoticePending() {
        val pending = legacyUpgradeNoticeAfterCleanupResult(clean, detectedInspection, LegacyCleanupOutcome.REMOVED)
        // Next startup finds nothing left to delete.
        val next = legacyUpgradeNoticeAfterCleanupResult(pending, null, LegacyCleanupOutcome.NOTHING_TO_DO)
        assertTrue(next.noticePending)
        assertFalse(next.acknowledged)
        assertTrue(next.shouldShowNotice)
    }

    @Test
    fun acknowledgingIsOneTimeAndDoesNotChangeCleanupPolicyState() {
        val pending = legacyUpgradeNoticeAfterCleanupResult(clean, detectedInspection, LegacyCleanupOutcome.REMOVED)
        val acked = pending.copy(noticePending = false, acknowledged = true)
        assertFalse(acked.shouldShowNotice)

        // A later run that detects pending again must not re-show the one-time
        // notice (acknowledged stays true), while cleanup still proceeds.
        val later = legacyUpgradeNoticeAfterCleanupResult(acked, detectedInspection, LegacyCleanupOutcome.REMOVED)
        assertTrue(later.acknowledged)
        assertFalse(later.shouldShowNotice)
        assertFalse(later.cleanupPending)
    }

    @Test
    fun acknowledgingRetryNoticeLeavesCleanupPendingUntilRetrySucceeds() {
        val failed = legacyUpgradeNoticeAfterCleanupResult(clean, detectedInspection, LegacyCleanupOutcome.INCOMPLETE)
        val acked = failed.copy(noticePending = false, acknowledged = true)
        assertTrue(acked.cleanupPending)
        assertFalse(acked.shouldShowNotice)

        val retried = legacyUpgradeNoticeAfterCleanupResult(acked, detectedInspection, LegacyCleanupOutcome.REMOVED)
        assertFalse(retried.cleanupPending)
        assertTrue(retried.acknowledged)
        assertFalse(retried.shouldShowNotice)
    }

    @Test
    fun stateDefaultsAreFalse() {
        val defaults = LegacyUpgradeNoticeState()
        assertEquals(false, defaults.noticePending)
        assertEquals(false, defaults.acknowledged)
        assertEquals(false, defaults.cleanupPending)
        assertFalse(defaults.shouldShowNotice)
    }
}
