package com.tabakpp.app.composeapp.ui

import androidx.compose.runtime.Composable

/**
 * Platform clipboard helper. Returns a function that copies `text` to the
 * system clipboard under `label`. Android uses ClipboardManager; iOS uses
 * UIPasteboard (which has no label).
 */
@Composable
expect fun rememberClipboardCopier(): (text: String, label: String) -> Unit
