package com.tabakpp.app.domain

import com.tabakpp.app.data.*
import kotlinx.datetime.*
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.round
import kotlin.time.Instant

object SmokingCalculator {
    const val DEFAULT_DAY_START_HOUR = 6
    private val SMOKING_TYPES = listOf(TrackerType.CIGARETTE, TrackerType.RYO_ROLL, TrackerType.JOINT_KING)

    /**
     * Population-level minutes-of-life-expectancy estimate per smoking unit
     * (item 6) — a COHORT AVERAGE (loosely, UK ASH / "11 minutes per
     * cigarette" life-expectancy literature), NOT a personalized medical
     * measurement. Never present a figure derived from this as a fact about
     * the individual user.
     */
    const val LIFE_MINUTES_PER_UNIT = 11

    fun hasOpenSession(activeCounts: Map<String, Double>?): Boolean {
        return activeCounts?.values?.any { it > 0 } ?: false
    }

    /**
     * Tracking day for [now]: before [dayStartHour] the session still belongs to
     * the previous day (night-owl mode).
     *
     * [timeZone] defaults to the device zone because the tracking day is a
     * *local* concept — a UTC default silently shifted the day by one for
     * anyone east of Greenwich after midnight, and by one the other way for the
     * Americas. Pass an explicit zone in tests.
     */
    fun getTrackingDate(
        now: Instant,
        dayStartHour: Int = DEFAULT_DAY_START_HOUR,
        timeZone: TimeZone = TimeZone.currentSystemDefault()
    ): String {
        val localDateTime = now.toLocalDateTime(timeZone)
        
        val date = if (localDateTime.hour < dayStartHour) {
            localDateTime.date.minus(1, DateTimeUnit.DAY)
        } else {
            localDateTime.date
        }
        return date.toString() // YYYY-MM-DD
    }

    private fun isDayArchiveLog(log: LogEntry): Boolean {
        return log.origin == "DAY_RESET" || log.id.endsWith("_DAY")
    }

    private fun aggregateLoggedCounts(logs: List<LogEntry>): Map<String, Map<String, Double>> {
        val dayArchives = mutableMapOf<String, Map<String, Double>>()
        val otherByDate = mutableMapOf<String, MutableMap<String, Double>>()

        logs.forEach { log ->
            val date = log.logDate
            if (isDayArchiveLog(log)) {
                dayArchives[date] = log.counts
            } else {
                val dateCounts = otherByDate.getOrPut(date) { mutableMapOf() }
                log.counts.forEach { (id, valCount) ->
                    dateCounts[id] = (dateCounts[id] ?: 0.0) + max(0.0, valCount)
                }
            }
        }

        val allDates = dayArchives.keys + otherByDate.keys
        return allDates.associateWith { date ->
            // Archives and manual entries on the same date both count;
            // an archive must not shadow manual entries added afterwards.
            mergeCounts(dayArchives[date], otherByDate[date] ?: emptyMap())
        }
    }

    fun aggregateDailyChartTotals(logs: List<LogEntry>): List<DateTotal> {
        val logged = aggregateLoggedCounts(logs)
        return logged.mapNotNull { (date, counts) ->
            try {
                LocalDate.parse(date)
                DateTotal(date, counts.values.sumOf { max(0.0, it) }.toInt())
            } catch (_: Exception) {
                null
            }
        }.sortedBy { it.date }
    }

    /** [total] is null for a date with no record at all (see [buildVelocitySeries]). */
    data class DateTotal(val date: String, val total: Int?)

    /**
     * Rolling per-day unit totals ending on [trackingDay] — the Kotlin mirror of
     * the web `SmokingCalculator.buildVelocitySeries`. Historical days come from
     * the legacy `logs` ledger merged with `days/{date}` documents; the final
     * (tracking) day uses the canonical effective overlay so it is neither
     * double-counted (AUD-001) nor lost after a day is closed (AUD-004).
     *
     * A past date with no record (no log entry and no day document) is `null`,
     * not 0: nothing was recorded, so the chart must show a gap rather than a
     * tobacco-free day. A recorded day keeps its total, including a recorded 0.
     * The tracking day is always a number: it is the live count so far.
     * Contract: `velocitySeries` cases in shared-tests/domain-fixtures.json.
     */
    fun buildVelocitySeries(
        logs: List<LogEntry>,
        dayDocs: List<DayDocument>,
        trackingDay: String,
        days: Int,
        activeCounts: Map<String, Double>
    ): List<DateTotal> {
        val legacyLogged = aggregateLoggedCounts(logs)
        val logged = mergeDayDocsIntoLogged(legacyLogged, dayDocs)
        val dayCountsByDate = dayDocCountsByDate(dayDocs)
        val anchor = try {
            LocalDate.parse(trackingDay)
        } catch (_: Exception) {
            return emptyList()
        }
        val out = mutableListOf<DateTotal>()
        for (i in days - 1 downTo 1) {
            val date = anchor.minus(i, DateTimeUnit.DAY).toString()
            val total = logged[date]?.values?.sumOf { max(0.0, it) }?.toInt()
            out += DateTotal(date, total)
        }
        val todayCounts = mergeEffectiveToday(legacyLogged[trackingDay], activeCounts, dayCountsByDate[trackingDay])
        out += DateTotal(trackingDay, todayCounts.values.sumOf { max(0.0, it) }.toInt())
        return out
    }

    fun groupLogsByDate(logs: List<LogEntry>): Map<String, List<LogEntry>> {
        return logs.groupBy { it.logDate }
    }

    fun calculateFinancials(
        counts: Map<String, Double>,
        configs: List<TrackerConfig>,
        defaultPrice: Double = 0.5
    ): FinancialResult {
        var wasted = 0.0
        var saved = 0.0

        configs.forEach { c ->
            if (!c.isFinanciallyTracked) return@forEach
            val count = max(0.0, counts[c.id] ?: 0.0)
            val limit = max(0, c.limit)
            val price = c.pricePerUnit ?: defaultPrice

            wasted += count * price
            saved += max(0.0, limit.toDouble() - count) * price
        }

        return FinancialResult(roundMoney(wasted), roundMoney(saved))
    }

    data class FinancialResult(val wasted: Double, val saved: Double)

    /**
     * Streak: consecutive days where EVERY streak config stayed within its
     * own TARGET for that day (per-config, not pooled). Counts today's live
     * session merged with anything already logged for the tracking day.
     *
     * [dayDocs] (optional, default empty) supplies `days/{date}` documents
     * from the dated-daily-document model. When a day has a stamped
     * [TrackerSnapshot] for a config, its target is read from that snapshot
     * rather than the config's current live limit (item 2) — so raising or
     * lowering today's target can never retroactively flip whether an old
     * day kept the streak alive. Days without a snapshot (legacy `logs`-only
     * data) fall back to the live limit, matching the pre-existing behavior
     * exactly.
     */
    fun calculateStreak(
        logs: List<LogEntry>,
        configs: List<TrackerConfig>,
        activeCounts: Map<String, Double>,
        trackingDay: String,
        dayDocs: List<DayDocument> = emptyList()
    ): Int {
        val streakConfigs = getStreakConfigs(configs)
        if (streakConfigs.isEmpty()) return 0

        val logged = aggregateLoggedCounts(logs).toMutableMap()
        dayDocs.forEach { day ->
            val counts = if (day.date == trackingDay && day.status != "closed" && activeCounts.isNotEmpty()) activeCounts else day.counts
            logged[day.date] = mergeCounts(logged[day.date], counts)
        }
        if (dayDocs.none { it.date == trackingDay } && activeCounts.isNotEmpty()) {
            logged[trackingDay] = mergeCounts(logged[trackingDay], activeCounts)
        }
        val snapshots = snapshotsByDate(dayDocs)
        val dayCountsByDate = dayDocCountsByDate(dayDocs)
        val loggedDates = logged.keys.sortedDescending()

        val yesterday = try {
            LocalDate.parse(trackingDay).minus(1, DateTimeUnit.DAY).toString()
        } catch (_: Exception) {
            ""
        }
        val mostRecent = loggedDates.firstOrNull()
        val sessionOpen = hasOpenSession(activeCounts)

        if (loggedDates.isEmpty() && !sessionOpen) return 0
        if (mostRecent != null && yesterday.isNotEmpty() && mostRecent < yesterday && !sessionOpen) return 0

        var streak = 0
        var cursor = try {
            LocalDate.parse(trackingDay)
        } catch (_: Exception) {
            return 0
        }

        for (i in 0 until 366) {
            val cursorStr = cursor.toString()
            // Today: the live overlay already carries today's persisted day-doc
            // counts, so start from the legacy-only base to avoid counting them
            // twice (AUD-001). Historical days use the merged counts.
            val dayCounts = logged[cursorStr]

            if (cursorStr != trackingDay && dayCounts == null) break

            val snapshotsForDay = snapshots[cursorStr]
            val withinLimits = streakConfigs.all { c ->
                val count = max(0.0, (dayCounts ?: emptyMap())[c.id] ?: 0.0)
                count <= effectiveTarget(snapshotsForDay, c).toDouble()
            }

            if (!withinLimits) break
            streak++
            cursor = try {
                cursor.minus(1, DateTimeUnit.DAY)
            } catch (_: Exception) {
                break
            }
        }
        return streak
    }

