package com.tabakpp.app.composeapp.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tabakpp.app.composeapp.theme.*
import com.tabakpp.app.domain.SmokingCalculator

/**
 * Quota status uses the same zero-target-safe three-state logic as
 * TrackerCard (items 4/5): a target of 0 never renders as a meaningless 0%,
 * and "at" is visually distinct (amber) from "over" (red).
 */
@Composable
fun MetricBanner(
    metrics: SmokingCalculator.GlobalMetrics,
    accentColor: Color,
    onEndDayClick: () -> Unit = {},
    isEndDayEnabled: Boolean = true,
    modifier: Modifier = Modifier
) {
    val limitStatus = SmokingCalculator.getLimitStatus(metrics.count.toDouble(), metrics.limit.toDouble())
    val isOverLimit = limitStatus.status == "over"
    val isAtLimit = limitStatus.status == "at"
    val progress = (if (metrics.limit > 0) metrics.progress.toFloat() else if (limitStatus.status == "under") 0f else 1f).coerceIn(0f, 1f)
    val reducedMotion = LocalReducedMotion.current
    val animatedProgress by animateFloatAsState(
        targetValue = progress,
        animationSpec = if (reducedMotion) snap() else spring()
    )
    val isWarning = progress >= 0.8f && !isOverLimit && !isAtLimit

    val stateColor = when {
        isOverLimit -> ErrorColor
        isAtLimit -> WarningColor
        isWarning -> WarningColor
        else -> accentColor
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .widthIn(max = 1024.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .tabakCardShadow(MaterialTheme.shapes.large)
                .insetHighlight(),
            shape = MaterialTheme.shapes.large,
            color = SurfaceBase,
            border = androidx.compose.foundation.BorderStroke(0.5.dp, Color.White.copy(alpha = 0.05f))
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    MetricItem(
                        label = "REMAINING",
                        value = maxOf(0, metrics.limit - metrics.count).toString(),
                        valueColor = if (isOverLimit) ErrorColor else Color.White,
                        modifier = Modifier.weight(1f)
                    )
                    GoalStatusItem(
                        goalStatus = metrics.goalStatus,
                        modifier = Modifier.weight(1f)
                    )
                    SpentMetricItem(
                        label = "SPENT TODAY",
                        spent = metrics.spentToday,
                        // Unavailable when the whole date is unavailable OR this
                        // component specifically is unresolved (never a €0).
                        available = metrics.todayAvailable && metrics.todayUnresolved?.spent != true,
                        modifier = Modifier.weight(1f)
                    )
                }

                Spacer(modifier = Modifier.height(20.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    MetricItem(
                        label = "ENGAGEMENT",
                        value = metrics.rank.uppercase(),
                        suffix = "${metrics.xp} XP",
                        valueColor = Color.White,
                        modifier = Modifier.weight(1f)
                    )
                    MetricItem(
                        label = "GOAL STREAK",
                        value = "${metrics.streak}",
                        suffix = if (metrics.streak == 1) "DAY" else "DAYS",
                        // Neutral, like the web: a 0-day streak in green read as success.
                        valueColor = Color.White,
                        modifier = Modifier.weight(1f)
                    )
                    MetricItem(
                        label = "LOG STREAK",
                        value = "${metrics.trackingStreak}",
                        suffix = if (metrics.trackingStreak == 1) "DAY" else "DAYS",
                        valueColor = Color.White,
                        modifier = Modifier.weight(1f)
                    )
                }

                Spacer(modifier = Modifier.height(20.dp))
                HorizontalDivider(thickness = 0.5.dp, color = BorderGlass)
                Spacer(modifier = Modifier.height(16.dp))

                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "DAILY USE",
                            style = TabakTypography.labelSmall.copy(color = TextMuted, letterSpacing = 1.sp, fontWeight = FontWeight.Black)
                        )
                        Text(
                            text = when {
                                isOverLimit -> "${limitStatus.aboveTarget.toInt()} OVER TARGET"
                                isAtLimit -> "AT TARGET"
                                else -> "${(progress * 100).toInt()}%"
                            },
                            style = TabakTypography.labelSmall.copy(
                                color = stateColor,
                                fontWeight = FontWeight.Black,
                                letterSpacing = 1.sp
                            )
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(8.dp)
                            .clip(RoundedCornerShape(100))
                            .background(Color.White.copy(alpha = 0.05f))
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(animatedProgress)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(100))
                                .background(stateColor)
                        )
                    }
                }
            }
        }

        if (metrics.hasOpenSession) {
            Spacer(modifier = Modifier.height(24.dp))
            Surface(
                onClick = onEndDayClick,
                enabled = isEndDayEnabled,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 60.dp)
                    .tabakPressScale(),
                color = WarningColor.copy(alpha = 0.06f),
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, WarningColor.copy(alpha = 0.18f))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Icon(
                        Icons.Default.WbSunny,
                        contentDescription = null,
                        modifier = Modifier.size(20.dp),
                        tint = WarningColor
                    )
                    Spacer(modifier = Modifier.width(12.dp))
                    Text(
                        "CLOSE TRACKING DAY",
                        style = TabakTypography.labelSmall.copy(
                            color = Color(0xFFFEF3C7).copy(alpha = 0.9f),
                            fontWeight = FontWeight.Black,
                            letterSpacing = 2.sp
                        )
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MetricItem(
    label: String,
    value: String,
    suffix: String = "",
    valueColor: Color,
    modifier: Modifier = Modifier
) {
    val isLong = value.length > 6
    val fontSize = if (isLong) 15.sp else 24.sp
    Column(modifier = modifier, horizontalAlignment = Alignment.Start) {
        Text(
            text = label,
            style = TabakTypography.labelSmall.copy(color = TextMuted, letterSpacing = 1.sp, fontWeight = FontWeight.Black)
        )
        Spacer(modifier = Modifier.height(4.dp))
        // FlowRow: a suffix that doesn't fit beside the value ("SCOUT" + "535 XP"
        // in a third of a phone width) drops to the next line instead of
        // squeezing the value and breaking a single word mid-letters.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = value,
                style = TabakTypography.headlineMedium.copy(
                    fontWeight = FontWeight.Black,
                    fontSize = fontSize,
                    lineHeight = if (isLong) 19.sp else 28.sp,
                    letterSpacing = if (isLong) 0.sp else (-0.5).sp
                ),
                color = valueColor,
                softWrap = value.contains(' '),
                modifier = Modifier.align(Alignment.Bottom)
            )
            if (suffix.isNotEmpty()) {
                Text(
                    text = suffix,
                    maxLines = 1,
                    softWrap = false,
                    style = TabakTypography.labelSmall.copy(
                        fontSize = 10.sp,
                        color = TextMuted,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 1.sp
                    ),
                    modifier = Modifier.align(Alignment.Bottom).padding(bottom = 4.dp)
                )
            }
        }
    }
}

