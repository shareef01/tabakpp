package com.tabakpp.app.data

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import platform.Network.nw_path_get_status
import platform.Network.nw_path_monitor_create
import platform.Network.nw_path_monitor_set_queue
import platform.Network.nw_path_monitor_set_update_handler
import platform.Network.nw_path_monitor_start
import platform.Network.nw_path_status_satisfied
import platform.darwin.dispatch_queue_create

/**
 * iOS reachability via the Network framework's path monitor (parity with
 * AndroidNetworkObserver). Kotlin/Native sees only its C API (`nw_path_*`);
 * the Swift `NWPathMonitor` class is not visible to Kotlin.
 * Starts offline until the first path update so cold start does not pretend
 * the device is online before the monitor reports.
 */
@OptIn(ExperimentalForeignApi::class)
class IosNetworkObserver : NetworkObserver {
    private val _isOnline = MutableStateFlow(false)
    override val isOnline: StateFlow<Boolean> = _isOnline.asStateFlow()

    private val monitor = nw_path_monitor_create()
    private val queue = dispatch_queue_create("com.tabakpp.network", null)

    init {
        nw_path_monitor_set_update_handler(monitor) { path ->
            _isOnline.value = nw_path_get_status(path) == nw_path_status_satisfied
        }
        nw_path_monitor_set_queue(monitor, queue)
        nw_path_monitor_start(monitor)
    }
}