    /**
     * Tracking streak (item 7): consecutive days with ANY logged activity,
     * regardless of whether the day stayed within target. Deliberately
     * separate from [calculateStreak] (the goal streak) so "I tracked
     * consistently" and "I stayed on target" never collapse into one number.
     *
     * A day qualifies based on PRESENCE of a record (a day-doc, a log entry,
     * or a non-empty activeCounts map), not on positive sum. This correctly
     * distinguishes "tracked zero" (user interacted or explicitly logged 0)
     * from "untracked/missing" (no record at all) — a day with a zero-count
     * dayDoc or a zero-count manual entry still counts as tracked.
     */
    fun calculateTrackingStreak(
        logs: List<LogEntry>,
        activeCounts: Map<String, Double>,
        trackingDay: String,
        dayDocs: List<DayDocument> = emptyList()
    ): Int {
        if (trackingDay.isBlank()) return 0
        val logged = mergeDayDocsIntoLogged(aggregateLoggedCounts(logs), dayDocs)
        val loggedDates = logged.keys.sortedDescending()
        val hasTodayEvidence = logged.containsKey(trackingDay) || activeCounts.isNotEmpty()
        if (loggedDates.isEmpty() && !hasTodayEvidence) return 0
        val yesterday = try {
            LocalDate.parse(trackingDay).minus(1, DateTimeUnit.DAY).toString()
        } catch (_: Exception) {
            ""
        }
        val mostRecent = loggedDates.firstOrNull()
        if (mostRecent != null && yesterday.isNotEmpty() && mostRecent < yesterday && !hasTodayEvidence) return 0

        var streak = 0
        var cursor = try {
            LocalDate.parse(trackingDay)
        } catch (_: Exception) {
            return 0
        }
        for (i in 0 until 366) {
            val cursorStr = cursor.toString()
            val hasEntry = if (cursorStr == trackingDay) {
                logged.containsKey(cursorStr) || activeCounts.isNotEmpty()
            } else {
                logged.containsKey(cursorStr)
            }
            if (!hasEntry) break
            streak++
            cursor = try {
                cursor.minus(1, DateTimeUnit.DAY)
            } catch (_: Exception) {
                break
            }
        }
        return streak
    }

    private fun getStreakConfigs(configs: List<TrackerConfig>): List<TrackerConfig> {
        val smoking = configs.filter { SMOKING_TYPES.contains(it.type) }
        return if (smoking.isNotEmpty()) smoking else configs.filter { it.isPrimaryTracked }
    }

    /**
     * Overlay `days/{date}` documents onto counts already aggregated from
     * the legacy `logs` collection. A given calendar date is produced by
     * exactly one of the two collections in practice, so this is a safe
     * additive merge rather than a precedence question.
     */
    fun mergeDayDocsIntoLogged(
        logged: Map<String, Map<String, Double>>,
        dayDocs: List<DayDocument>
    ): Map<String, Map<String, Double>> {
        val out = logged.toMutableMap()
        dayDocs.forEach { d ->
            if (d.date.isNotBlank()) out[d.date] = mergeCounts(out[d.date], d.counts)
        }
        return out
    }

    /** `{ date -> trackerSnapshots }` for every day-doc that has one. */
    fun snapshotsByDate(dayDocs: List<DayDocument>): Map<String, Map<String, TrackerSnapshot>> {
        val out = mutableMapOf<String, Map<String, TrackerSnapshot>>()
        dayDocs.forEach { d -> if (d.date.isNotBlank()) out[d.date] = d.trackerSnapshots }
        return out
    }

    /** `{ date -> counts }` for every day-doc (its persisted counts, not snapshots). */
    private fun dayDocCountsByDate(dayDocs: List<DayDocument>): Map<String, Map<String, Double>> {
        val out = mutableMapOf<String, Map<String, Double>>()
        dayDocs.forEach { d -> if (d.date.isNotBlank()) out[d.date] = d.counts }
        return out
    }

    /**
     * Sum the stamped [LifetimeAggregates] credit of the legacy `logs` ledger
     * per date (AUD-003). A manual backfill already credits `lifetimeAggregates`
     * when written, so monthly insights must count the same money — mirroring
     * the lifetime rollup. Logs without a stamped credit contribute nothing
     * (their target/price was never stored; never fabricated).
     */
    private fun legacyCreditsByDate(logs: List<LogEntry>): Map<String, LifetimeAggregates> {
        val out = mutableMapOf<String, LifetimeAggregates>()
        logs.forEach { log ->
            val credit = log.aggregateCredit ?: return@forEach
            if (log.logDate.isBlank()) return@forEach
            val existing = out[log.logDate]
            out[log.logDate] = LifetimeAggregates(
                saved = (existing?.saved ?: 0.0) + credit.saved,
                wasted = (existing?.wasted ?: 0.0) + credit.wasted,
                smokingUnits = (existing?.smokingUnits ?: 0.0) + credit.smokingUnits,
                baselineSaved = (existing?.baselineSaved ?: 0.0) + credit.baselineSaved
            )
        }
        return out
    }

    /**
     * Effective historical target for a tracker on a given day — prefers the
     * stamped [TrackerSnapshot], falls back to the tracker's current live
     * limit only when no snapshot exists (legacy data). See item 2.
     */
    private fun effectiveTarget(snapshotsForDate: Map<String, TrackerSnapshot>?, config: TrackerConfig): Int {
        val snap = snapshotsForDate?.get(config.id)
        return if (snap != null) max(0, snap.target) else max(0, config.limit)
    }

    data class LimitStatus(val status: String, val aboveTarget: Double, val belowTarget: Double)

    /**
     * Zero-target-safe goal status (item 4/5). A target of 0 is a legitimate
     * goal ("none today"), not a meaningless denominator — this never
     * expresses status as a percentage of target. Three states only:
     * "under" (actual < target), "at" (actual == target — "limit reached",
     * not "over"), "over" (actual > target — "N above target").
     */
    fun getLimitStatus(actual: Double, target: Double): LimitStatus {
        val a = max(0.0, actual)
        val t = max(0.0, target)
        val diff = a - t
        return LimitStatus(
            status = if (diff > 0) "over" else if (diff == 0.0) "at" else "under",
            aboveTarget = max(0.0, diff),
            belowTarget = max(0.0, -diff)
        )
    }

