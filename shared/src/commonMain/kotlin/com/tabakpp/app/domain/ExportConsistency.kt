package com.tabakpp.app.domain

import com.tabakpp.app.data.LifetimeAggregates
import com.tabakpp.app.data.UserProfile

/** Whether an export read settled, and how many passes it took (web `consistency` parity). */
data class ExportConsistency(val stable: Boolean, val attempts: Int)

/**
 * The profile fields that move whenever another device changes money between
 * "folded" and "open" (closing or editing a day, manual-log writes) or switches
 * the financial mode. Null [lifetimeAggregates]/[deleting] means no readable profile.
 */
data class ExportFingerprint(
    val lifetimeAggregates: LifetimeAggregates?,
    val financialMode: String,
    val deleting: Boolean?,
)

fun exportFingerprint(profile: UserProfile?, financialMode: String) =
    ExportFingerprint(profile?.lifetimeAggregates, financialMode, profile?.deleting)

/**
 * Collections are read one after another, so another device can change the
 * account mid-export (F-06, web `readCompleteExportSnapshot` parity). After each
 * pass the profile fingerprint is re-read; if it moved, the pass is repeated, up
 * to [maxAttempts]. The last snapshot is still returned when the account never
 * settles, marked `stable = false` so the UI can warn.
 *
 * Open-day counter taps don't move the fingerprint and aren't detected; they
 * never touch lifetime totals.
 */
suspend fun readConsistentExport(
    maxAttempts: Int = 3,
    readOnce: suspend () -> CompleteExportSnapshot,
    readFingerprint: suspend () -> ExportFingerprint,
): CompleteExportSnapshot {
    require(maxAttempts > 0) { "maxAttempts must be positive" }
    var attempt = 1
    while (true) {
        val snapshot = readOnce()
        val stable = readFingerprint() == exportFingerprint(snapshot.profile, snapshot.sourceFinancialMode)
        if (stable || attempt == maxAttempts) {
            return snapshot.copy(consistency = ExportConsistency(stable, attempt))
        }
        attempt++
    }
}
