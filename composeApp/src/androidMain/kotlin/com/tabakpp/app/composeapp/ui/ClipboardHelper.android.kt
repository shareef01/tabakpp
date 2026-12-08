package com.tabakpp.app.composeapp.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext

/** Android clipboard: copies text to the system clipboard. */
@Composable
actual fun rememberClipboardCopier(): (text: String, label: String) -> Unit {
    val context = LocalContext.current
    return remember(context) {
        { text, label ->
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText(label, text))
        }
    }
}