    /**
     * Aggregate daily goal status across multiple trackers — per-tracker, never
     * pooled (item 7). Each participating tracker is evaluated individually via
     * [getLimitStatus], then the worst state is selected: over dominates
     * at dominates under. This prevents one tracker going over while another
     * is under from collapsing into within targets.
     *
     * Uses [getStreakConfigs] for tracker selection so the daily goal
     * uses the same smoking-first / isPrimaryTracked fallback contract as
     * [calculateStreak].
     *
     * Returns null when there are no participating trackers (no meaningful
     * target to evaluate), so the UI can defer to empty-state behavior (item 20)
     * rather than fabricating "0 below target".
     */
    data class GoalStatus(val status: String, val aboveTarget: Double, val belowTarget: Double, val overTrackers: Int, val atTrackers: Int, val underTrackers: Int, val totalTrackers: Int)

    fun getGoalStatus(counts: Map<String, Double>, configs: List<TrackerConfig>): GoalStatus? {
        val goalConfigs = getStreakConfigs(configs)
        if (goalConfigs.isEmpty()) return null
        var overCount = 0
        var atCount = 0
        var underCount = 0
        var totalAbove = 0.0
        var totalBelow = 0.0
        for (c in goalConfigs) {
            val ls = getLimitStatus(max(0.0, counts[c.id] ?: 0.0), max(0, c.limit).toDouble())
            totalAbove += ls.aboveTarget
            totalBelow += ls.belowTarget
            when (ls.status) {
                "over" -> overCount++
                "at" -> atCount++
                "under" -> underCount++
            }
        }
        val status = if (overCount > 0) "over" else if (atCount > 0) "at" else "under"
        return GoalStatus(status, totalAbove, totalBelow, overCount, atCount, underCount, goalConfigs.size)
    }

    data class Reduction(val baseline: Double, val actual: Double, val avoided: Double, val percent: Double?)

    /**
     * Reduction vs. a user-set baseline (item 3) — deliberately independent
     * of `target`. Returns null when no baseline is set so callers can
     * render the documented fallback ("Set a baseline to calculate
     * reduction.") instead of a fabricated or misleading number.
     */
    fun getReduction(actual: Double, baseline: Int?): Reduction? {
        if (baseline == null) return null
        val a = max(0.0, actual)
        val b = max(0.0, baseline.toDouble())
        val avoided = max(0.0, b - a)
        val percent = if (b > 0) avoided / b else null
        return Reduction(baseline = b, actual = a, avoided = avoided, percent = percent)
    }

    data class BaselineSavings(val moneySaved: Double, val unitsAvoided: Double, val hasBaseline: Boolean)

    /**
     * Money saved strictly from baseline vs. actual (item 3) — NEVER from
     * target vs. actual. A tracker with no baseline contributes nothing and
     * is flagged via [BaselineSavings.hasBaseline] so the UI can show an
     * honest fallback instead of a partial/misleading total.
     */
    fun calculateBaselineSavings(
        counts: Map<String, Double>,
        configs: List<TrackerConfig>,
        defaultPrice: Double = 0.5
    ): BaselineSavings {
        var moneySaved = 0.0
        var unitsAvoided = 0.0
        var hasBaseline = false
        configs.forEach { c ->
            val baseline = c.baseline ?: return@forEach
            hasBaseline = true
            val count = max(0.0, counts[c.id] ?: 0.0)
            val avoided = max(0.0, baseline.toDouble() - count)
            unitsAvoided += avoided
            if (!c.isFinanciallyTracked) return@forEach
            val price = c.pricePerUnit ?: defaultPrice
            moneySaved += avoided * price
        }
        return BaselineSavings(roundMoney(moneySaved), unitsAvoided, hasBaseline)
    }

    /**
     * Immutable-config-safe snapshot of a tracker, stamped onto a
     * `days/{date}` document whenever that day's counts change (item 2). A
     * historical day interprets its own counts using this stamp, never the
     * tracker's CURRENT settings.
     */
    fun buildTrackerSnapshot(config: TrackerConfig, defaultUnitPrice: Double = 0.5): TrackerSnapshot = TrackerSnapshot(
        name = config.name,
        type = config.type,
        target = max(0, config.limit),
        baseline = config.baseline?.let { max(0, it) },
        unitPrice = config.pricePerUnit ?: defaultUnitPrice,
        isFinanciallyTracked = config.isFinanciallyTracked,
        isPrimaryTracked = config.isPrimaryTracked
    )

    fun countsEqual(a: Map<String, Double>, b: Map<String, Double>): Boolean =
        (a.keys + b.keys).all { (a[it] ?: 0.0) == (b[it] ?: 0.0) }

    fun requireHistoricalPrices(counts: Map<String, Double>, snapshots: Map<String, TrackerSnapshot>) {
        if (snapshots.isEmpty() || counts.keys.any { it !in snapshots } ||
            snapshots.entries.any { (id, s) ->
                s.isFinanciallyTracked &&
                    (id in counts || s.target > 0 || (s.baseline ?: 0) > 0) &&
                    s.unitPrice == null
            }
        ) {
            throw IllegalStateException("HISTORICAL_PRICE_UNAVAILABLE")
        }
    }

    /**
     * Financial/unit contribution of a `days/{date}` document computed
     * ENTIRELY from its own stamped [TrackerSnapshot]s — never from live
     * tracker configs. This is what makes a day doc historically
     * self-contained (item 2): once written, its meaning cannot be changed
     * by editing, repricing, renaming, or deleting the live tracker
     * afterward.
     */
    fun computeDayCredit(
        counts: Map<String, Double>,
        trackerSnapshots: Map<String, TrackerSnapshot>,
        defaultUnitPrice: Double = 0.5
    ): LifetimeAggregates {
        var wasted = 0.0
        var saved = 0.0
        var smokingUnits = 0.0
        var baselineSaved = 0.0
        trackerSnapshots.forEach { (id, snap) ->
            val count = max(0.0, counts[id] ?: 0.0)
            val target = max(0, snap.target).toDouble()
            val price = snap.unitPrice ?: defaultUnitPrice
            if (snap.isFinanciallyTracked) {
                wasted += count * price
                saved += max(0.0, target - count) * price
                snap.baseline?.let { b -> baselineSaved += max(0.0, b - count) * price }
            }
            if (SMOKING_TYPES.contains(snap.type)) smokingUnits += count
        }
        return LifetimeAggregates(
            saved = roundMoney(saved),
            wasted = roundMoney(wasted),
            smokingUnits = round(smokingUnits),
            baselineSaved = roundMoney(baselineSaved)
        )
    }

    fun mergeCounts(base: Map<String, Double>?, extra: Map<String, Double>): Map<String, Double> {
        val out = base?.toMutableMap() ?: mutableMapOf()
        extra.forEach { (id, valCount) ->
            out[id] = (out[id] ?: 0.0) + max(0.0, valCount)
        }
        return out
    }

    /**
     * Canonical effective counts for the OPEN tracking day (AUD-001).
     *
     * `activeCounts` is the client's live overlay for today: the persisted
     * `days/{today}` counts PLUS unacknowledged pending operations (see
     * RegistryViewModel.publishCounterOverlay). Those persisted counts must
     * therefore never be added on top of it a second time. Only the legacy
     * `logs` ledger dated today — manual backfills / pre-migration archives,
     * which the overlay does not contain — is additive.
     *
     * `persistedDayDocCounts` is today's `days/{today}.counts` (the overlay's
     * base). When the overlay is momentarily EMPTY (its single-doc listener has
     * not delivered or errored) but today's day doc is known, the persisted
     * counts are used so today never vanishes from analytics. The overlay is
     * preferred when present — it is by construction a superset of the persisted
     * counts plus pending deltas.
     */
    fun mergeEffectiveToday(
        legacyTodayCounts: Map<String, Double>?,
        activeCounts: Map<String, Double>?,
        persistedDayDocCounts: Map<String, Double>? = null
    ): Map<String, Double> {
        val overlay = activeCounts ?: emptyMap()
        val base = if (overlay.isNotEmpty()) overlay else (persistedDayDocCounts ?: emptyMap())
        return mergeCounts(legacyTodayCounts, base)
    }

