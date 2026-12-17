package com.tabakpp.app.data

import kotlin.test.Test
import kotlin.test.assertEquals

/** RC-02 — failed directory scans can never report nothing-to-do or confirmed removal. */
class LegacyCleanupScanDecisionTest {
    @Test
    fun completeEmptyScanIsNothingToDo() {
        assertEquals(
            LegacyCleanupOutcome.NOTHING_TO_DO,
            legacyCleanupOutcome(initialScanComplete = true, finalScanComplete = true, matchedFiles = 0, remainingFiles = 0, failedFiles = 0),
        )
    }

    @Test
    fun failedDirectoryListingIsIncompleteNotNothingToDo() {
        assertEquals(
            LegacyCleanupOutcome.INCOMPLETE,
            legacyCleanupOutcome(initialScanComplete = false, finalScanComplete = true, matchedFiles = 0, remainingFiles = 0, failedFiles = 0),
        )
        assertEquals(
            LegacyCleanupOutcome.INCOMPLETE,
            legacyCleanupOutcome(initialScanComplete = false, finalScanComplete = false, matchedFiles = 0, remainingFiles = 0, failedFiles = 0),
        )
    }

    @Test
    fun completeScanWithNoRemainingFilesConfirmsRemoval() {
        assertEquals(
            LegacyCleanupOutcome.REMOVED,
            legacyCleanupOutcome(initialScanComplete = true, finalScanComplete = true, matchedFiles = 2, remainingFiles = 0, failedFiles = 0),
        )
    }

    @Test
    fun failedFinalScanCannotConfirmRemoval() {
        assertEquals(
            LegacyCleanupOutcome.INCOMPLETE,
            legacyCleanupOutcome(initialScanComplete = true, finalScanComplete = false, matchedFiles = 2, remainingFiles = 0, failedFiles = 0),
        )
    }

    @Test
    fun remainingFilesOrFailedDeletionIsIncomplete() {
        assertEquals(
            LegacyCleanupOutcome.INCOMPLETE,
            legacyCleanupOutcome(initialScanComplete = true, finalScanComplete = true, matchedFiles = 2, remainingFiles = 1, failedFiles = 0),
        )
        assertEquals(
            LegacyCleanupOutcome.INCOMPLETE,
            legacyCleanupOutcome(initialScanComplete = true, finalScanComplete = true, matchedFiles = 2, remainingFiles = 0, failedFiles = 1),
        )
    }
}