/**
 * Today's aggregate goal status — communicates under/at/over in neutral text.
 * Uses domain-level GoalStatus (per-tracker worst state, not pooled) so the
 * UI contains no arithmetic. Color is semantic: accent (under), amber (at),
 * danger (over) — never relies on color alone to convey state.
 *
 * Aggregate wording uses tracker-count semantics (item 6): "N tracker(s) above
 * target" rather than pooled deltas, since tracker types may be heterogeneous.
 * Staying within target covers both at-target and under-target trackers.
 */
@Composable
private fun GoalStatusItem(
    goalStatus: SmokingCalculator.GoalStatus?,
    modifier: Modifier = Modifier
) {
    val goalColor = when (goalStatus?.status) {
        "over" -> ErrorColor
        "at" -> WarningColor
        "under" -> SuccessColor
        else -> TextMuted
    }
    val goalText = when (goalStatus) {
        null -> "No target set"
        else -> when (goalStatus.status) {
            "over" -> {
                val n = goalStatus.overTrackers
                "$n above target"
            }
            "at", "under" -> "Within target"
            else -> "No target set"
        }
    }
    MetricItem(
        label = "TODAY'S GOAL",
        value = goalText,
        valueColor = goalColor,
        modifier = modifier
    )
}

@Composable
private fun SpentMetricItem(
    label: String,
    spent: Double,
    available: Boolean = true,
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier, horizontalAlignment = Alignment.Start) {
        Text(
            text = label,
            style = TabakTypography.labelSmall.copy(color = TextMuted, letterSpacing = 1.sp, fontWeight = FontWeight.Black)
        )
        Spacer(modifier = Modifier.height(4.dp))
        if (!available) {
            // Fail-closed: an unavailable authoritative ledger is NOT a €0.
            Text(
                text = "—",
                style = TabakTypography.headlineMedium.copy(fontWeight = FontWeight.Black, fontSize = 24.sp),
                color = TextMuted
            )
            Text(
                text = "Unavailable",
                style = TabakTypography.labelSmall.copy(color = TextMuted)
            )
        } else {
            Text(
                text = SmokingCalculator.formatCurrency(spent),
                style = TabakTypography.headlineMedium.copy(fontWeight = FontWeight.Black, fontSize = 24.sp),
                // Spending is a fact, not a warning: amber is reserved for "at target".
                color = Color.White
            )
        }
    }
}