    /**
     * Read-only integrity primitive (see docs/financial-semantics.md): the
     * lifetimeAggregates a correctly-reconciled account SHOULD hold, recomputed
     * from stamped history — Σ folded day-doc credits + Σ log credits. It never
     * mutates anything and never recalculates historical money (it reads the
     * stamps as written). Basis of a one-time repair for the mixed old/new-client
     * `baselineSaved` drift.
     */
    fun expectedLifetimeAggregates(
        dayDocs: List<DayDocument> = emptyList(),
        logs: List<LogEntry> = emptyList()
    ): LifetimeAggregates {
        var saved = 0.0
        var wasted = 0.0
        var units = 0.0
        var baseline = 0.0
        fun add(c: LifetimeAggregates?) {
            if (c == null) return
            saved = roundMoney(saved + c.saved)
            wasted = roundMoney(wasted + c.wasted)
            units += c.smokingUnits
            baseline = roundMoney(baseline + c.baselineSaved)
        }
        dayDocs.forEach { if (it.foldedIntoLifetime) add(it.aggregateCredit) }
        logs.forEach { add(it.aggregateCredit) }
        return LifetimeAggregates(saved = saved, wasted = wasted, smokingUnits = units, baselineSaved = baseline)
    }

    // ---- OPTION B — canonical day-level financial aggregator -----------------

    data class DailyFinancials(
        val date: String?,
        val counts: Map<String, Double>,
        val spent: Double,
        val saved: Double,
        val baselineSaved: Double,
        val smokingUnits: Double,
        val ambiguous: Boolean,
        val missingConfig: List<String>
    )

    /**
     * OPTION B — canonical per-date day-level financial aggregator (see
     * docs/financial-semantics.md §8). Combines ONE tracking date's consumption
     * (day document + its manual logs) and computes the day-level credit ONCE so
     * a daily target/baseline allowance is never credited per record. PREPARED —
     * not yet wired into the persisted write path.
     */
    fun calculateDailyFinancials(
        dayDoc: DayDocument?,
        logsForDate: List<LogEntry> = emptyList(),
        configs: List<TrackerConfig> = emptyList(),
        defaultUnitPrice: Double = 0.5
    ): DailyFinancials {
        val typeById = configs.associate { it.id to it.type }
        val counts = (dayDoc?.counts ?: emptyMap()).toMutableMap()
        val snapshots = (dayDoc?.trackerSnapshots ?: emptyMap()).toMutableMap()
        var ambiguous = false
        val missingConfig = linkedSetOf<String>()

        logsForDate.forEach { log ->
            if (dayDoc != null && isDayArchiveLog(log)) return@forEach
            log.counts.forEach { (id, v) ->
                counts[id] = max(0.0, (counts[id] ?: 0.0) + max(0.0, v))
            }
            log.counts.keys.forEach { id ->
                if ((log.counts[id] ?: 0.0) <= 0.0) return@forEach
                val derived = deriveSnapshotFromLog(log, id, typeById[id])
                if (derived == null) {
                    missingConfig.add(id)
                    return@forEach
                }
                val existing = snapshots[id]
                if (existing == null) {
                    snapshots[id] = derived
                    return@forEach
                }
                val sameTarget = existing.target == derived.target
                val samePrice = (existing.unitPrice ?: defaultUnitPrice) == (derived.unitPrice ?: defaultUnitPrice)
                if (!sameTarget || !samePrice) ambiguous = true
            }
        }

        val credit = computeDayCredit(counts, snapshots, defaultUnitPrice)
        return DailyFinancials(
            date = dayDoc?.date ?: logsForDate.firstOrNull()?.logDate,
            counts = counts,
            spent = credit.wasted,
            saved = credit.saved,
            baselineSaved = credit.baselineSaved,
            smokingUnits = credit.smokingUnits,
            ambiguous = ambiguous,
            missingConfig = missingConfig.toList()
        )
    }

    /** Reconstruct history config from a log stamp (never invents when incomplete). */
    private fun deriveSnapshotFromLog(log: LogEntry, trackerId: String, fallbackType: TrackerType?): TrackerSnapshot? {
        val count = log.counts[trackerId] ?: 0.0
        val c = log.aggregateCredit ?: return null
        if (count <= 0.0) return null
        val price = c.wasted / count
        if (!(price > 0.0)) return null
        val target = max(0, floor(count + c.saved / price + 0.5).toInt())
        val baseline = max(0, floor(count + c.baselineSaved / price + 0.5).toInt())
        return TrackerSnapshot(
            type = fallbackType ?: TrackerType.CIGARETTE,
            target = target,
            baseline = baseline,
            unitPrice = price,
            isFinanciallyTracked = true,
            isPrimaryTracked = true
        )
    }

    data class DayReconciliation(
        val date: String,
        val legacySaved: Double,
        val optionBSaved: Double,
        val deltaSaved: Double,
        val legacyBaselineSaved: Double,
        val optionBBaselineSaved: Double,
        val deltaBaselineSaved: Double,
        val ambiguous: Boolean,
        val missingConfig: List<String>,
        val category: String
    )

    /**
     * OPTION B — read-only dry-run reconciliation (never mutates). Categories:
     * D=already correct, A=difference (unambiguous), B=difference+ambiguous stamps,
     * C=non-reconstructible (missing stamp).
     */
    fun optionBDailyDryRun(
        dayDocs: List<DayDocument> = emptyList(),
        logs: List<LogEntry> = emptyList(),
        defaultUnitPrice: Double = 0.5
    ): List<DayReconciliation> {
        val logsByDate = logs.filter { it.logDate.isNotBlank() }.groupBy { it.logDate }
        val dates = (dayDocs.map { it.date } + logsByDate.keys)
            .filter { it.isNotBlank() }.distinct().sorted()
        return dates.map { date ->
            val dayDoc = dayDocs.firstOrNull { it.date == date }
            val dayLogs = logsByDate[date] ?: emptyList()
            val optionB = calculateDailyFinancials(dayDoc, dayLogs, emptyList(), defaultUnitPrice)
            val dayCredit = if (dayDoc?.foldedIntoLifetime == true) {
                dayDoc.aggregateCredit ?: LifetimeAggregates()
            } else {
                LifetimeAggregates()
            }
            var legacySaved = roundMoney(dayCredit.saved)
            var legacyBaseline = roundMoney(dayCredit.baselineSaved)
            dayLogs.forEach { l ->
                val c = l.aggregateCredit ?: LifetimeAggregates()
                legacySaved = roundMoney(legacySaved + c.saved)
                legacyBaseline = roundMoney(legacyBaseline + c.baselineSaved)
            }
            val deltaSaved = roundMoney(optionB.saved - legacySaved)
            val deltaBaseline = roundMoney(optionB.baselineSaved - legacyBaseline)
            val category = when {
                optionB.missingConfig.isNotEmpty() -> "C"
                kotlin.math.abs(deltaSaved) > 1e-9 || kotlin.math.abs(deltaBaseline) > 1e-9 ->
                    if (optionB.ambiguous) "B" else "A"
                else -> "D"
            }
            DayReconciliation(
                date = date,
                legacySaved = legacySaved,
                optionBSaved = optionB.saved,
                deltaSaved = deltaSaved,
                legacyBaselineSaved = legacyBaseline,
                optionBBaselineSaved = optionB.baselineSaved,
                deltaBaselineSaved = deltaBaseline,
                ambiguous = optionB.ambiguous,
                missingConfig = optionB.missingConfig,
                category = category
            )
        }
    }

