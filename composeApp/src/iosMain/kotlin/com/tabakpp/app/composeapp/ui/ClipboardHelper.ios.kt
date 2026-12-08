package com.tabakpp.app.composeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import platform.UIKit.UIPasteboard

/** iOS clipboard: copies text to the general pasteboard. */
@Composable
actual fun rememberClipboardCopier(): (text: String, label: String) -> Unit =
    remember { { text, _ -> UIPasteboard.generalPasteboard.string = text } }
