package com.tabakpp.app.domain

import com.tabakpp.app.data.LifetimeAggregates
import com.tabakpp.app.data.UserProfile
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Android twin of the web "concurrent modification (F-06)" tests in registryService.test.js. */
class ExportConsistencyTest {

    /** Account state another device can change; [onCollectionsRead] fires mid-pass. */
    private class Account {
        var profile: UserProfile? = UserProfile(lifetimeAggregates = LifetimeAggregates(saved = 10.0))
        var mode = "LEGACY"
        var passes = 0

        suspend fun export(maxAttempts: Int = 3, onCollectionsRead: (Int) -> Unit = {}) = readConsistentExport(
            maxAttempts = maxAttempts,
            readOnce = {
                val profileRead = profile
                val modeRead = mode
                onCollectionsRead(++passes)
                CompleteExportSnapshot(generatedAt = "t", profile = profileRead, sourceFinancialMode = modeRead)
            },
            readFingerprint = { exportFingerprint(profile, mode) },
        )

        fun fold(credit: Double) {
            val p = profile!!
            profile = p.copy(lifetimeAggregates = p.lifetimeAggregates.copy(saved = p.lifetimeAggregates.saved + credit))
        }
    }

    @Test
    fun quietAccount_exportsInOnePass() = runTest {
        val account = Account()
        assertEquals(ExportConsistency(stable = true, attempts = 1), account.export().consistency)
        assertEquals(1, account.passes)
    }

    @Test
    fun foldMidExport_isRetriedUntilConsistent() = runTest {
        val account = Account()
        val snapshot = account.export { pass -> if (pass == 1) account.fold(7.0) }
        assertEquals(ExportConsistency(stable = true, attempts = 2), snapshot.consistency)
        assertEquals(17.0, snapshot.profile!!.lifetimeAggregates.saved)
    }

    @Test
    fun accountThatKeepsChanging_reportsUnstable() = runTest {
        val account = Account()
        val snapshot = account.export { account.fold(1.0) }
        assertEquals(ExportConsistency(stable = false, attempts = 3), snapshot.consistency)
        assertEquals(3, account.passes)
    }

    @Test
    fun modeSwitchAndDeletionMidExport_areDetected() = runTest {
        val switched = Account()
        val afterSwitch = switched.export { pass -> if (pass == 1) switched.mode = "OPTION_B" }
        assertEquals("OPTION_B", afterSwitch.sourceFinancialMode)
        assertEquals(2, afterSwitch.consistency!!.attempts)

        val deleting = Account()
        val afterDelete = deleting.export { pass -> if (pass == 1) deleting.profile = deleting.profile!!.copy(deleting = true) }
        assertEquals(2, afterDelete.consistency!!.attempts)
    }

    @Test
    fun unrelatedProfileEdit_doesNotRetry() = runTest {
        val account = Account()
        val snapshot = account.export { account.profile = account.profile!!.copy(name = "renamed") }
        assertEquals(ExportConsistency(stable = true, attempts = 1), snapshot.consistency)
    }
}