    fun sumSmokingUnits(counts: Map<String, Double>, configs: List<TrackerConfig>): Double {
        val smokingIds = configs.filter { SMOKING_TYPES.contains(it.type) }.map { it.id }.toSet()
        if (smokingIds.isEmpty()) return 0.0
        return counts.entries.sumOf { (id, v) ->
            if (smokingIds.contains(id)) max(0.0, v) else 0.0
        }
    }

    /**
     * Lifetime `smokingUnits` after removing [debit] and adding [credit],
     * floored at 0 (web SmokingCalculator.nextLifetimeSmokingUnits).
     *
     * The one-shot back-fill counts logs against LIVE configs, while later
     * debits use the log's stamped credit. A log for a since-deleted smoking
     * tracker is therefore under-counted at back-fill and over-debited later;
     * without the floor the total goes negative and firestore.rules
     * (`smokingUnits >= 0`) rejects the whole delete/edit with permission-denied.
     */
    fun nextLifetimeSmokingUnits(current: Double, debit: Double, credit: Double): Double =
        max(0.0, current - debit + credit)

    fun sumSmokingUnitsFromLogs(logs: List<LogEntry>, configs: List<TrackerConfig>): Double {
        val logged = aggregateLoggedCounts(logs)
        return logged.values.sumOf { sumSmokingUnits(it, configs) }
    }

    fun calculateLifeLostMinutes(
        logs: List<LogEntry>,
        configs: List<TrackerConfig>,
        activeCounts: Map<String, Double>?,
        lifetimeSmokingUnits: Double? = null
    ): Int {
        val smokingIds = configs.filter { SMOKING_TYPES.contains(it.type) }.map { it.id }.toSet()

        // The archived smoking-unit total is an authoritative, config-independent
        // stamp (AUD-008): deleting/renaming/retyping a tracker must NOT erase
        // the historical health estimate. Only the legacy fallback (no stored
        // total) needs the live configs, so its empty-config bail-out is
        // confined to that branch.
        val totalCount = if (lifetimeSmokingUnits != null) {
            max(0.0, lifetimeSmokingUnits)
        } else {
            if (smokingIds.isEmpty()) return 0
            var fromLogs = 0.0
            val logged = aggregateLoggedCounts(logs)
            logged.values.forEach { dayCounts ->
                smokingIds.forEach { id ->
                    fromLogs += max(0.0, dayCounts[id] ?: 0.0)
                }
            }
            fromLogs
        }
        var withActive = totalCount
        activeCounts?.forEach { (id, valCount) ->
            if (smokingIds.contains(id)) {
                withActive += max(0.0, valCount)
            }
        }

        return (withActive * LIFE_MINUTES_PER_UNIT).toInt()
    }

    fun calculateRecoveryMinutes(
        logs: List<LogEntry>,
        configs: List<TrackerConfig>,
        activeCounts: Map<String, Double>?,
        trackingDay: String,
        dayDocs: List<DayDocument> = emptyList()
    ): Int {
        val smokingConfigs = configs.filter { SMOKING_TYPES.contains(it.type) }
        if (smokingConfigs.isEmpty()) return 0

        // DOM-01: project logged + dated day docs exactly like streak/chart.
        // Past days with stamps use that day's stamped targets; legacy days
        // without stamps keep the documented live-config fallback. Today stays
        // live (current smoking trackers vs the live session).
        val logged = aggregateLoggedCounts(logs).toMutableMap()
        dayDocs.forEach { day ->
            val counts = if (day.date == trackingDay && day.status != "closed" && !activeCounts.isNullOrEmpty()) activeCounts else day.counts
            logged[day.date] = mergeCounts(logged[day.date], counts)
        }
        if (dayDocs.none { it.date == trackingDay } && !activeCounts.isNullOrEmpty()) {
            logged[trackingDay] = mergeCounts(logged[trackingDay], activeCounts)
        }
        val snapshots = snapshotsByDate(dayDocs)
        var recovered = 0.0

        logged.forEach { (date, counts) ->
            if (date == trackingDay) return@forEach
            val daySnapshots = snapshots[date]
            if (!daySnapshots.isNullOrEmpty()) {
                daySnapshots.forEach { (id, snap) ->
                    if (!SMOKING_TYPES.contains(snap.type)) return@forEach
                    val count = max(0.0, counts[id] ?: 0.0)
                    val target = max(0, snap.target)
                    recovered += max(0.0, target.toDouble() - count) * LIFE_MINUTES_PER_UNIT
                }
            } else {
                smokingConfigs.forEach { c ->
                    val count = max(0.0, counts[c.id] ?: 0.0)
                    val limit = max(0, c.limit)
                    recovered += max(0.0, limit.toDouble() - count) * LIFE_MINUTES_PER_UNIT
                }
            }
        }

        smokingConfigs.forEach { c ->
            val count = max(0.0, (activeCounts ?: emptyMap())[c.id] ?: 0.0)
            val limit = max(0, c.limit)
            recovered += max(0.0, limit.toDouble() - count) * LIFE_MINUTES_PER_UNIT
        }

        return recovered.toInt()
    }

    /**
     * [dayDocs] (optional, default empty) is threaded through to
     * [calculateStreak]/[calculateTrackingStreak] for snapshot-aware
     * historical target checks (item 2). It does not affect any other
     * field's math, so omitting it reproduces the exact prior output.
     */
    fun getGlobalMetrics(
        logs: List<LogEntry>,
        configs: List<TrackerConfig>,
        activeCounts: Map<String, Double>,
        trackingDay: String,
        userPrice: Double = 0.5,
        lifetimeAggregates: LifetimeAggregates? = null,
        dayDocs: List<DayDocument> = emptyList()
    ): GlobalMetrics {
        val primaryConfigs = configs.filter { it.isPrimaryTracked }
        val sessionCounts = activeCounts
        val logged = aggregateLoggedCounts(logs)

        val primaryCount = primaryConfigs.sumOf { c -> max(0.0, sessionCounts[c.id] ?: 0.0) }
        val primaryLimit = primaryConfigs.sumOf { c -> max(0, c.limit) }

        val streak = try {
            calculateStreak(logs, configs, activeCounts, trackingDay, dayDocs)
        } catch (_: Exception) {
            0
        }
        val trackingStreak = try {
            calculateTrackingStreak(logs, activeCounts, trackingDay, dayDocs)
        } catch (_: Exception) {
            0
        }

        var savedLifetime = 0.0
        logged.values.forEach { dayCounts ->
            savedLifetime = roundMoney(savedLifetime + calculateFinancials(dayCounts, configs, userPrice).saved)
        }

        if (lifetimeAggregates != null) {
            savedLifetime = roundMoney(lifetimeAggregates.saved)
        }

        // Baseline-derived savings/reduction (item 3) — always from baseline
        // vs. actual, never target vs. actual. Lifetime prefers the
        // maintained rollup (folded in when a day closes); today's
        // still-open contribution is added live from current configs,
        // mirroring how spentToday/budgetLeftToday already layer session on
        // top of lifetime.
        val sessionBaseline = calculateBaselineSavings(sessionCounts, configs, userPrice)
        val folded = dayDocs.any { it.date == trackingDay && it.foldedIntoLifetime }
        val baselineSavedLifetime = roundMoney((lifetimeAggregates?.baselineSaved ?: 0.0) + if (folded) 0.0 else sessionBaseline.moneySaved)
        val hasAnyBaseline = sessionBaseline.hasBaseline || configs.any { it.baseline != null }

        val sessionFin = calculateFinancials(sessionCounts, configs, userPrice)
        val lifeLost = try {
            // Prefer transactional smokingUnits when aggregates are present (same pattern as saved).
            // When today's day-doc has already been folded into lifetimeAggregates,
            // today's units are part of the archived total, so the live overlay
            // must not be added again (AUD-001 family).
            val archivedUnits = if (lifetimeAggregates != null) lifetimeAggregates.smokingUnits else null
            calculateLifeLostMinutes(logs, configs, if (folded) emptyMap() else activeCounts, archivedUnits)
        } catch (_: Exception) {
            0
        }
        val recovered = try {
            calculateRecoveryMinutes(logs, configs, activeCounts, trackingDay, dayDocs)
        } catch (_: Exception) {
            0
        }

        val xp = calculateXP(logs, streak)
        val rank = getRank(xp)
        val goalStatus = getGoalStatus(sessionCounts, configs)

        return GlobalMetrics(
            count = primaryCount.toInt(),
            limit = primaryLimit,
            streak = streak,
            trackingStreak = trackingStreak,
            spentToday = sessionFin.wasted,
            budgetLeftToday = sessionFin.saved,
            saved = sessionFin.saved,
            savedLifetime = savedLifetime,
            hasBaseline = hasAnyBaseline,
            baselineSavedToday = sessionBaseline.moneySaved,
            baselineUnitsAvoidedToday = sessionBaseline.unitsAvoided,
            baselineSavedLifetime = baselineSavedLifetime,
            progress = if (primaryLimit > 0) primaryCount / primaryLimit else 0.0,
            lifeLost = lifeLost,
            recovered = recovered,
            goalStatus = goalStatus,
            hasOpenSession = hasOpenSession(activeCounts),
            xp = xp,
            rank = rank
        )
    }

