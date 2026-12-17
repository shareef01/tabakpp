package com.tabakpp.app.composeapp.ui

import android.util.Log
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.tabakpp.app.composeapp.R
import com.tabakpp.app.composeapp.theme.TabakTheme
import com.tabakpp.app.composeapp.theme.TextMuted
import com.tabakpp.app.composeapp.theme.TextPrimary
import com.tabakpp.app.data.LegacyUpgradeNoticeStore

/**
 * One-time Android privacy upgrade notice (IR-02-A).
 *
 * Shown only when the persisted cleanup state says the notice is pending and
 * not yet acknowledged: legacy pending mutations were DETECTED or inspection
 * was UNKNOWN/incomplete, or the cleanup was interrupted/failed. Clean installs
 * and clean synchronized upgrades never set the pending flag.
 *
 * Uses the standard Material3 [AlertDialog] with a single OK action (accessible
 * dialog semantics, 48dp touch target, theme contrast) and Android string
 * resources so the notice is localizable. The current app ships English only;
 * no other locale resources exist yet.
 *
 * Dismissing/acknowledging only records the one-time notice state; it never
 * changes the privacy cleanup policy or retries/deletes files.
 */
@Composable
fun LegacyUpgradeNoticeHost(reducedMotion: Boolean = false) {
    val context = LocalContext.current
    val store = remember(context) { LegacyUpgradeNoticeStore(context) }
    var state by remember { mutableStateOf(store.read()) }
    if (!state.shouldShowNotice) return

    val acknowledge = {
        // Acknowledgement is persisted synchronously (commit). On failure we
        // still hide it for this process but must not claim durability: it may
        // reappear after a restart (privacy-safe log, no sensitive data).
        if (!store.acknowledge()) {
            Log.w("LegacyUpgradeNotice", "Notice acknowledgement could not be persisted; it may reappear after restart")
        }
        state = store.read()
    }

    TabakTheme(reducedMotion = reducedMotion) {
        AlertDialog(
            onDismissRequest = acknowledge,
            title = {
                Text(
                    text = stringResource(R.string.privacy_upgrade_title),
                    style = MaterialTheme.typography.titleLarge,
                )
            },
            text = {
                Text(
                    text = stringResource(
                        if (state.cleanupPending) R.string.privacy_upgrade_message_retry
                        else R.string.privacy_upgrade_message
                    ),
                    style = MaterialTheme.typography.bodyMedium,
                )
            },
            confirmButton = {
                TextButton(onClick = acknowledge) {
                    Text(stringResource(R.string.privacy_upgrade_action))
                }
            },
            containerColor = Color(0xFF141416),
            titleContentColor = TextPrimary,
            textContentColor = TextMuted,
        )
    }
}
