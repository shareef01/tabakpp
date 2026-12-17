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

/**
 * Persistence boundary for notice state. [write] must be synchronous/durable:
 * return `true` only when the state has been committed so it survives process
 * death, and `false` when the commit failed. Callers must not treat an
 * in-memory SharedPreferences view as durable after `false`.
 */
interface LegacyUpgradeNoticePersistence {
    fun read(): LegacyUpgradeNoticeState
    fun write(state: LegacyUpgradeNoticeState): Boolean
}

/**
 * SharedPreferences implementation. Uses `Editor.commit()` (synchronous disk
 * write) rather than `apply()` so the pre-deletion marker is durable before
 * destructive cleanup starts. The write is a tiny three-boolean update with no
 * retry loop; failure returns `false` and never blocks startup indefinitely.
 */
internal class SharedPreferencesLegacyUpgradeNoticePersistence(context: Context) :
    LegacyUpgradeNoticePersistence {
    private val prefs: SharedPreferences =
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)

    override fun read(): LegacyUpgradeNoticeState = LegacyUpgradeNoticeState(
        noticePending = prefs.getBoolean(LegacyUpgradeNoticeStore.KEY_NOTICE_PENDING, false),
        acknowledged = prefs.getBoolean(LegacyUpgradeNoticeStore.KEY_ACKNOWLEDGED, false),
        cleanupPending = prefs.getBoolean(LegacyUpgradeNoticeStore.KEY_CLEANUP_PENDING, false),
    )

    override fun write(state: LegacyUpgradeNoticeState): Boolean =
        prefs.edit()
            .putBoolean(LegacyUpgradeNoticeStore.KEY_NOTICE_PENDING, state.noticePending)
            .putBoolean(LegacyUpgradeNoticeStore.KEY_ACKNOWLEDGED, state.acknowledged)
            .putBoolean(LegacyUpgradeNoticeStore.KEY_CLEANUP_PENDING, state.cleanupPending)
            .commit()
}

/**
 * Notice-state store. Every mutating method returns `true` only when the new
 * state was durably committed (or no write was needed); `false` means the
 * in-memory view may be ahead of disk and must NOT be claimed durable.
 */
class LegacyUpgradeNoticeStore internal constructor(
    private val persistence: LegacyUpgradeNoticePersistence,
) {
    constructor(context: Context) : this(SharedPreferencesLegacyUpgradeNoticePersistence(context))

    fun read(): LegacyUpgradeNoticeState = persistence.read()

    /** @return true only when the pre-deletion marker is durably persisted. */
    fun markCleanupStarted(inspection: PendingMutationInspection?): Boolean {
        val previous = read()
        return writeIfChanged(previous, legacyUpgradeNoticeAfterCleanupStart(previous, inspection))
    }

    fun recordCleanupResult(
        inspection: PendingMutationInspection?,
        outcome: LegacyCleanupOutcome,
        priorCleanupPending: Boolean = read().cleanupPending,
    ): Boolean {
        val previous = read()
        return writeIfChanged(
            previous,
            legacyUpgradeNoticeAfterCleanupResult(previous, inspection, outcome, priorCleanupPending),
        )
    }

    /** Acknowledge/dismiss the notice. Never changes cleanup policy or files. */
    fun acknowledge(): Boolean {
        val previous = read()
        return writeIfChanged(previous, previous.copy(noticePending = false, acknowledged = true))
    }

    private fun writeIfChanged(previous: LegacyUpgradeNoticeState, next: LegacyUpgradeNoticeState): Boolean {
        // Fresh installs / clean synchronized upgrades that need no notice
        // persist nothing at all; that is already durable.
        if (previous == next) return true
        return persistence.write(next)
    }

    companion object {
        const val PREFS_NAME = "tabakpp_prefs"
        const val KEY_NOTICE_PENDING = "legacy_upgrade_notice_pending"
        const val KEY_ACKNOWLEDGED = "legacy_upgrade_notice_acknowledged"
        const val KEY_CLEANUP_PENDING = "legacy_upgrade_cleanup_pending"
    }
}