    fun calculateXP(logs: List<LogEntry>, streak: Int): Int {
        val uniqueDays = logs.mapNotNull { it.logDate.takeIf { d -> d.isNotBlank() } }.toSet().size
        val totalDays = if (uniqueDays > 0) uniqueDays else logs.size
        return totalDays * 10 + streak * 15
    }

    fun getRank(xp: Int): String {
        return when {
            xp < 500 -> "Apprentice"
            xp < 5000 -> "Scout"
            xp < 10000 -> "Veteran"
            xp < 20000 -> "Master"
            else -> "Legend"
        }
    }

    data class GlobalMetrics(
        val count: Int,
        val limit: Int,
        /** Goal streak: consecutive days within target. See [trackingStreak] for the separate consistency-only measure (item 7). */
        val streak: Int,
        val trackingStreak: Int = 0,
        val spentToday: Double,
        val budgetLeftToday: Double,
        val saved: Double,
        val savedLifetime: Double,
        /** True if ANY tracker has a baseline set — gates whether reduction/savings claims should be shown at all (item 3). */
        val hasBaseline: Boolean = false,
        val baselineSavedToday: Double = 0.0,
        val baselineUnitsAvoidedToday: Double = 0.0,
        val baselineSavedLifetime: Double = 0.0,
        val progress: Double,
        val lifeLost: Int,
        val recovered: Int,
        /** Today's aggregate goal status (under/at/over), computed per-tracker via [getGoalStatus]. Null when no trackers participate. */
        val goalStatus: GoalStatus? = null,
        val hasOpenSession: Boolean = false,
        val xp: Int = 0,
        val rank: String = "Apprentice",
        /**
         * False when the account's authoritative OPTION B ledger is unavailable
         * (missing while source activity exists) or not yet loaded — the money
         * fields must be rendered as UNAVAILABLE, never as a legacy/fabricated
         * value. Verified zero and a real amount are both `true`.
         */
        val todayAvailable: Boolean = true,
        /** Component-level unresolved markers for today (null ⇒ fully known). */
        val todayUnresolved: UnresolvedComponents? = null
    )

    fun roundMoney(amount: Double): Double {
        if (!amount.isFinite() || amount == 0.0) return 0.0
        val sign = if (amount < 0.0) -1.0 else 1.0
        val absVal = abs(amount)
        val s = absVal.toString()
        val parts = s.split('e', 'E')
        val exp = if (parts.size > 1) (parts[1].toIntOrNull() ?: 0) + 2 else 2
        val shifted = (parts[0] + "e" + exp).toDoubleOrNull() ?: (absVal * 100.0)
        // Magnitude-scaled tolerance (web/functions parity): exact decimal
        // half-cent ties at realistic magnitudes sit one ulp below the tie in
        // shifted space; a fixed 1e-12 rounded them down. 2.220446049250313e-16
        // is IEEE-754 double epsilon (not exposed as a Kotlin stdlib constant).
        val eps = maxOf(1e-12, abs(shifted) * 2.220446049250313e-16 * 4.0)
        val rounded = floor(shifted + 0.5 + eps)
        if (rounded == 0.0) return 0.0
        val rParts = rounded.toLong().toString().split('e', 'E')
        val rExp = if (rParts.size > 1) (rParts[1].toIntOrNull() ?: 0) - 2 else -2
        val result = (rParts[0] + "e" + rExp).toDoubleOrNull() ?: (rounded / 100.0)
        val finalVal = sign * result
        return if (finalVal == -0.0) 0.0 else finalVal
    }

    fun formatCurrency(amount: Double): String {
        if (!amount.isFinite()) return "0,00 €"
        val sign = if (amount < 0.0) "-" else ""
        val absVal = abs(amount)
        val s = absVal.toString()
        val parts = s.split('e', 'E')
        val exp = if (parts.size > 1) (parts[1].toIntOrNull() ?: 0) + 2 else 2
        val shifted = (parts[0] + "e" + exp).toDoubleOrNull() ?: (absVal * 100.0)
        val eps = maxOf(1e-12, abs(shifted) * 2.220446049250313e-16 * 4.0)
        val cents = floor(shifted + 0.5 + eps).toLong()
        return "$sign${cents / 100},${(cents % 100).toString().padStart(2, '0')} €"
    }

    /**
     * Format a non-negative delta for UI display — integer values without a
     * trailing ".0", fractional values with minimal representation (1.0 -> "1",
     * 2.5 -> "2.5", 2.25 -> "2.25"). Cross-platform parity with the JS port
     * (both use the same trim-trailing-zero logic, never Math.round or toInt).
     */
    fun formatGoalDelta(value: Double): String {
        val v = max(0.0, value)
        val floorVal = floor(v)
        return if (v == floorVal) {
            floorVal.toLong().toString()
        } else {
            // Trim trailing zeros: 2.50 -> "2.5", 2.250 -> "2.25"
            var s = v.toString()
            if (s.contains('.')) {
                s = s.trimEnd('0').trimEnd('.')
            }
            s
        }
    }

    fun formatLifeMinutes(mins: Int): String {
        val n = max(0, mins)
        val h = n / 60
        val m = n % 60
        return if (h <= 0) "${m}m" else "${h}h ${m}m"
    }

