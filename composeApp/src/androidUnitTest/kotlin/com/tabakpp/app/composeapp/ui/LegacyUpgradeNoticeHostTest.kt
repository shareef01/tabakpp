package com.tabakpp.app.composeapp.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.tabakpp.app.composeapp.R
import com.tabakpp.app.data.DatabaseInspection
import com.tabakpp.app.data.DatabaseInspectionOutcome
import com.tabakpp.app.data.LegacyCleanupOutcome
import com.tabakpp.app.data.LegacyUpgradeNoticeState
import com.tabakpp.app.data.LegacyUpgradeNoticeStore
import com.tabakpp.app.data.aggregatePendingMutationInspections
import com.tabakpp.app.data.legacyUpgradeNoticeAfterCleanupResult
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * IR-02-A — Compose/Robolectric verification of the one-time Android privacy
 * upgrade notice: content, retry variant, OK acknowledgement, restart before
 * acknowledgement, and one-time behaviour. Uses the real host composable,
 * Android string resources and the app's SharedPreferences pattern.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w411dp-h831dp-420dpi")
class LegacyUpgradeNoticeHostTest {

    @get:Rule
    val rule = createComposeRule()

    private lateinit var context: Context
    private lateinit var store: LegacyUpgradeNoticeStore

    private val detected = aggregatePendingMutationInspections(
        listOf(DatabaseInspection(DatabaseInspectionOutcome.DETECTED, pendingRows = 2))
    )

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().clear().commit()
        store = LegacyUpgradeNoticeStore(context)
    }

    @After
    fun tearDown() {
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().clear().commit()
    }

    private fun stateWithNoticePending(cleanupPending: Boolean = false): LegacyUpgradeNoticeState {
        val started = LegacyUpgradeNoticeState()
        store.markCleanupStarted(detected)
        store.recordCleanupResult(
            detected,
            if (cleanupPending) LegacyCleanupOutcome.INCOMPLETE else LegacyCleanupOutcome.REMOVED,
        )
        val state = store.read()
        return state
    }

    @Test
    fun cleanInstallAndSynchronizedUpgradeShowNoNotice() {
        // No persisted notice state at all (fresh install).
        rule.setContent { LegacyUpgradeNoticeHost(reducedMotion = true) }
        rule.onNodeWithText(context.getString(R.string.privacy_upgrade_title)).assertDoesNotExist()

        // Synchronized upgrade: inspection NONE, cleanup REMOVED.
        val none = aggregatePendingMutationInspections(
            listOf(DatabaseInspection(DatabaseInspectionOutcome.NONE))
        )
        val clean = legacyUpgradeNoticeAfterCleanupResult(LegacyUpgradeNoticeState(), none, LegacyCleanupOutcome.REMOVED)
        assertFalse(clean.shouldShowNotice)
    }

    @Test
    fun pendingStateShowsNoticeAndOkAcknowledgesOnceAcrossRestart() {
        stateWithNoticePending()
        var generation by mutableStateOf(0)
        rule.setContent {
            key(generation) { LegacyUpgradeNoticeHost(reducedMotion = true) }
        }

        val title = context.getString(R.string.privacy_upgrade_title)
        val message = context.getString(R.string.privacy_upgrade_message)
        val action = context.getString(R.string.privacy_upgrade_action)
        rule.onNodeWithText(title).assertIsDisplayed()
        rule.onNodeWithText(message).assertIsDisplayed()
        rule.onNodeWithText(action).assertIsDisplayed().assertHasClickAction()

        // "Restart" before acknowledging: recreating the host must show it again.
        rule.runOnIdle { generation++ }
        rule.waitForIdle()
        rule.onNodeWithText(title).assertIsDisplayed()

        // Acknowledge -> dialog gone, one-time state persisted.
        rule.onNodeWithText(action).performClick()
        rule.waitForIdle()
        rule.onNodeWithText(title).assertDoesNotExist()
        val afterAck = store.read()
        assertFalse(afterAck.noticePending)
        assertTrue(afterAck.acknowledged)
        assertFalse(afterAck.shouldShowNotice)

        // Restart after acknowledgement: never shown again.
        rule.runOnIdle { generation++ }
        rule.waitForIdle()
        rule.onNodeWithText(title).assertDoesNotExist()
    }

    @Test
    fun cleanupFailureShowsRetryVariantAndAcknowledgingKeepsCleanupPending() {
        stateWithNoticePending(cleanupPending = true)
        rule.setContent { LegacyUpgradeNoticeHost(reducedMotion = true) }

        val base = context.getString(R.string.privacy_upgrade_message)
        val retry = context.getString(R.string.privacy_upgrade_message_retry)
        assertTrue(retry != base)
        rule.onNodeWithText(retry).assertIsDisplayed()
        rule.onNodeWithText(base).assertDoesNotExist()

        rule.onNodeWithText(context.getString(R.string.privacy_upgrade_action)).performClick()
        rule.waitForIdle()
        rule.onNodeWithText(context.getString(R.string.privacy_upgrade_title)).assertDoesNotExist()
        val afterAck = store.read()
        assertTrue(afterAck.acknowledged)
        assertTrue(afterAck.cleanupPending)
        assertFalse(afterAck.shouldShowNotice)
    }

    @Test
    fun acknowledgingBeforeCleanupRetryStillSuppressesNoticeAfterRetry() {
        stateWithNoticePending(cleanupPending = true)
        store.acknowledge()
        store.recordCleanupResult(detected, LegacyCleanupOutcome.REMOVED)
        rule.setContent { LegacyUpgradeNoticeHost(reducedMotion = true) }
        rule.onNodeWithText(context.getString(R.string.privacy_upgrade_title)).assertDoesNotExist()
        val state = store.read()
        assertTrue(state.acknowledged)
        assertFalse(state.cleanupPending)
        assertFalse(state.shouldShowNotice)
    }
}
