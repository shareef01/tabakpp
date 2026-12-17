package com.tabakpp.app.data

import android.content.Context
import android.content.SharedPreferences

/**
 * Minimal non-sensitive state for the one-time Android privacy upgrade notice.
 * Uses the app's existing `tabakpp_prefs` preference file (same file as
 * [AndroidLocalSettings]); values are three booleans only. No personal data,
 * mutation content, account identifier, document path or tracking information
 * is stored.
 */
data class LegacyUpgradeNoticeState(
    val noticePending: Boolean = false,
    val acknowledged: Boolean = false,
    val cleanupPending: Boolean = false,
) {
    /** One-time notice: once acknowledged it is never shown again. */
    val shouldShowNotice: Boolean get() = noticePending && !acknowledged
}

/**
 * Pure transition used before and after a cleanup attempt.
 *
 * `markCleanupStarted` is persisted BEFORE deleting files so an interrupted
 * upgrade (process death mid-cleanup) still delivers an accurate notice on the
 * next launch: prior cleanupPending is treated as "incomplete/interrupted".
 */
fun legacyUpgradeNoticeAfterCleanupStart(
    previous: LegacyUpgradeNoticeState,
    inspection: PendingMutationInspection?,
): LegacyUpgradeNoticeState = previous.copy(
    noticePending = previous.noticePending || inspection?.needsNotice == true,
    cleanupPending = true,
)

/**
 * Pure transition after a cleanup attempt. `inspection` is null when no legacy
 * database files existed (nothing to inspect); `outcome` is the filesystem-
 * verified result. A later clean run never erases an unacknowledged notice.
 */
fun legacyUpgradeNoticeAfterCleanupResult(
    previous: LegacyUpgradeNoticeState,
    inspection: PendingMutationInspection?,
    outcome: LegacyCleanupOutcome,
    /**
     * True only when an earlier launch left cleanupPending set. The current
     * launch's provisional `markCleanupStarted` flag must not count as an
     * interruption; cleanup passes the pre-run value explicitly (defaults to
     * the previous state for pure/test callers).
     */
    priorCleanupPending: Boolean = previous.cleanupPending,
): LegacyUpgradeNoticeState {
    val priorInterrupted = priorCleanupPending
    val needsNotice = inspection?.needsNotice == true ||
        outcome == LegacyCleanupOutcome.INCOMPLETE ||
        priorInterrupted
    return previous.copy(
        noticePending = previous.noticePending || needsNotice,
        cleanupPending = outcome == LegacyCleanupOutcome.INCOMPLETE,
    )
}

/** SharedPreferences persistence for [LegacyUpgradeNoticeState] (booleans only). */
class LegacyUpgradeNoticeStore(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun read(): LegacyUpgradeNoticeState = LegacyUpgradeNoticeState(
        noticePending = prefs.getBoolean(KEY_NOTICE_PENDING, false),
        acknowledged = prefs.getBoolean(KEY_ACKNOWLEDGED, false),
        cleanupPending = prefs.getBoolean(KEY_CLEANUP_PENDING, false),
    )

    fun markCleanupStarted(inspection: PendingMutationInspection?) {
        val previous = read()
        writeIfChanged(previous, legacyUpgradeNoticeAfterCleanupStart(previous, inspection))
    }

    fun recordCleanupResult(
        inspection: PendingMutationInspection?,
        outcome: LegacyCleanupOutcome,
        priorCleanupPending: Boolean = read().cleanupPending,
    ) {
        val previous = read()
        writeIfChanged(
            previous,
            legacyUpgradeNoticeAfterCleanupResult(previous, inspection, outcome, priorCleanupPending),
        )
    }

    /** Acknowledge/dismiss the notice. Never changes cleanup policy or files. */
    fun acknowledge() {
        val previous = read()
        writeIfChanged(previous, previous.copy(noticePending = false, acknowledged = true))
    }

    private fun writeIfChanged(previous: LegacyUpgradeNoticeState, next: LegacyUpgradeNoticeState) {
        // Fresh installs / clean synchronized upgrades that need no notice
        // persist nothing at all.
        if (previous == next) return
        prefs.edit()
            .putBoolean(KEY_NOTICE_PENDING, next.noticePending)
            .putBoolean(KEY_ACKNOWLEDGED, next.acknowledged)
            .putBoolean(KEY_CLEANUP_PENDING, next.cleanupPending)
            .apply()
    }

    companion object {
        const val PREFS_NAME = "tabakpp_prefs"
        const val KEY_NOTICE_PENDING = "legacy_upgrade_notice_pending"
        const val KEY_ACKNOWLEDGED = "legacy_upgrade_notice_acknowledged"
        const val KEY_CLEANUP_PENDING = "legacy_upgrade_cleanup_pending"
    }
}