    fun isValidDate(dateStr: String): Boolean {
        return try {
            LocalDate.parse(dateStr)
            true
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Backfill is for days that have happened. A future-dated log is not just
     * meaningless — it also silently revives a dead streak: [calculateStreak] bails
     * early only when the most recent logged date is older than yesterday, and a
     * date in the future is not, so an otherwise-inactive user reads as streak 1.
     *
     * Both arguments are YYYY-MM-DD, so the comparison is plain lexicographic
     * ordering. Kept here rather than in the form so the view model and both
     * clients apply the identical rule.
     */
    fun isBackfillDateAllowed(dateStr: String, trackingDay: String?): Boolean {
        if (!isValidDate(dateStr)) return false
        if (trackingDay.isNullOrBlank()) return true
        return dateStr <= trackingDay
    }

    fun formatDateDisplay(dateStr: String): String {
        return try {
            val date = LocalDate.parse(dateStr)
            val day = date.dayOfWeek.name.take(3)
            val month = date.month.name.take(3)
            "$day, $month ${date.day}".uppercase()
        } catch (_: Exception) {
            "ERR_DATE"
        }
    }

    fun normalizeAccentColor(hex: String): String {
        val h = hex.trim().uppercase()
        return if (h == "#FFFFFF" || h == "#FFF") "#E4E4E7" else hex
    }

    /**
     * Domain-layer count normalizer — the SAME contract as the web
     * `normalizeCounts` and `InputSanitizer.counts`: keep only what
     * firestore.rules can store (`^[A-Za-z0-9_-]{1,64}$` keys, finite whole
     * numbers in [0, 10000], at most 50 entries).
     *
     * This used to clamp negatives to 0 and pass everything else through, so a
     * NaN / infinity / fractional / 10001 value survived and the resulting
     * write was denied by the rules with an opaque permission error. Nothing
     * legitimate is lost by filtering — counts are integer taps.
     */
    fun normalizeCounts(counts: Map<String, Double>): Map<String, Double> {
        val keyPattern = Regex("^[A-Za-z0-9_-]{1,64}$")
        return counts.entries
            .asSequence()
            .filter { (key, value) ->
                keyPattern.matches(key) && value.isFinite() && value in 0.0..10_000.0 && value % 1.0 == 0.0
            }
            .take(50)
            .associate { it.toPair() }
    }

    /**
     * Format a YYYY-MM string like "2026-09" into "September 2026".
     */
    fun formatMonthLabel(monthKey: String): String {
        if (monthKey.length < 7) return monthKey
        val parts = monthKey.split("-")
        if (parts.size < 2) return monthKey
        val y = parts[0].toIntOrNull() ?: return monthKey
        val m = parts[1].toIntOrNull() ?: return monthKey
        return try {
            val date = LocalDate(y, m, 1)
            "${date.month.name.lowercase().replaceFirstChar { it.uppercase() }} $y"
        } catch (_: Exception) {
            monthKey
        }
    }

    data class MonthSummary(
        val month: String, // YYYY-MM
        val label: String, // "September 2026"
        val units: Int,
        val trackedDays: Int,
        val avgUnitsPerTrackedDay: Double,
        val spent: Double,
        val saved: Double,
        val baselineSaved: Double,
        val hasBaseline: Boolean,
        val isCurrentMonth: Boolean,
        val isComplete: Boolean,
        val unknownEconomics: Boolean = false
    )

    data class TrendResult(
        val current: Double,
        val previous: Double,
        val delta: Double,
        val percentChange: Double?,
        val direction: String, // "down" | "up" | "unchanged" | "from_zero" | "to_zero"
        val text: String // "12% fewer units", "unchanged", etc.
    )

    /**
     * Compare two period averages. Safe zero-denominator handling — no "∞%" display.
     * - previous > 0 && current > 0 → normal percentage change
     * - previous == 0 && current == 0 → unchanged
     * - previous == 0 && current > 0 → "increased from zero" (no percentage)
     * - previous > 0 && current == 0 → "100% fewer units"
     */
    fun calculateTrend(currentAvg: Double, previousAvg: Double): TrendResult {
        val current = max(0.0, currentAvg)
        val previous = max(0.0, previousAvg)

        if (previous > 0 && current > 0) {
            val pct = ((current - previous) / previous) * 100
            val direction = if (pct < 0) "down" else if (pct > 0) "up" else "unchanged"
            val absPct = kotlin.math.abs(pct)
            // Half-up rounding (floor(x + 0.5)), NOT toInt() truncation —
            // matches the web's absPct.toFixed(0) exactly. Truncation made the
            // two clients print "67% fewer units" vs "66% fewer units" for the
            // same stored data (e.g. calculateTrend(1.0, 3.0)); the repo's
            // formatCurrency comment documents half-up as the parity convention.
            val roundedPct = kotlin.math.floor(absPct + 0.5).toInt()
            val text = if (pct < 0) {
                "${roundedPct}% fewer units"
            } else if (pct > 0) {
                "${roundedPct}% more units"
            } else {
                "unchanged"
            }
            return TrendResult(current, previous, current - previous, pct, direction, text)
        }

        if (previous == 0.0 && current == 0.0) {
            return TrendResult(current, previous, 0.0, 0.0, "unchanged", "unchanged")
        }

        if (previous == 0.0 && current > 0) {
            return TrendResult(current, previous, current, null, "from_zero", "increased from zero")
        }

        // previous > 0, current == 0
        return TrendResult(current, previous, -previous, -100.0, "to_zero", "100% fewer units")
    }

    /**
     * Month-over-month trend for Insights, from the two most recent COMPLETE
     * months. The current month-to-date is never compared: a partial month is
     * not comparable to a full one. With fewer than two complete months there
     * is nothing to compare, so this returns null and callers show "more data
     * needed" instead of a misleading "increased from zero".
     */
    fun monthlyTrend(months: List<MonthSummary>): TrendResult? {
        val complete = months.filter { !it.isCurrentMonth }.sortedByDescending { it.month }
        if (complete.size < 2) return null
        return calculateTrend(complete[0].avgUnitsPerTrackedDay, complete[1].avgUnitsPerTrackedDay)
    }

    /** Units per day with one decimal, rounded half-up (the web shows `toFixed(1)`). */
    fun formatUnitsPerDay(value: Double): String {
        val tenths = kotlin.math.floor(max(0.0, value) * 10 + 0.5).toLong()
        return "${tenths / 10}.${tenths % 10}"
    }

    /**
     * Aggregate daily tracking data into monthly summaries for historical insights.
     *
     * Manual and legacy records remain additive. For the open current day, active
     * counts replace its persisted projection; closed dated days remain authoritative.
     * Economics use stamped credits or reliable frozen snapshots. Missing economics
     * are flagged as unknown rather than reconstructed from current prices.
     *
     * Missing-day semantics: only dates present in the merged set count as "tracked
     * days." Untracked calendar days are excluded from the denominator (tracked-day
     * average), not treated as zero.
     *
     * @param logs legacy LogEntry list (archives, manual entries)
     * @param dayDocs List<DayDocument> with date, counts, trackerSnapshots, aggregateCredit
     * @param trackingDay today's YYYY-MM-DD
     * @param activeCounts { [trackerId]: count } for the still-open session
     * @param defaultUnitPrice retained for API compatibility; historical prices are never inferred
     * @param monthsToInclude how many complete recent months + current MTD to include
     * @returns Pair(months list, currentMonthMtd)
     */
    fun aggregateMonthlyData(
        logs: List<LogEntry>,
        dayDocs: List<DayDocument> = emptyList(),
        trackingDay: String,
        activeCounts: Map<String, Double> = emptyMap(),
        defaultUnitPrice: Double = 0.5,
        monthsToInclude: Int = 6,
        ledgers: List<DailyFinancialRecord> = emptyList()
    ): Pair<List<MonthSummary>, MonthSummary?> {
        val merged = aggregateLoggedCounts(logs).toMutableMap()
        dayDocs.forEach { day ->
            val counts = if (day.date == trackingDay && day.status != "closed" && activeCounts.isNotEmpty()) activeCounts else day.counts
            merged[day.date] = mergeCounts(merged[day.date] ?: emptyMap(), counts)
        }
        if (activeCounts.isNotEmpty() && dayDocs.none { it.date == trackingDay }) {
            merged[trackingDay] = mergeCounts(merged[trackingDay] ?: emptyMap(), activeCounts)
        }
        val snapshotsByDate = dayDocs.associate { it.date to it.trackerSnapshots }
        val dayCreditByDate = dayDocs.mapNotNull { day -> day.aggregateCredit?.let { day.date to it } }.toMap()
        val ledgersByDate = ledgers.associateBy { it.date }
        val credits = mutableMapOf<String, LifetimeAggregates>()
        val unknown = mutableSetOf<String>()
        val baselineDates = mutableSetOf<String>()
        fun add(date: String, credit: LifetimeAggregates?, isUnknown: Boolean, hasBaseline: Boolean) {
            if (isUnknown) unknown.add(date)
            if (hasBaseline || (credit?.baselineSaved ?: 0.0) != 0.0) baselineDates.add(date)
            if (credit != null) credits[date] = RegistryMutations.applyCredit(credits[date] ?: LifetimeAggregates(), credit)
        }
        logs.forEach { log ->
            if (log.logDate !in ledgersByDate) {
                add(log.logDate, log.aggregateCredit,
                    log.aggregateCredit == null || log.economicStatus == "UNKNOWN", log.trackerSnapshots.values.any { it.baseline != null })
            }
        }
        dayDocs.forEach { day ->
            if (day.date !in ledgersByDate) {
                val snapshots = day.trackerSnapshots
                val known = snapshots.isNotEmpty() && snapshots.values.all { !it.isFinanciallyTracked || it.unitPrice != null }
                val counts = if (day.date == trackingDay && day.status != "closed" && activeCounts.isNotEmpty()) activeCounts else day.counts
                val credit = if (known && day.status != "closed") computeDayCredit(counts, snapshots, defaultUnitPrice)
                    else day.aggregateCredit ?: if (known) computeDayCredit(counts, snapshots, defaultUnitPrice) else null
                add(day.date, credit, credit == null, snapshots.values.any { it.baseline != null })
            }
        }
        ledgersByDate.forEach { (date, l) ->
            val unres = l.unresolvedComponents
            val isUnres = l.ambiguous || unres.spent || unres.saved || unres.baselineSaved || unres.smokingUnits
            add(date, l.canonicalCredit, isUnres, l.canonicalCredit.baselineSaved != 0.0)
        }
        if (ledgers.isNotEmpty()) {
            merged.keys.forEach { date ->
                if (date !in ledgersByDate) {
                    unknown.add(date)
                }
            }
        }
        val dayRecords = mutableMapOf<String, DayRecord>()
        merged.forEach { (date, counts) ->
            val credit = credits[date] ?: LifetimeAggregates()
            dayRecords[date] = DayRecord(counts.values.sumOf { max(0.0, it) }.toInt(), credit.wasted,
                credit.saved, credit.baselineSaved, date in baselineDates, date in unknown || date !in credits)
        }
        // Group by calendar month (YYYY-MM)
        val monthsMap = mutableMapOf<String, MutableList<Pair<String, DayRecord>>>()
        dayRecords.forEach { (date, record) ->
            val monthKey = date.substring(0, 7)
            monthsMap.getOrPut(monthKey) { mutableListOf() }.add(date to record)
        }

        val todayMonthKey = trackingDay.substring(0, 7)

        // Sort months descending (newest first)
        val sortedMonths = monthsMap.keys.sortedDescending()

        val currentMonthMtd = monthsMap[todayMonthKey]?.let { days ->
            buildMonthSummary(todayMonthKey, days, true, monthsMap, snapshotsByDate, dayCreditByDate, trackingDay, activeCounts, defaultUnitPrice)
        }

        val completedMonths = sortedMonths
            .filter { it != todayMonthKey }
            .take(monthsToInclude)
            .mapNotNull { monthKey ->
                val days = monthsMap[monthKey] ?: return@mapNotNull null
                buildMonthSummary(monthKey, days, false, monthsMap, snapshotsByDate, dayCreditByDate, trackingDay, activeCounts, defaultUnitPrice)
            }

        val months = if (currentMonthMtd != null) {
            listOf(currentMonthMtd!!) + completedMonths
        } else {
            completedMonths
        }

        return Pair(months, currentMonthMtd)
    }

    private data class DayRecord(
        val units: Int,
        val spent: Double,
        val saved: Double,
        val baselineSaved: Double,
        val hasBaseline: Boolean,
        val unknownEconomics: Boolean = false
    )

    private fun buildMonthSummary(
        monthKey: String,
        days: List<Pair<String, DayRecord>>,
        isCurrentMonth: Boolean,
        monthsMap: Map<String, List<Pair<String, DayRecord>>>,
        snapshotsByDate: Map<String, Map<String, TrackerSnapshot>>,
        dayCreditByDate: Map<String, LifetimeAggregates>,
        trackingDay: String,
        activeCounts: Map<String, Double>,
        defaultUnitPrice: Double
    ): MonthSummary {
        val trackedDays = days.size
        val totalUnits = days.sumOf { it.second.units }
        val totalSpent = days.fold(0.0) { acc, d -> roundMoney(acc + d.second.spent) }
        val totalSaved = days.fold(0.0) { acc, d -> roundMoney(acc + d.second.saved) }
        val totalBaselineSaved = days.fold(0.0) { acc, d -> roundMoney(acc + d.second.baselineSaved) }
        val hasBaseline = days.any { it.second.hasBaseline }

        return MonthSummary(
            month = monthKey,
            label = formatMonthLabel(monthKey),
            units = totalUnits,
            trackedDays = trackedDays,
            avgUnitsPerTrackedDay = if (trackedDays > 0) totalUnits.toDouble() / trackedDays else 0.0,
            spent = totalSpent,
            saved = totalSaved,
            baselineSaved = totalBaselineSaved,
            hasBaseline = hasBaseline,
            isCurrentMonth = isCurrentMonth,
            unknownEconomics = days.any { it.second.unknownEconomics },
            isComplete = !isCurrentMonth
        )
    }

    /**
     * Derives onboarding state from real product state (item 10).
     * No Firestore schema changes — this is a pure read over configs, logs,
     * dayDocs, and activeCounts. Kotlin + JS parity.
     *
     * OnboardingState has two fields:
     * - hasTracker: whether at least one tracker is configured (stage 0 is
     *   handled by the existing empty dashboard, not the Getting Started card)
     * - hasTrackingEvidence: whether real tracking data exists
     *
     * The card auto-hides when hasTrackingEvidence is true.
     *
     * "Tracking evidence" = any persisted tracking record:
     * - activeCounts is non-empty (live current-day counts, including zero —
     *   PR #45: a zero-valued count is explicit tracking, not a default)
     * - any day document exists (current or historical, even if counts are
     *   empty after tracker deletion — the doc itself is evidence)
     * - any log entry exists
     *
     * @param configs all tracker configs
     * @param logs historical log entries (day-close records, manual entries)
     * @param dayDocs day documents (includes current-day open doc)
     * @param activeCounts live current-day counts by tracker id
     * @param trackingDay the current tracking date string (YYYY-MM-DD)
     */
    data class OnboardingState(
        val hasTracker: Boolean,
        val hasTrackingEvidence: Boolean
    ) {
        /** True when the Getting Started card should be visible. */
        val showGettingStarted: Boolean
            get() = hasTracker && !hasTrackingEvidence
    }

    fun getFirstWeekGuidance(
        configs: List<TrackerConfig>,
        logs: List<LogEntry>,
        dayDocs: List<DayDocument>,
        activeCounts: Map<String, Double>,
        trackingDay: String
    ): OnboardingState {
        val hasTracker = configs.isNotEmpty()

        // Presence semantics: a non-empty map IS tracking evidence (PR #45).
        // Explicit zero consumption is real tracking state, not a default.
        // Any persisted day document — even with empty counts after tracker
        // deletion — proves the user already tracked that day.
        val hasActiveEvidence = activeCounts.isNotEmpty()
        val hasDayDocEvidence = dayDocs.isNotEmpty()
        val hasLogEvidence = logs.isNotEmpty()
        val hasTrackingEvidence = hasActiveEvidence || hasDayDocEvidence || hasLogEvidence

        return OnboardingState(
            hasTracker = hasTracker,
            hasTrackingEvidence = hasTrackingEvidence
        )
    }
}
