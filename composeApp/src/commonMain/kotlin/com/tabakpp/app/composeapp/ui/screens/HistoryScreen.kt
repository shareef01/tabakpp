package com.tabakpp.app.composeapp.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.tabakpp.app.composeapp.theme.*
import com.tabakpp.app.composeapp.ui.components.ConfirmModal
import com.tabakpp.app.composeapp.ui.components.HistoryChart
import com.tabakpp.app.composeapp.ui.components.ManualEntryForm
import com.tabakpp.app.composeapp.ui.components.TabakChoiceChip
import com.tabakpp.app.data.LogEntry
import com.tabakpp.app.domain.SmokingCalculator
import com.tabakpp.app.viewmodels.RegistryViewModel
import kotlinx.coroutines.launch
import kotlin.time.Clock
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.minus
import kotlinx.datetime.todayIn

/**
 * Platinum Analytics Vault.
 * Features "Deep Zinc" surfaces and 0.5dp milled highlights.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryScreen(
    viewModel: RegistryViewModel,
    innerPadding: PaddingValues = PaddingValues(0.dp),
    snackbarHostState: SnackbarHostState
) {
    val logs by viewModel.historyLogs.collectAsStateWithLifecycle()
    val metrics by viewModel.metrics.collectAsStateWithLifecycle()
    val loading by viewModel.loading.collectAsStateWithLifecycle()
    val trackingDay by viewModel.trackingDay.collectAsStateWithLifecycle()
    val historyIsTruncated by viewModel.historyIsTruncated.collectAsStateWithLifecycle()
    val dayDocs by viewModel.historyDays.collectAsStateWithLifecycle()
    val activeCounts by viewModel.activeCounts.collectAsStateWithLifecycle()
    val loadingOlder by viewModel.loadingOlderHistory.collectAsStateWithLifecycle()
    val hasOlder by viewModel.hasOlderHistory.collectAsStateWithLifecycle()
    val records = remember(logs, dayDocs) { com.tabakpp.app.domain.historyRecords(logs, dayDocs) }
    val configs by viewModel.configs.collectAsStateWithLifecycle()
    val ledgers by viewModel.ledgers.collectAsStateWithLifecycle()
    var historySubView by rememberSaveable { mutableStateOf("history") }

    val scope = rememberCoroutineScope()
    val accentColor = LocalAccentColor.current

    var logToEditId by rememberSaveable { mutableStateOf<String?>(null) }
    val recordToEdit = records.firstOrNull { it.key == logToEditId }
    val logToEdit = recordToEdit?.displayLog()
    var logPendingDelete by remember { mutableStateOf<LogEntry?>(null) }
    var showAddEntry by rememberSaveable { mutableStateOf(false) }
    var historyPeriod by rememberSaveable { mutableStateOf(30) }
    val periodLogs = remember(records, historyPeriod, trackingDay) {
        val anchor = runCatching { LocalDate.parse(trackingDay) }.getOrElse {
            Clock.System.todayIn(TimeZone.currentSystemDefault())
        }
        val cutoff = anchor.minus(historyPeriod - 1, DateTimeUnit.DAY)
        records.filter { runCatching { LocalDate.parse(it.date) >= cutoff }.getOrDefault(false) }.map { it.displayLog() }
    }
    val groupedLogs = remember(records) { records.groupBy { it.date } }
    val sortedDates = remember(groupedLogs) { groupedLogs.keys.sortedDescending() }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = innerPadding.calculateTopPadding())
    ) {
        if (loading) {
            Box(
                modifier = Modifier.fillMaxSize().semantics { stateDescription = "Loading history" },
                contentAlignment = Alignment.Center
            ) {
                CircularProgressIndicator(color = accentColor, strokeWidth = 2.dp)
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    start = 16.dp,
                    end = 16.dp,
                    top = 16.dp,
                    bottom = innerPadding.calculateBottomPadding()
                ),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                // SUB-VIEW SELECTOR
                item {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TabakChoiceChip(
                            selected = historySubView == "history",
                            onClick = { historySubView = "history" },
                            label = "History",
                            modifier = Modifier.weight(1f)
                        )
                        TabakChoiceChip(
                            selected = historySubView == "insights",
                            onClick = { historySubView = "insights" },
                            label = "Insights",
                            modifier = Modifier.weight(1f)
                        )
                    }
                }

                // INSIGHTS SUBVIEW
                if (historySubView == "insights") {
                    item {
                        HistoricalInsightsContent(
                            logs = logs,
                            dayDocs = dayDocs,
                            trackingDay = trackingDay,
                            activeCounts = activeCounts,
                            ledgers = ledgers,
                            modifier = Modifier.padding(vertical = 8.dp)
                        )
                    }
                }

                // HISTORY SUBVIEW (existing content)
                if (historySubView == "history") {
                // TREND ANALYSIS BLOCK
                item {
                    Column {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            listOf(7, 14, 30, 90).forEach { days ->
                                TabakChoiceChip(
                                    selected = historyPeriod == days,
                                    onClick = { historyPeriod = days },
                                    label = "$days days",
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(12.dp))
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .tabakCardShadow(MaterialTheme.shapes.large)
                                .insetHighlight(),
                            shape = MaterialTheme.shapes.large,
                            color = SurfaceBase,
                            border = BorderStroke(0.5.dp, Color.White.copy(alpha = 0.05f))
                        ) {
                            Column(modifier = Modifier.padding(24.dp)) {
                                Text(
                                    "DAILY USE",
                                    style = TabakTypography.labelSmall.copy(letterSpacing = 2.sp, fontWeight = FontWeight.Black),
                                    color = accentColor
                                )
                                Spacer(modifier = Modifier.height(24.dp))
                                val velocitySeries = remember(logs, dayDocs, trackingDay, historyPeriod, activeCounts) {
                                    SmokingCalculator.buildVelocitySeries(
                                        logs = logs,
                                        dayDocs = dayDocs,
                                        trackingDay = trackingDay,
                                        days = historyPeriod,
                                        activeCounts = activeCounts
                                    )
                                }
                                HistoryChart(
                                    series = velocitySeries,
                                    accentColor = accentColor,
                                    modifier = Modifier.height(180.dp).padding(horizontal = 8.dp)
                                )
                            }
                        }
                    }
                }

                // METRICS GRID
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        HistoryGroupHeader("at a glance")
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            MetricBlock(
                                value = "${metrics?.streak ?: 0}",
                                label = if (metrics?.streak == 1) "day" else "days",
                                subLabel = "GOAL STREAK",
                                icon = Icons.Default.Whatshot,
                                modifier = Modifier.weight(1f)
                            )
                            MetricBlock(
                                value = if (metrics?.todayAvailable == false || metrics?.todayUnresolved?.spent == true) "—"
                                    else SmokingCalculator.formatCurrency(metrics?.spentToday ?: 0.0),
                                label = "today",
                                subLabel = if (metrics?.todayAvailable == false || metrics?.todayUnresolved?.spent == true) "UNAVAILABLE" else "SPENT",
                                icon = Icons.Default.Wallet,
                                modifier = Modifier.weight(1f)
                            )
                        }
                        val hasAnyBaseline = configs.any { it.baseline != null } || metrics?.hasBaseline == true
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            if (hasAnyBaseline) {
                                MetricBlock(
                                    value = SmokingCalculator.formatCurrency(metrics?.baselineSavedLifetime ?: 0.0),
                                    label = if (metrics?.todayAvailable == false) "partial · vs. baseline" else "vs. baseline",
                                    subLabel = "SAVED",
                                    icon = Icons.Default.Savings,
                                    modifier = Modifier.weight(1f)
                                )
                            } else {
                                BaselinePromptBlock(modifier = Modifier.weight(1f))
                            }
                            MetricBlock(
                                value = SmokingCalculator.formatLifeMinutes(metrics?.recovered ?: 0),
                                label = "pop. est. · lost ${SmokingCalculator.formatLifeMinutes(metrics?.lifeLost ?: 0)}",
                                subLabel = "EST. RECOVERED",
                                icon = Icons.Default.Favorite,
                                modifier = Modifier.weight(1f)
                            )
                        }
                        Text(
                            text = "\"Est. Recovered\" / \"lost\" are population-level life-expectancy estimates (≈11 min per unit), not a personal medical measurement.",
                            style = TabakTypography.bodySmall.copy(fontSize = 11.sp, lineHeight = 16.sp),
                            color = TextMuted,
                            modifier = Modifier.padding(horizontal = 4.dp)
                        )
                    }
                }

                // LOG HEADER
                item {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        HistoryGroupHeader("session log")
                        IconButton(onClick = { showAddEntry = true }, modifier = Modifier.size(48.dp)) {
                            Icon(
                                Icons.Default.Add,
                                contentDescription = "Add manual entry",
                                tint = accentColor,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                }

                if (historyIsTruncated) {
                    item {
                        Text(
                            "The live window is bounded. Load older history below to view earlier records; lifetime totals remain authoritative.",
                            style = TabakTypography.bodySmall,
                            color = WarningColor,
                            modifier = Modifier.padding(horizontal = 4.dp)
                        )
                    }
                }

                if (records.isEmpty()) {
                    item {
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Icon(Icons.Default.History, contentDescription = null, tint = TextDisabled, modifier = Modifier.size(32.dp))
                            Spacer(modifier = Modifier.height(12.dp))
                            Text(
                                "Your tracked days will appear here.",
                                style = TabakTypography.bodyMedium,
                                color = TextMuted
                            )
                        }
                    }
                } else {
                    sortedDates.forEach { date ->
                        item(key = "date-$date") {
                            Text(
                                text = SmokingCalculator.formatDateDisplay(date).uppercase(),
                                style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, color = TextMuted),
                                modifier = Modifier.padding(start = 4.dp)
                            )
                        }
                        items(
                            items = groupedLogs[date].orEmpty(),
                            key = { record -> record.key }
                        ) { record ->
                            LogItem(
                                log = record.displayLog(),
                                onEdit = { logToEditId = record.key },
                                onDelete = if (record is com.tabakpp.app.domain.HistoryRecord.Log) ({ logPendingDelete = record.value }) else null
                            )
                        }
                    }
                }
                if (hasOlder) {
                    item {
                        TextButton(onClick = viewModel::loadOlderHistory, enabled = !loadingOlder, modifier = Modifier.fillMaxWidth()) {
                            Text(if (loadingOlder) "Loading…" else "Load older history")
                        }
                    }
                }
            }
            } // close history subview conditional
        } // close LazyColumn lambda
    } // close else

    if (logToEdit != null) {
        ModalBottomSheet(
            onDismissRequest = { logToEditId = null },
            containerColor = Color(0xFF0F0F12)
        ) {
            val configs by viewModel.configs.collectAsStateWithLifecycle()
            ManualEntryForm(
                configs = com.tabakpp.app.domain.historyEditConfigs(logToEdit, configs),
                initialLog = logToEdit,
                accentColor = accentColor,
                onSave = { _, counts ->
                    when (recordToEdit) {
                        is com.tabakpp.app.domain.HistoryRecord.Day -> viewModel.updateDayRecord(recordToEdit.date, counts)
                        is com.tabakpp.app.domain.HistoryRecord.Log -> viewModel.updateLog(recordToEdit.value.id, counts)
                        null -> Unit
                    }
                    logToEditId = null
                },
                onDismiss = { logToEditId = null }
            )
        }
    }

    if (showAddEntry) {
        ModalBottomSheet(
            onDismissRequest = { showAddEntry = false },
            containerColor = Color(0xFF0F0F12)
        ) {
            val configs by viewModel.configs.collectAsStateWithLifecycle()
            ManualEntryForm(
                configs = configs,
                initialDate = trackingDay,
                maxDate = trackingDay,
                accentColor = accentColor,
                onSave = { date, counts ->
                    viewModel.createManualEntry(date, counts)
                    showAddEntry = false
                },
                onDismiss = { showAddEntry = false }
            )
        }
    }

    logPendingDelete?.let { pending ->
        ConfirmModal(
            title = "Delete entry?",
            message = "This removes the session from history and adjusts lifetime totals. You can undo briefly afterward.",
            confirmLabel = "Delete",
            onConfirm = {
                val log = pending
                logPendingDelete = null
                viewModel.deleteLog(log) {
                    scope.launch {
                        val result = snackbarHostState.showSnackbar(
                            message = "Entry deleted",
                            actionLabel = "Undo",
                            duration = SnackbarDuration.Short
                        )
                        if (result == SnackbarResult.ActionPerformed) {
                            viewModel.restoreLog(log)
                        }
                    }
                }
            },
            onDismiss = { logPendingDelete = null }
        )
    }
}

@Composable
private fun BaselinePromptBlock(modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier
            .heightIn(min = 120.dp)
            .tabakCardShadow(RoundedCornerShape(16.dp))
            .insetHighlight(),
        shape = RoundedCornerShape(16.dp),
        color = SurfaceBase,
        border = BorderStroke(0.5.dp, Color.White.copy(alpha = 0.06f))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .background(Color.White.copy(alpha = 0.05f), RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.Savings, contentDescription = null, tint = TextMuted, modifier = Modifier.size(18.dp))
                }
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    "SAVED",
                    style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, color = TextMuted),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.height(12.dp))
            Text(
                "Set a baseline on a tracker to calculate reduction.",
                style = TabakTypography.bodySmall.copy(fontSize = 12.sp, lineHeight = 17.sp),
                color = TextMuted
            )
        }
    }
}

@Composable
private fun MetricBlock(
    value: String, 
    label: String, 
    subLabel: String, 
    icon: androidx.compose.ui.graphics.vector.ImageVector, 
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier
            .heightIn(min = 120.dp)
            .tabakCardShadow(RoundedCornerShape(24.dp))
            .insetHighlight(),
        shape = RoundedCornerShape(24.dp),
        color = SurfaceBase,
        border = BorderStroke(0.5.dp, Color.White.copy(alpha = 0.05f))
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val accent = LocalAccentColor.current
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .background(accent.copy(alpha = 0.12f), RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(18.dp))
                }
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    subLabel.uppercase(),
                    style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, color = TextMuted),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.height(20.dp))
            Text(
                value,
                style = TabakTypography.headlineMedium.copy(fontSize = 26.sp, fontWeight = FontWeight.Black),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(label.uppercase(), style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp), color = TextMuted)
        }
    }
}

@Composable
private fun HistoryGroupHeader(title: String) {
    Text(
        text = title.uppercase(),
        style = TabakTypography.labelSmall.copy(color = TextMuted, letterSpacing = 2.sp, fontWeight = FontWeight.Black),
        modifier = Modifier.padding(start = 4.dp)
    )
}

@Composable
fun LogItem(
    log: LogEntry,
    onEdit: () -> Unit,
    onDelete: (() -> Unit)?,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .tabakCardShadow(RoundedCornerShape(20.dp))
            .insetHighlight(),
        shape = RoundedCornerShape(20.dp),
        color = SurfaceBase,
        border = BorderStroke(0.5.dp, Color.White.copy(alpha = 0.05f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f)) {
                val totalUnits = log.counts.values.sum().toInt()
                Text(
                    text = "$totalUnits ${if (totalUnits == 1) "UNIT" else "UNITS"} LOGGED",
                    style = TabakTypography.bodyLarge.copy(fontWeight = FontWeight.Black),
                    color = TextPrimary
                )
                Text(
                    text = when (log.origin) {
                        "DAY_RESET" -> "Ended day"
                        "DAY_RECORD" -> "Tracked day"
                        "LEGACY_RECOVERY" -> "Recovered legacy counts · historical money unknown"
                        "MANUAL_ENTRY" -> "Manual entry"
                        else -> log.origin.lowercase().replace('_', ' ')
                    },
                    style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp),
                    color = TextMuted
                )
            }
            
            // Each action names its day: identical "Edit history entry" labels
            // on every row left TalkBack users unable to tell rows apart
            // (web parity: "Edit entry for <date>").
            val day = SmokingCalculator.formatDateDisplay(log.logDate)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                IconButton(onClick = onEdit, modifier = Modifier.size(48.dp)) {
                    Icon(Icons.Default.Edit, contentDescription = "Edit entry for $day", tint = TextMuted, modifier = Modifier.size(18.dp))
                }
                if (onDelete != null) IconButton(onClick = onDelete, modifier = Modifier.size(48.dp)) {
                    Icon(Icons.Default.Delete, contentDescription = "Delete entry for $day", tint = ErrorColor, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}
