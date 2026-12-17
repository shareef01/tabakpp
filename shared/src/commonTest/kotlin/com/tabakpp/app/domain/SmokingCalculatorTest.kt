package com.tabakpp.app.domain

import com.tabakpp.app.data.*
import kotlin.time.Instant
import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SmokingCalculatorTest {

    @Test
    fun testGetTrackingDate_RolloverBoundaries() {
        val hour = 6
        
        // 05:59:59 -> Previous Day
        val before = Instant.parse("2024-05-20T05:59:59Z")
        assertEquals("2024-05-19", SmokingCalculator.getTrackingDate(before, hour, TimeZone.UTC))
        
        // 06:00:00 -> Same Day
        val at = Instant.parse("2024-05-20T06:00:00Z")
        assertEquals("2024-05-20", SmokingCalculator.getTrackingDate(at, hour, TimeZone.UTC))
        
        // 23:59:59 -> Same Day
        val end = Instant.parse("2024-05-20T23:59:59Z")
        assertEquals("2024-05-20", SmokingCalculator.getTrackingDate(end, hour, TimeZone.UTC))
        
        // 00:00:00 next calendar day -> Previous Day (belongs to night-owl session)
        val midnight = Instant.parse("2024-05-21T00:00:00Z")
        assertEquals("2024-05-20", SmokingCalculator.getTrackingDate(midnight, hour, TimeZone.UTC))

        // Europe/Berlin at 2026-10-15T05:30:00Z (07:30 local CEST) -> 2026-10-15
        val berlinNow = Instant.parse("2026-10-15T05:30:00Z")
        assertEquals("2026-10-15", SmokingCalculator.getTrackingDate(berlinNow, hour, TimeZone.of("Europe/Berlin")))

        // Europe/Berlin at 2026-10-15T03:30:00Z (05:30 local CEST, < 06:00) -> 2026-10-14
        val berlinEarly = Instant.parse("2026-10-15T03:30:00Z")
        assertEquals("2026-10-14", SmokingCalculator.getTrackingDate(berlinEarly, hour, TimeZone.of("Europe/Berlin")))
    }

    @Test
    fun testCalculateFinancials_EdgeCases() {
        val configs = listOf(
            TrackerConfig("c1", "Cigarette", 10, 1, TrackerType.CIGARETTE, pricePerUnit = 1.0),
            TrackerConfig("c2", "RYO", 5, 2, TrackerType.RYO_ROLL, pricePerUnit = 0.5, isFinanciallyTracked = false)
        )
        
        // Over limit
        val over = SmokingCalculator.calculateFinancials(mapOf("c1" to 15.0), configs)
        assertEquals(15.0, over.wasted)
        assertEquals(0.0, over.saved)
        
        // Under limit
        val under = SmokingCalculator.calculateFinancials(mapOf("c1" to 8.0), configs)
        assertEquals(8.0, under.wasted)
        assertEquals(2.0, under.saved) // limit 10 - 8 = 2 * 1.0
        
        // Non-financial should be ignored
        val nonFin = SmokingCalculator.calculateFinancials(mapOf("c1" to 0.0, "c2" to 10.0), configs)
        assertEquals(0.0, nonFin.wasted)
        assertEquals(10.0, nonFin.saved) // limit 10 - 0
    }

    @Test
    fun testCalculateStreak_GapsAndFailures() {
        val configs = listOf(TrackerConfig("c1", "Cigarette", 10, 1, TrackerType.CIGARETTE))
        val today = "2024-05-20"
        
        // 1. Perfect streak (3 days)
        val logs1 = listOf(
            LogEntry("d1", "2024-05-19", mapOf("c1" to 5.0), origin = "DAY_RESET"),
            LogEntry("d2", "2024-05-18", mapOf("c1" to 5.0), origin = "DAY_RESET")
        )
        assertEquals(3, SmokingCalculator.calculateStreak(logs1, configs, mapOf("c1" to 5.0), today))
        
        // 2. Broken yesterday
        val logs2 = listOf(
            LogEntry("d1", "2024-05-19", mapOf("c1" to 15.0), origin = "DAY_RESET")
        )
        assertEquals(1, SmokingCalculator.calculateStreak(logs2, configs, mapOf("c1" to 5.0), today))
        
        // 3. Gap (Missing yesterday)
        val logs3 = listOf(
            LogEntry("d1", "2024-05-18", mapOf("c1" to 5.0), origin = "DAY_RESET")
        )
        assertEquals(1, SmokingCalculator.calculateStreak(logs3, configs, mapOf("c1" to 5.0), today))
        
        // 4. No session today, but yesterday was good -> Streak includes today (0 count)
        assertEquals(2, SmokingCalculator.calculateStreak(
            listOf(LogEntry("d1", "2024-05-19", mapOf("c1" to 5.0), origin = "DAY_RESET")),
            configs, emptyMap(), today
        ))
    }

    @Test
    fun testNormalizeCounts() {
        // Parity contract with the web `normalizeCounts` / InputSanitizer.counts:
        // keep only values firestore.rules can store, DROP the rest.
        // (Before AUDIT-2026-10 this clamped -10 to 0 and passed NaN,
        // Infinity, 2.5 and 10_001 straight through to a denied write.)
        val input = mapOf(
            "a" to 5.0,
            "b" to -10.0,
            "c" to 0.0,
            "fractional" to 2.5,
            "nan" to Double.NaN,
            "infinite" to Double.POSITIVE_INFINITY,
            "excessive" to 10_001.0,
            "bad key!" to 1.0,
        )
        val expected = mapOf("a" to 5.0, "c" to 0.0)
        assertEquals(expected, SmokingCalculator.normalizeCounts(input))
    }

    @Test
    fun testAggregateDailyChartTotals() {
        val logs = listOf(
            LogEntry("m1", "2024-05-19", mapOf("c1" to 2.0), origin = "MANUAL_ENTRY"),
            LogEntry("m2", "2024-05-19", mapOf("c1" to 3.0), origin = "MANUAL_ENTRY"),
            LogEntry("a1", "2024-05-18", mapOf("c1" to 10.0), origin = "DAY_RESET")
        )
        val result = SmokingCalculator.aggregateDailyChartTotals(logs)
        
        assertEquals(2, result.size)
        assertEquals(10, result.find { it.date == "2024-05-18" }?.total)
        assertEquals(5, result.find { it.date == "2024-05-19" }?.total)
    }

    @Test
    fun testFormatCurrency_RoundingAndNegatives() {
        assertEquals("8,03 €", SmokingCalculator.formatCurrency(8.03))
        assertEquals("1,50 €", SmokingCalculator.formatCurrency(1.5))
        assertEquals("0,00 €", SmokingCalculator.formatCurrency(0.0))
        assertEquals("10,00 €", SmokingCalculator.formatCurrency(9.999))
        assertEquals("-1,50 €", SmokingCalculator.formatCurrency(-1.5))
        assertEquals("-0,25 €", SmokingCalculator.formatCurrency(-0.25))

        // Shared half-cent vectors, mirrored in smokingCalculator.test.js.
        // kotlin.math.round is Math.rint (ties-to-even) where JS Math.round ties
        // upward, so 0.125 printed "0,12 €" here and "0,13 €" on the web for the
        // same stored data. formatCurrency now uses floor(x + 0.5).
        assertEquals("0,13 €", SmokingCalculator.formatCurrency(0.125))
        assertEquals("0,14 €", SmokingCalculator.formatCurrency(0.135))
        assertEquals("2,51 €", SmokingCalculator.formatCurrency(2.505))
    }

    @Test
    fun testRoundMoney_RealisticMagnitudeHalfCentTies() {
        // QA-03: fixed 1e-12 tolerance was below one ulp of the shifted value
        // at these magnitudes; exact decimal ties rounded down. Mirrors
        // smokingCalculator.test.js and functions/financial.test.js.
        assertEquals(148.72, SmokingCalculator.roundMoney(4.249 * 35), 1e-9)
        assertEquals(164.18, SmokingCalculator.roundMoney(4.975 * 33), 1e-9)
        assertEquals(131.66, SmokingCalculator.roundMoney(1.005 * 131), 1e-9)
        assertEquals(137.94, SmokingCalculator.roundMoney(0.563 * 245), 1e-9)
        assertEquals(-148.72, SmokingCalculator.roundMoney(-4.249 * 35), 1e-9)
        assertEquals(144.47, SmokingCalculator.roundMoney(4.249 * 34), 1e-9)
        assertEquals("148,72 €", SmokingCalculator.formatCurrency(4.249 * 35))
        assertEquals("-148,72 €", SmokingCalculator.formatCurrency(-4.249 * 35))
    }

    @Test
    fun testFormatLifeMinutes() {
        assertEquals("55m", SmokingCalculator.formatLifeMinutes(55))
        assertEquals("1h 5m", SmokingCalculator.formatLifeMinutes(65))
        assertEquals("0m", SmokingCalculator.formatLifeMinutes(0))
        assertEquals("0m", SmokingCalculator.formatLifeMinutes(-10))
    }

    @Test
    fun testAggregateMergesArchiveWithManualEntries() {
        // A manual entry added after the day was archived must still count
        val logs = listOf(
            LogEntry("2024-05-19_DAY", "2024-05-19", mapOf("c1" to 4.0), isArchive = true, origin = "DAY_RESET"),
            LogEntry("m1", "2024-05-19", mapOf("c1" to 2.0), origin = "MANUAL_ENTRY")
        )
        val result = SmokingCalculator.aggregateDailyChartTotals(logs)
        assertEquals(1, result.size)
        assertEquals(6, result[0].total)
    }

    @Test
    fun testIsValidDate() {
        assertEquals(true, SmokingCalculator.isValidDate("2024-05-20"))
        assertEquals(false, SmokingCalculator.isValidDate("2024-13-01"))
        assertEquals(false, SmokingCalculator.isValidDate("abc"))
        assertEquals(false, SmokingCalculator.isValidDate(""))
    }

    @Test
    fun testMergeCounts() {
        assertEquals(
            mapOf("a" to 5.0, "b" to 3.0),
            SmokingCalculator.mergeCounts(mapOf("a" to 2.0), mapOf("a" to 3.0, "b" to 3.0))
        )
        assertEquals(
            mapOf("a" to 3.0),
            SmokingCalculator.mergeCounts(null, mapOf("a" to 3.0))
        )
    }

    @Test
    fun testCalculateLifeMinutes() {
        val configs = listOf(TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE))
        val logs = listOf(LogEntry("l1", "2024-05-19", mapOf("c1" to 10.0)))
        val active = mapOf("c1" to 5.0)
        
        // Total units = 10 + 5 = 15. Minutes = 15 * 11 = 165
        assertEquals(165, SmokingCalculator.calculateLifeLostMinutes(logs, configs, active))
        
        // Recovery: 
        // Log day (limit 10 - count 10) = 0
        // Active day (limit 10 - count 5) = 5. Recovery = 5 * 11 = 55
        assertEquals(55, SmokingCalculator.calculateRecoveryMinutes(logs, configs, active, "2024-05-20"))
    }

    @Test
    fun testCalculateRecoveryMinutes_usesDayDocsAndStampedTargets() {
        // DOM-01: mirrors smokingCalculator.test.js + the recoveryMinutes fixtures.
        val snap = mapOf("c1" to TrackerSnapshot(type = TrackerType.CIGARETTE, target = 10, unitPrice = 1.0, isFinanciallyTracked = true))
        val dayDocs = listOf(
            DayDocument(date = "2024-05-18", counts = mapOf("c1" to 3.0), trackerSnapshots = snap, status = "closed"),
            DayDocument(date = "2024-05-19", counts = mapOf("c1" to 4.0), trackerSnapshots = snap, status = "closed"),
        )
        val configs = listOf(TrackerConfig("c1", "Cig", 10, 0, type = TrackerType.CIGARETTE, pricePerUnit = 1.0))
        val active = mapOf("c1" to 2.0)

        // (10-3 + 10-4 + 10-2) * 11 = 231 — day-doc history was previously ignored.
        assertEquals(231, SmokingCalculator.calculateRecoveryMinutes(emptyList(), configs, active, "2024-05-20", dayDocs))
        // Raising the live target revalues TODAY only; stamped past days keep target 10.
        val raised = listOf(configs[0].copy(limit = 20))
        assertEquals((7 + 6 + 18) * 11, SmokingCalculator.calculateRecoveryMinutes(emptyList(), raised, active, "2024-05-20", dayDocs))
        // A tracker added later contributes to today only.
        val added = configs + TrackerConfig("c2", "Roll", 5, 1, type = TrackerType.CIGARETTE, pricePerUnit = 1.0)
        assertEquals((7 + 6 + 8 + 5) * 11, SmokingCalculator.calculateRecoveryMinutes(emptyList(), added, active, "2024-05-20", dayDocs))
        // Legacy log day with no stamps keeps the documented live-target fallback.
        val legacyLogs = listOf(LogEntry("l1", "2024-05-19", mapOf("c1" to 4.0)))
        assertEquals((6 + 8) * 11, SmokingCalculator.calculateRecoveryMinutes(legacyLogs, configs, active, "2024-05-20"))
    }

    @Test
    fun testCalculateLifeLostMinutes_survivesTrackerDeletion() {
        // AUD-008: the archived smoking-unit total is a stored stamp — deleting
        // the smoking tracker must not erase the historical health estimate.
        val noSmoking = listOf(TrackerConfig("simple", "Other", 5, 1, TrackerType.SIMPLE))
        assertEquals(
            1100,
            SmokingCalculator.calculateLifeLostMinutes(emptyList(), noSmoking, emptyMap(), 100.0)
        )
        // A still-resolvable tracker adds today's live overlay on top of the stamp.
        val cig = listOf(TrackerConfig("cig", "Cig", 10, 1, TrackerType.CIGARETTE))
        assertEquals(
            (100 + 2) * 11,
            SmokingCalculator.calculateLifeLostMinutes(emptyList(), cig, mapOf("cig" to 2.0), 100.0)
        )
        // Legacy fallback (no stored total) still needs a smoking tracker.
        assertEquals(
            0,
            SmokingCalculator.calculateLifeLostMinutes(emptyList(), noSmoking, emptyMap(), null)
        )
    }

    @Test
    fun auditFixtureA_quota20_count5_unit50c() {
        val configs = listOf(TrackerConfig("c1", "Cig", 20, 1, TrackerType.CIGARETTE, pricePerUnit = 0.5))
        val fin = SmokingCalculator.calculateFinancials(mapOf("c1" to 5.0), configs)
        assertEquals(2.5, fin.wasted, 1e-9)
        assertEquals(7.5, fin.saved, 1e-9)
        val m = SmokingCalculator.getGlobalMetrics(emptyList(), configs, mapOf("c1" to 5.0), "2026-01-01", 0.5)
        assertEquals(5, m.count)
        assertEquals(20, m.limit)
        assertEquals(0.25, m.progress, 1e-9)
    }

    @Test
    fun auditFixtureD_zeroQuotaStaysZero() {
        val configs = listOf(TrackerConfig("c1", "Cig", 0, 1, TrackerType.CIGARETTE, pricePerUnit = 0.5))
        val fin = SmokingCalculator.calculateFinancials(mapOf("c1" to 0.0), configs)
        assertEquals(0.0, fin.wasted, 1e-9)
        assertEquals(0.0, fin.saved, 1e-9)
        val m = SmokingCalculator.getGlobalMetrics(emptyList(), configs, mapOf("c1" to 0.0), "2026-01-01", 0.5)
        assertEquals(0, m.limit)
        assertEquals(0.0, m.progress, 1e-9)
    }

    @Test
    fun auditFixtureE_packUnitPrice() {
        val unit = 8.0 / 20.0
        assertEquals(0.4, unit, 1e-9)
        val configs = listOf(TrackerConfig("c1", "Cig", 20, 1, TrackerType.CIGARETTE, pricePerUnit = unit))
        val fin = SmokingCalculator.calculateFinancials(mapOf("c1" to 5.0), configs)
        assertEquals(2.0, fin.wasted, 1e-9)
    }

    @Test
    fun testXPAndRankTiers() {
        assertEquals("Apprentice", SmokingCalculator.getRank(0))
        assertEquals("Apprentice", SmokingCalculator.getRank(100))
        assertEquals("Apprentice", SmokingCalculator.getRank(499))
        assertEquals("Scout", SmokingCalculator.getRank(500))
        assertEquals("Scout", SmokingCalculator.getRank(3000))
        assertEquals("Veteran", SmokingCalculator.getRank(5000))
        assertEquals("Veteran", SmokingCalculator.getRank(8000))
        assertEquals("Master", SmokingCalculator.getRank(10000))
        assertEquals("Master", SmokingCalculator.getRank(19999))
        assertEquals("Legend", SmokingCalculator.getRank(20000))
        assertEquals("Legend", SmokingCalculator.getRank(50000))

        val logs = listOf(
            LogEntry("l1", "2026-01-01", mapOf("c1" to 5.0)),
            LogEntry("l2", "2026-01-01", mapOf("c1" to 2.0)), // same date -> 1 unique day
            LogEntry("l3", "2026-01-02", mapOf("c1" to 4.0))  // 2nd unique day
        )
        // 2 unique days * 10 + 3 streak * 15 = 20 + 45 = 65 XP
        assertEquals(65, SmokingCalculator.calculateXP(logs, 3))
    }

    @Test
    fun backfillDateBoundMatchesWebClient() {
        // Mirrored in smokingCalculator.test.js — both clients must agree on
        // which dates a manual entry may target.
        assertEquals(true, SmokingCalculator.isBackfillDateAllowed("2024-05-20", "2024-05-20"))
        assertEquals(true, SmokingCalculator.isBackfillDateAllowed("2024-05-19", "2024-05-20"))
        assertEquals(true, SmokingCalculator.isBackfillDateAllowed("2023-12-31", "2024-05-20"))

        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("2024-05-21", "2024-05-20"))
        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("2024-06-01", "2024-05-31"))
        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("2025-01-01", "2024-12-31"))

        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("2026-02-31", "2026-12-31"))
        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("abc", "2024-05-20"))

        assertEquals(true, SmokingCalculator.isBackfillDateAllowed("2099-01-01", null))
        assertEquals(true, SmokingCalculator.isBackfillDateAllowed("2099-01-01", ""))
    }

    @Test
    fun testGetLimitStatus_zeroTargetSemantics() {
        // target=0, actual=0 -> on target ("at"), not a meaningless 0%.
        assertEquals(SmokingCalculator.LimitStatus("at", 0.0, 0.0), SmokingCalculator.getLimitStatus(0.0, 0.0))
        // target=0, actual=1 -> 1 above target.
        assertEquals(SmokingCalculator.LimitStatus("over", 1.0, 0.0), SmokingCalculator.getLimitStatus(1.0, 0.0))
        // target=0, actual=5 -> 5 above target.
        assertEquals(SmokingCalculator.LimitStatus("over", 5.0, 0.0), SmokingCalculator.getLimitStatus(5.0, 0.0))
        // Three-state visual semantics (item 5): under / at / over are distinct.
        assertEquals(SmokingCalculator.LimitStatus("under", 0.0, 7.0), SmokingCalculator.getLimitStatus(3.0, 10.0))
        assertEquals(SmokingCalculator.LimitStatus("at", 0.0, 0.0), SmokingCalculator.getLimitStatus(10.0, 10.0))
        assertEquals(SmokingCalculator.LimitStatus("over", 2.0, 0.0), SmokingCalculator.getLimitStatus(12.0, 10.0))
    }

    @Test
    fun testGetReduction_andBaselineSavings_neverFromTarget() {
        // No baseline -> never fabricate a reduction claim.
        assertEquals(null, SmokingCalculator.getReduction(8.0, null))

        // baseline=20, target=10, actual=8: 12 below baseline, reduction 60%.
        val reduction = SmokingCalculator.getReduction(8.0, 20)
        assertEquals(SmokingCalculator.Reduction(20.0, 8.0, 12.0, 0.6), reduction)
        // Independently, goal adherence vs. target is a different, unrelated number.
        assertEquals(SmokingCalculator.LimitStatus("under", 0.0, 2.0), SmokingCalculator.getLimitStatus(8.0, 10.0))

        // Money saved comes from baseline vs. actual, never target vs. actual:
        // 12 units avoided at 1.0 = 12.0 -- NOT (target 10 - actual 8) * 1.0 = 2.0.
        val configs = listOf(TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE, pricePerUnit = 1.0, baseline = 20))
        val savings = SmokingCalculator.calculateBaselineSavings(mapOf("c1" to 8.0), configs, 1.0)
        assertEquals(SmokingCalculator.BaselineSavings(12.0, 12.0, true), savings)

        // No baseline on the tracker -> contributes nothing, flagged honestly.
        val noBaselineConfigs = listOf(TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE, pricePerUnit = 1.0))
        assertEquals(
            SmokingCalculator.BaselineSavings(0.0, 0.0, false),
            SmokingCalculator.calculateBaselineSavings(mapOf("c1" to 3.0), noBaselineConfigs, 1.0)
        )
    }

    @Test
    fun testBuildTrackerSnapshot_andComputeDayCredit_selfContained() {
        val config = TrackerConfig("c1", "Cigarettes", 10, 1, TrackerType.CIGARETTE, pricePerUnit = 0.5, baseline = 20)
        val snapshot = SmokingCalculator.buildTrackerSnapshot(config)
        assertEquals(TrackerSnapshot("Cigarettes", TrackerType.CIGARETTE, 10, 20, 0.5, true, true), snapshot)

        // Day credit is computed ENTIRELY from the stamped snapshot -- a live
        // config change afterward must not affect it (item 2).
        val credit = SmokingCalculator.computeDayCredit(mapOf("c1" to 8.0), mapOf("c1" to snapshot), 0.5)
        assertEquals(4.0, credit.wasted, 1e-9) // 8 * 0.5
        assertEquals(1.0, credit.saved, 1e-9) // (10 - 8) * 0.5
        assertEquals(8.0, credit.smokingUnits, 1e-9)
        assertEquals(6.0, credit.baselineSaved, 1e-9) // (20 - 8) * 0.5
    }

    @Test
    fun testCalculateStreak_usesSnapshotTarget_notLiveConfig() {
        // Live target is now 5.
        val liveConfigs = listOf(TrackerConfig("c1", "Cig", 5, 1, TrackerType.CIGARETTE))
        val today = "2024-07-14"
        // Yesterday the target was 10 and the user smoked 8 -- a legitimate success at the time.
        val dayDocs = listOf(
            DayDocument(
                date = "2024-07-13",
                counts = mapOf("c1" to 8.0),
                trackerSnapshots = mapOf("c1" to TrackerSnapshot(target = 10))
            )
        )
        // Without the snapshot, 8 > today's live limit of 5 would break the streak.
        assertEquals(2, SmokingCalculator.calculateStreak(emptyList(), liveConfigs, mapOf("c1" to 1.0), today, dayDocs))

        // Changing today's live target does not change the outcome for the snapshotted day.
        val higherLiveConfigs = listOf(TrackerConfig("c1", "Cig", 100, 1, TrackerType.CIGARETTE))
        assertEquals(2, SmokingCalculator.calculateStreak(emptyList(), higherLiveConfigs, mapOf("c1" to 1.0), today, dayDocs))

        // No snapshot for a legacy log -> falls back to the live limit (documented fallback).
        val logs = listOf(LogEntry("d1", "2024-07-13", mapOf("c1" to 8.0), origin = "DAY_RESET"))
        assertEquals(1, SmokingCalculator.calculateStreak(logs, liveConfigs, mapOf("c1" to 1.0), today, emptyList()))
    }

    @Test
    fun testCalculateStreak_todayNotDoubleCounted() {
        val today = "2024-07-14"
        val configs = listOf(TrackerConfig("c1", "Cig", 20, 0, TrackerType.CIGARETTE))
        val dayDocs = listOf(
            DayDocument(
                date = "2024-07-13",
                counts = mapOf("c1" to 5.0),
                trackerSnapshots = mapOf("c1" to TrackerSnapshot(target = 20))
            ),
            DayDocument(
                date = today,
                counts = mapOf("c1" to 12.0),
                trackerSnapshots = mapOf("c1" to TrackerSnapshot(target = 20))
            )
        )
        // Persisted today = 12 and the overlay (server value, no pending) = 12.
        // Before AUD-001 this read as 24 > 20 and collapsed the streak to 0.
        assertEquals(2, SmokingCalculator.calculateStreak(emptyList(), configs, mapOf("c1" to 12.0), today, dayDocs))
        // Only a genuinely over-target effective count breaks it.
        assertEquals(0, SmokingCalculator.calculateStreak(emptyList(), configs, mapOf("c1" to 21.0), today, dayDocs))
    }

    @Test
    fun testCalculateStreak_pendingDeltaAndRollback() {
        val today = "2024-07-14"
        val configs = listOf(TrackerConfig("c1", "Cig", 20, 0, TrackerType.CIGARETTE))
        val dayDocs = listOf(
            DayDocument(
                date = today,
                counts = mapOf("c1" to 20.0),
                trackerSnapshots = mapOf("c1" to TrackerSnapshot(target = 20))
            )
        )
        assertEquals(1, SmokingCalculator.calculateStreak(emptyList(), configs, mapOf("c1" to 20.0), today, dayDocs))
        assertEquals(0, SmokingCalculator.calculateStreak(emptyList(), configs, mapOf("c1" to 21.0), today, dayDocs)) // +1 pending
        assertEquals(1, SmokingCalculator.calculateStreak(emptyList(), configs, mapOf("c1" to 20.0), today, dayDocs)) // rollback
    }

    @Test
    fun testMergeEffectiveToday_legacyAdditiveOverlayNotDoubled() {
        // Legacy/manual today (2) is additive with the live overlay (3).
        assertEquals(mapOf("c1" to 5.0), SmokingCalculator.mergeEffectiveToday(mapOf("c1" to 2.0), mapOf("c1" to 3.0)))
        // No legacy base -> the overlay alone (never doubled).
        assertEquals(mapOf("c1" to 3.0), SmokingCalculator.mergeEffectiveToday(null, mapOf("c1" to 3.0)))
    }

    @Test
    fun testAggregateMonthlyData_todayNotDoubleCounted() {
        val dayDocs = listOf(DayDocument(date = "2026-09-15", counts = mapOf("cig" to 3.0), status = "open"))
        val (_, mtd) = SmokingCalculator.aggregateMonthlyData(
            emptyList(), dayDocs, "2026-09-15", mapOf("cig" to 3.0)
        )
        assertEquals(3, mtd?.units)
        // Pending +1 is reflected, not added to the persisted base.
        val (_, mtd2) = SmokingCalculator.aggregateMonthlyData(
            emptyList(), dayDocs, "2026-09-15", mapOf("cig" to 4.0)
        )
        assertEquals(4, mtd2?.units)
    }

    @Test
    fun testAggregateMonthlyData_includesManualLogCredit() {
        // AUD-003: a stamped manual-log credit must appear in the month, matching
        // the lifetimeAggregates credit createManualEntry already applied.
        val logs = listOf(
            LogEntry(
                id = "2026-08-10_M1",
                logDate = "2026-08-10",
                counts = mapOf("cig" to 5.0),
                origin = "MANUAL_ENTRY",
                aggregateCredit = LifetimeAggregates(saved = 7.5, wasted = 2.5, smokingUnits = 5.0, baselineSaved = 3.0)
            )
        )
        val (months, _) = SmokingCalculator.aggregateMonthlyData(logs, emptyList(), "2026-09-15")
        val aug = months.first { it.month == "2026-08" }
        assertEquals(5, aug.units)
        assertEquals(2.5, aug.spent, 1e-9)
        assertEquals(7.5, aug.saved, 1e-9)
        assertEquals(3.0, aug.baselineSaved, 1e-9)
    }

    @Test
    fun testBuildVelocitySeries_includesDayDocsAndClosesToday() {
        // AUD-004: the chart must read day documents (not just legacy logs) and
        // must not double-count today (AUD-001).
        val today = "2026-03-10"
        val dayDocs = listOf(
            DayDocument(date = "2026-03-09", counts = mapOf("cig" to 12.0), status = "closed"),
            DayDocument(date = today, counts = mapOf("cig" to 5.0), status = "open")
        )
        val series = SmokingCalculator.buildVelocitySeries(
            logs = emptyList(),
            dayDocs = dayDocs,
            trackingDay = today,
            days = 7,
            activeCounts = mapOf("cig" to 5.0)
        )
        assertEquals(7, series.size)
        assertEquals(today, series.last().date)
        assertEquals(5, series.last().total) // not 10
        assertEquals(12, series.first { it.date == "2026-03-09" }.total)
        // No log and no day document: no value, not a tobacco-free day.
        assertNull(series.first { it.date == "2026-03-07" }.total)
    }

    @Test
    fun testMergeEffectiveToday_emptyOverlayFallsBackToDayDoc() {
        // AUD-001 regression: an empty live overlay must not make today vanish.
        assertEquals(
            mapOf("cig" to 3.0),
            SmokingCalculator.mergeEffectiveToday(null, emptyMap(), mapOf("cig" to 3.0))
        )
        // Overlay present is preferred (superset of persisted + pending).
        assertEquals(
            mapOf("cig" to 4.0),
            SmokingCalculator.mergeEffectiveToday(null, mapOf("cig" to 4.0), mapOf("cig" to 3.0))
        )
        // Legacy base is additive in both cases.
        assertEquals(
            mapOf("cig" to 5.0),
            SmokingCalculator.mergeEffectiveToday(mapOf("cig" to 2.0), emptyMap(), mapOf("cig" to 3.0))
        )
    }

    @Test
    fun testAggregateMonthlyData_emptyOverlayKeepsToday() {
        val dayDocs = listOf(DayDocument(date = "2026-09-15", counts = mapOf("cig" to 3.0), status = "open"))
        val (_, mtd) = SmokingCalculator.aggregateMonthlyData(emptyList(), dayDocs, "2026-09-15", emptyMap())
        assertEquals(3, mtd?.units) // not 0
    }

    @Test
    fun testMergeEffectiveToday_stateMatrix() {
        // Not loaded (empty overlay) → persisted day doc is the best estimate.
        assertEquals(
            mapOf("c1" to 5.0),
            SmokingCalculator.mergeEffectiveToday(null, emptyMap(), mapOf("c1" to 5.0))
        )
        // Loaded zero is authoritative — never resurrect the stale persisted 5.
        assertEquals(
            mapOf("c1" to 0.0),
            SmokingCalculator.mergeEffectiveToday(null, mapOf("c1" to 0.0), mapOf("c1" to 5.0))
        )
        // Loaded counts win over the persisted copy.
        assertEquals(
            mapOf("c1" to 5.0),
            SmokingCalculator.mergeEffectiveToday(null, mapOf("c1" to 5.0), mapOf("c1" to 3.0))
        )
        // Pending deltas (already folded into the overlay) are reflected.
        assertEquals(
            mapOf("c1" to 6.0),
            SmokingCalculator.mergeEffectiveToday(null, mapOf("c1" to 6.0), mapOf("c1" to 5.0))
        )
        // Legacy/manual logs dated today stay additive.
        assertEquals(
            mapOf("c1" to 5.0),
            SmokingCalculator.mergeEffectiveToday(mapOf("c1" to 2.0), mapOf("c1" to 3.0), mapOf("c1" to 5.0))
        )
        // Missing doc and not loaded → empty.
        assertEquals(
            emptyMap<String, Double>(),
            SmokingCalculator.mergeEffectiveToday(null, emptyMap(), null)
        )
    }

    @Test
    fun testAggregateMonthlyData_loadedZeroBeatsStaleDayDoc() {
        val dayDocs = listOf(DayDocument(date = "2026-09-15", counts = mapOf("cig" to 5.0), status = "open"))
        val (_, mtd) = SmokingCalculator.aggregateMonthlyData(
            emptyList(), dayDocs, "2026-09-15", mapOf("cig" to 0.0)
        )
        assertEquals(0, mtd?.units) // the loaded zero wins over the stale day doc
    }

    @Test
    fun testExpectedLifetimeAggregates_recomputesFromStamps() {
        // Read-only integrity/repair primitive (docs/financial-semantics.md).
        val days = listOf(
            DayDocument(
                date = "2026-07-01",
                aggregateCredit = LifetimeAggregates(saved = 5.0, wasted = 5.0, smokingUnits = 5.0, baselineSaved = 2.0),
                foldedIntoLifetime = true
            ),
            DayDocument(
                date = "2026-07-02",
                aggregateCredit = LifetimeAggregates(saved = 9.0, wasted = 9.0, smokingUnits = 9.0, baselineSaved = 9.0),
                foldedIntoLifetime = false // not folded → excluded
            ),
        )
        val logs = listOf(
            LogEntry(
                id = "L", logDate = "2026-07-03",
                aggregateCredit = LifetimeAggregates(saved = 8.0, wasted = 2.0, smokingUnits = 2.0, baselineSaved = 18.0)
            )
        )
        val expected = SmokingCalculator.expectedLifetimeAggregates(days, logs)
        assertEquals(13.0, expected.saved, 1e-9)
        assertEquals(7.0, expected.wasted, 1e-9)
        assertEquals(7.0, expected.smokingUnits, 1e-9)
        assertEquals(20.0, expected.baselineSaved, 1e-9)
    }

    @Test
    fun testExpectedLifetimeAggregates_fractionalPrecision() {
        val logs = listOf(
            LogEntry("A", "2026-07-01", aggregateCredit = LifetimeAggregates(saved = 0.1, wasted = 0.2, baselineSaved = 0.3)),
            LogEntry("B", "2026-07-02", aggregateCredit = LifetimeAggregates(saved = 0.2, wasted = 0.1, baselineSaved = 0.3)),
        )
        val r = SmokingCalculator.expectedLifetimeAggregates(emptyList(), logs)
        assertEquals(0.3, r.saved, 1e-10)
        assertEquals(0.3, r.wasted, 1e-10)
        assertEquals(0.6, r.baselineSaved, 1e-10)
    }

    @Test
    fun testExpectedLifetimeAggregates_boundedWindowIsIncomplete() {
        // A bounded live window undercounts; reconciliation must feed FULL history.
        val allLogs = (0 until 5).map {
            LogEntry("L$it", "2026-07-0${it + 1}", aggregateCredit = LifetimeAggregates(saved = 1.0, wasted = 1.0, smokingUnits = 1.0))
        }
        assertEquals(3.0, SmokingCalculator.expectedLifetimeAggregates(emptyList(), allLogs.take(3)).saved, 1e-9)
        assertEquals(5.0, SmokingCalculator.expectedLifetimeAggregates(emptyList(), allLogs).saved, 1e-9)
    }

    @Test
    fun testLifetimeIntegrityDiagnostic_detectsDrift() {
        // Test-only read-only diagnostic (docs/financial-semantics.md). Illustrative
        // example: stored saved €120 vs expected €115.
        val days = listOf(
            DayDocument(
                date = "d",
                aggregateCredit = LifetimeAggregates(saved = 115.0, wasted = 80.0, smokingUnits = 160.0, baselineSaved = 85.0),
                foldedIntoLifetime = true
            )
        )
        val expected = SmokingCalculator.expectedLifetimeAggregates(days, emptyList())
        val stored = LifetimeAggregates(saved = 120.0, wasted = 80.0, smokingUnits = 160.0, baselineSaved = 90.0)
        assertEquals(5.0, stored.saved - expected.saved, 1e-9)
        assertEquals(5.0, stored.baselineSaved - expected.baselineSaved, 1e-9)
        assertEquals(0.0, stored.wasted - expected.wasted, 1e-9)
        assertEquals(0.0, stored.smokingUnits - expected.smokingUnits, 1e-9)
    }

    @Test
    fun testCalculateDailyFinancials_optionBDayLevel() {
        // Phase 3 example: day doc 3 + logs 2 + 1 (target 10, baseline 15, €1).
        val snap = mapOf("cig" to TrackerSnapshot(type = TrackerType.CIGARETTE, target = 10, baseline = 15, unitPrice = 1.0))
        val day = DayDocument(date = "2026-10-01", counts = mapOf("cig" to 3.0), trackerSnapshots = snap, status = "closed")
        val logs = listOf(
            LogEntry("2026-10-01_M1", "2026-10-01", mapOf("cig" to 2.0), origin = "MANUAL_ENTRY",
                aggregateCredit = LifetimeAggregates(wasted = 2.0, saved = 8.0, smokingUnits = 2.0, baselineSaved = 13.0)),
            LogEntry("2026-10-01_M2", "2026-10-01", mapOf("cig" to 1.0), origin = "MANUAL_ENTRY",
                aggregateCredit = LifetimeAggregates(wasted = 1.0, saved = 9.0, smokingUnits = 1.0, baselineSaved = 14.0)),
        )
        val r = SmokingCalculator.calculateDailyFinancials(day, logs, emptyList(), 0.5)
        assertEquals(6.0, r.counts["cig"] ?: 0.0, 1e-9)
        assertEquals(6.0, r.spent, 1e-9)         // 6 × €1
        assertEquals(4.0, r.saved, 1e-9)         // (10 − 6) × €1
        assertEquals(9.0, r.baselineSaved, 1e-9) // (15 − 6) × €1
        assertEquals(6.0, r.smokingUnits, 1e-9)
        assertEquals(false, r.ambiguous)

        // Two logs, no day doc, target 10 → ONE allowance (saved €5, not €15).
        val twoLogs = listOf(
            LogEntry("A", "2026-10-02", mapOf("cig" to 2.0),
                aggregateCredit = LifetimeAggregates(wasted = 2.0, saved = 8.0, smokingUnits = 2.0)),
            LogEntry("B", "2026-10-02", mapOf("cig" to 3.0),
                aggregateCredit = LifetimeAggregates(wasted = 3.0, saved = 7.0, smokingUnits = 3.0)),
        )
        val r2 = SmokingCalculator.calculateDailyFinancials(null, twoLogs, emptyList(), 0.5)
        assertEquals(5.0, r2.spent, 1e-9)
        assertEquals(5.0, r2.saved, 1e-9)
    }

    @Test
    fun testOptionBDailyDryRun_quantifiesDifferenceAndCategories() {
        val logs = listOf(
            LogEntry("A", "2026-10-01", mapOf("cig" to 2.0),
                aggregateCredit = LifetimeAggregates(wasted = 2.0, saved = 8.0, smokingUnits = 2.0)),
            LogEntry("B", "2026-10-01", mapOf("cig" to 3.0),
                aggregateCredit = LifetimeAggregates(wasted = 3.0, saved = 7.0, smokingUnits = 3.0)),
        )
        val report = SmokingCalculator.optionBDailyDryRun(emptyList(), logs, 0.5)
        assertEquals(1, report.size)
        assertEquals(15.0, report[0].legacySaved, 1e-9)
        assertEquals(5.0, report[0].optionBSaved, 1e-9)
        assertEquals(-10.0, report[0].deltaSaved, 1e-9)
        assertEquals("A", report[0].category)
    }

    @Test
    fun testCalculateTrackingStreak_separateFromGoalStreak() {
        val configs = listOf(TrackerConfig("c1", "Cig", 1, 1, TrackerType.CIGARETTE))
        val today = "2024-07-14"
        val logs = listOf(
            LogEntry("d1", "2024-07-13", mapOf("c1" to 20.0), origin = "DAY_RESET"),
            LogEntry("d2", "2024-07-12", mapOf("c1" to 20.0), origin = "DAY_RESET")
        )
        // Goal streak is 0 (way over target every day)...
        assertEquals(0, SmokingCalculator.calculateStreak(logs, configs, mapOf("c1" to 20.0), today))
        // ...but the user tracked faithfully for 3 consecutive days.
        assertEquals(3, SmokingCalculator.calculateTrackingStreak(logs, mapOf("c1" to 20.0), today))
    }

    @Test
    fun testCalculateTrackingStreak_fixtureCoverage() {
        val configs = listOf(TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE))
        val today = "2024-07-14"

        // 1. no history → 0
        assertEquals(0, SmokingCalculator.calculateTrackingStreak(emptyList(), emptyMap(), today))

        // 2. one tracked day
        assertEquals(1, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2024-07-14", mapOf("c1" to 1.0))),
            emptyMap(), today
        ))

        // 3. consecutive tracked days
        assertEquals(3, SmokingCalculator.calculateTrackingStreak(
            listOf(
                LogEntry("l1", "2024-07-13", mapOf("c1" to 3.0)),
                LogEntry("l2", "2024-07-12", mapOf("c1" to 3.0))
            ),
            mapOf("c1" to 1.0), today
        ))

        // 4. missing day breaks streak — log from 2 days ago with no session today = 0
        // (mostRecent 07-12 is older than yesterday 07-13, so streak is 0)
        assertEquals(0, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2024-07-12", mapOf("c1" to 3.0))),
            emptyMap(), today
        ))

        // 5. tracked zero (manual entry with zero counts) preserves streak
        assertEquals(3, SmokingCalculator.calculateTrackingStreak(
            listOf(
                LogEntry("l1", "2024-07-13", mapOf("c1" to 0.0), origin = "MANUAL_ENTRY"),
                LogEntry("l2", "2024-07-12", mapOf("c1" to 5.0))
            ),
            mapOf("c1" to 1.0), today
        ))

        // 6. manual-entry day counts as tracked
        assertEquals(2, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2024-07-13", mapOf("c1" to 5.0), origin = "MANUAL_ENTRY")),
            mapOf("c1" to 1.0), today
        ))

        // 7. dayDoc day counts as tracked — today has active count, yesterday is a dayDoc (possibly zero)
        assertEquals(2, SmokingCalculator.calculateTrackingStreak(
            emptyList(),
            mapOf("c1" to 1.0),
            today,
            listOf(DayDocument("2024-07-13", mapOf("c1" to 3.0), emptyMap()))
        ))

        // 8. manual + dayDoc same date → still 1 streak day
        assertEquals(2, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2024-07-13", mapOf("c1" to 4.0), origin = "MANUAL_ENTRY")),
            mapOf("c1" to 1.0),
            today,
            listOf(DayDocument("2024-07-13", mapOf("c1" to 2.0), emptyMap()))
        ))

        // 9. goal missed but tracking preserved (over target every day)
        val overConfigs = listOf(TrackerConfig("c1", "Cig", 1, 1, TrackerType.CIGARETTE))
        val overLogs = listOf(
            LogEntry("d1", "2024-07-13", mapOf("c1" to 20.0)),
            LogEntry("d2", "2024-07-12", mapOf("c1" to 20.0))
        )
        assertEquals(0, SmokingCalculator.calculateStreak(overLogs, overConfigs, mapOf("c1" to 20.0), today))
        assertEquals(3, SmokingCalculator.calculateTrackingStreak(overLogs, mapOf("c1" to 20.0), today))

        // 11. day-start boundary (trackingDay = cursor, yesterday empty)
        // With trackingDay "2024-07-14", if yesterday (07-13) is missing → streak 0 (no recent activity)
        assertEquals(0, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2024-07-11", mapOf("c1" to 5.0))),
            emptyMap(), today
        ))

        // 12. year/month boundary — streak spans December → January
        val yearBoundaryLogs = listOf(
            LogEntry("l1", "2024-01-01", mapOf("c1" to 3.0)),
            LogEntry("l2", "2023-12-31", mapOf("c1" to 3.0)),
            LogEntry("l3", "2023-12-30", mapOf("c1" to 3.0))
        )
        assertEquals(4, SmokingCalculator.calculateTrackingStreak(yearBoundaryLogs, mapOf("c1" to 1.0), "2024-01-02"))

        // --- Micro-fix: zero-only activeCounts bailout regression tests ---

        // Case A — zero active map, no history: today counts, streak = 1
        assertEquals(1, SmokingCalculator.calculateTrackingStreak(
            emptyList(), mapOf("c1" to 0.0), "2026-09-18"
        ))

        // Case B — zero active + stale history: today counts, yesterday missing, streak = 1
        assertEquals(1, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2026-09-16", mapOf("c1" to 5.0))),
            mapOf("c1" to 0.0), "2026-09-18"
        ))

        // Case C — empty active + stale history: no today evidence, streak = 0
        assertEquals(0, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2026-09-16", mapOf("c1" to 5.0))),
            emptyMap(), "2026-09-18"
        ))

        // Case D — persisted zero current dayDoc: today counts, streak = 1
        assertEquals(1, SmokingCalculator.calculateTrackingStreak(
            emptyList(), emptyMap(), "2026-09-18",
            listOf(DayDocument("2026-09-18", mapOf("c1" to 0.0), emptyMap()))
        ))

        // Case E — zero manual log today: today counts, streak = 1
        assertEquals(1, SmokingCalculator.calculateTrackingStreak(
            listOf(LogEntry("l1", "2026-09-18", mapOf("c1" to 0.0), origin = "MANUAL_ENTRY")),
            emptyMap(), "2026-09-18"
        ))

        // Case F — no evidence at all: streak = 0
        assertEquals(0, SmokingCalculator.calculateTrackingStreak(
            emptyList(), emptyMap(), "2026-09-18"
        ))
    }

    @Test
    fun futureDatedLogWouldReviveADeadStreak() {
        // Why the bound exists: calculateStreak only bails early when the most
        // recent logged date is older than yesterday, and a future date is not,
        // so an inactive user would read as streak 1.
        val configs = listOf(TrackerConfig("c1", "Cig", 5, 1, TrackerType.CIGARETTE))
        val stale = listOf(LogEntry("l1", "2024-01-01", mapOf("c1" to 1.0), origin = "DAY_RESET"))
        assertEquals(0, SmokingCalculator.calculateStreak(stale, configs, emptyMap(), "2024-05-20"))

        val withFuture = stale + LogEntry("l2", "2099-01-01", mapOf("c1" to 1.0), origin = "MANUAL_ENTRY")
        assertEquals(1, SmokingCalculator.calculateStreak(withFuture, configs, emptyMap(), "2024-05-20"))
        assertEquals(false, SmokingCalculator.isBackfillDateAllowed("2099-01-01", "2024-05-20"))
    }

    @Test
    fun testGetGoalStatus_aggregateUnderAtOver() {
        val cig = TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE, isPrimaryTracked = true)
        val ryo = TrackerConfig("c2", "RYO", 5, 2, TrackerType.RYO_ROLL, isPrimaryTracked = true)
        val simple = TrackerConfig("s1", "Simple", 3, 3, TrackerType.SIMPLE, isPrimaryTracked = true)

        // 1. under target
        val under = SmokingCalculator.getGoalStatus(mapOf("c1" to 7.0), listOf(cig))!!
        assertEquals("under", under.status)
        assertEquals(3.0, under.belowTarget, 1e-9)
        assertEquals(0, under.overTrackers)
        assertEquals(0, under.atTrackers)
        assertEquals(1, under.underTrackers)
        assertEquals(1, under.totalTrackers)

        // 2. exactly at target
        val at = SmokingCalculator.getGoalStatus(mapOf("c1" to 10.0), listOf(cig))!!
        assertEquals("at", at.status)
        assertEquals(0, at.overTrackers)
        assertEquals(1, at.atTrackers)
        assertEquals(0, at.underTrackers)

        // 3. over target
        val over = SmokingCalculator.getGoalStatus(mapOf("c1" to 12.0), listOf(cig))!!
        assertEquals("over", over.status)
        assertEquals(2.0, over.aboveTarget, 1e-9)
        assertEquals(1, over.overTrackers)
        assertEquals(0, over.atTrackers)
        assertEquals(0, over.underTrackers)

        // 4. zero target / zero actual -> at
        val zeroAt = SmokingCalculator.getGoalStatus(mapOf("c1" to 0.0), listOf(TrackerConfig("c1", "Z", 0, 1, TrackerType.CIGARETTE)))!!
        assertEquals("at", zeroAt.status)
        assertEquals(1, zeroAt.atTrackers)

        // 5. zero target / positive actual -> over
        val zeroOver = SmokingCalculator.getGoalStatus(mapOf("c1" to 1.0), listOf(TrackerConfig("c1", "Z", 0, 1, TrackerType.CIGARETTE)))!!
        assertEquals("over", zeroOver.status)
        assertEquals(1, zeroOver.overTrackers)

        // 6. multiple trackers all under
        val multiUnder = SmokingCalculator.getGoalStatus(mapOf("c1" to 5.0, "c2" to 2.0), listOf(cig, ryo))!!
        assertEquals("under", multiUnder.status)
        assertEquals(8.0, multiUnder.belowTarget, 1e-9)
        assertEquals(2, multiUnder.underTrackers)
        assertEquals(0, multiUnder.atTrackers)

        // 7. one over, one under -> aggregate over
        val mixedOverUnder = SmokingCalculator.getGoalStatus(mapOf("c1" to 11.0, "c2" to 2.0), listOf(cig, ryo))!!
        assertEquals("over", mixedOverUnder.status)
        assertEquals(1, mixedOverUnder.overTrackers)
        assertEquals(1, mixedOverUnder.underTrackers)

        // 8. all exactly at
        val allAt = SmokingCalculator.getGoalStatus(mapOf("c1" to 10.0, "c2" to 5.0), listOf(cig, ryo))!!
        assertEquals("at", allAt.status)
        assertEquals(0, allAt.overTrackers)
        assertEquals(2, allAt.atTrackers)

        // 9. mixed at + under -> aggregate remains "at" (not over)
        val mixedAtUnder = SmokingCalculator.getGoalStatus(mapOf("c1" to 10.0, "c2" to 2.0), listOf(cig, ryo))!!
        assertEquals("at", mixedAtUnder.status)
        assertEquals(1, mixedAtUnder.atTrackers)
        assertEquals(1, mixedAtUnder.underTrackers)

        // 10. fractional actual
        val frac = SmokingCalculator.getGoalStatus(mapOf("c1" to 2.5), listOf(TrackerConfig("c1", "Cig", 5, 1, TrackerType.CIGARETTE)))!!
        assertEquals("under", frac.status)
        assertEquals(2.5, frac.belowTarget, 1e-9)

        // 11. no trackers -> null
        assertEquals(null, SmokingCalculator.getGoalStatus(emptyMap(), emptyList()))

        // 12. only SIMPLE (no smoking) falls back to isPrimaryTracked
        val simpleUnder = SmokingCalculator.getGoalStatus(mapOf("s1" to 2.0), listOf(simple))!!
        assertEquals("under", simpleUnder.status)
        assertEquals(1.0, simpleUnder.belowTarget, 1e-9)
    }

    @Test
    fun testGetGlobalMetrics_includesGoalStatus() {
        val configs = listOf(TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE, isPrimaryTracked = true))
        val m = SmokingCalculator.getGlobalMetrics(emptyList(), configs, mapOf("c1" to 7.0), "2024-05-20")
        assertEquals("under", m.goalStatus?.status)
        assertEquals(3.0, m.goalStatus?.belowTarget ?: -1.0, 1e-9)
    }

    @Test
    fun testFormatGoalDelta() {
        // integer values: no trailing .0
        assertEquals("0", SmokingCalculator.formatGoalDelta(0.0))
        assertEquals("1", SmokingCalculator.formatGoalDelta(1.0))
        assertEquals("5", SmokingCalculator.formatGoalDelta(5.0))
        // fractional: trim trailing zeros
        assertEquals("2.5", SmokingCalculator.formatGoalDelta(2.5))
        assertEquals("2.25", SmokingCalculator.formatGoalDelta(2.25))
        assertEquals("2.5", SmokingCalculator.formatGoalDelta(2.50))
        // negative clamps to 0
        assertEquals("0", SmokingCalculator.formatGoalDelta(-3.0))
        assertEquals("0", SmokingCalculator.formatGoalDelta(-1.5))
    }

    @Test
    fun testGetFirstWeekGuidance() {
        val cig = TrackerConfig("c1", "Cig", 10, 1, TrackerType.CIGARETTE, isPrimaryTracked = true)
        val today = "2024-05-20"

        // 1. No trackers → hasTracker=false, card not shown (handled by empty dashboard)
        val noTrackers = SmokingCalculator.getFirstWeekGuidance(emptyList(), emptyList(), emptyList(), emptyMap(), today)
        assertEquals(false, noTrackers.hasTracker)
        assertEquals(false, noTrackers.hasTrackingEvidence)

        // 2. Tracker exists, no tracking evidence → card visible
        val trackerOnly = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), emptyList(), emptyMap(), today)
        assertEquals(true, trackerOnly.hasTracker)
        assertEquals(false, trackerOnly.hasTrackingEvidence)
        assertEquals(true, trackerOnly.showGettingStarted)

        // 3. Tracker + positive active count → evidence=true (Case B: tracker/no data stays visible)
        val withCurrent = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), emptyList(), mapOf("c1" to 3.0), today)
        assertEquals(true, withCurrent.hasTrackingEvidence)
        assertEquals(false, withCurrent.showGettingStarted)

        // 4. Zero-only activeCounts map (PR #45: non-empty zero IS evidence) → evidence=true
        val zeroOnly = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), emptyList(), mapOf("c1" to 0.0), today)
        assertEquals(true, zeroOnly.hasTrackingEvidence)
        assertEquals(false, zeroOnly.showGettingStarted)

        // 5. Zero-persisted current dayDoc (PR #45: explicit zero is evidence) → evidence=true
        val zeroDay = DayDocument(date = today, counts = mapOf("c1" to 0.0), status = "open")
        val hasZeroDay = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), listOf(zeroDay), emptyMap(), today)
        assertEquals(true, hasZeroDay.hasTrackingEvidence)
        assertEquals(false, hasZeroDay.showGettingStarted)

        // 6. Historical dayDoc → evidence=true
        val completedDay = DayDocument(date = "2024-05-19", counts = mapOf("c1" to 5.0), status = "closed")
        val oneHistory = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), listOf(completedDay), emptyMap(), today)
        assertEquals(true, oneHistory.hasTrackingEvidence)
        assertEquals(false, oneHistory.showGettingStarted)

        // 7. Any log entry → evidence=true (including zero manual entry)
        val zeroLog = LogEntry(id = "log1", logDate = today, counts = mapOf("c1" to 0.0), origin = "MANUAL_ENTRY")
        val hasZeroLog = SmokingCalculator.getFirstWeekGuidance(listOf(cig), listOf(zeroLog), emptyList(), emptyMap(), today)
        assertEquals(true, hasZeroLog.hasTrackingEvidence)

        // 8. Empty (zero-entry) activeCounts map → no evidence (Case B)
        val trulyEmpty = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), emptyList(), emptyMap(), today)
        assertEquals(false, trulyEmpty.hasTrackingEvidence)
        assertEquals(true, trulyEmpty.showGettingStarted)

        // 9. Persisted current-day dayDoc with empty counts → evidence=true
        // (Case A: tracker deletion can leave counts = {} while the doc persists)
        val emptyDayDoc = DayDocument(date = today, counts = emptyMap(), status = "open")
        val hasEmptyDay = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), listOf(emptyDayDoc), emptyMap(), today)
        assertEquals(true, hasEmptyDay.hasTrackingEvidence)
        assertEquals(false, hasEmptyDay.showGettingStarted)

        // 10. Persisted historical dayDoc with empty counts → evidence=true
        // (Case C: empty historical doc is still historical tracking state)
        val emptyHistorical = DayDocument(date = "2024-05-19", counts = emptyMap(), status = "closed")
        val hasEmptyHistory = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), listOf(emptyHistorical), emptyMap(), today)
        assertEquals(true, hasEmptyHistory.hasTrackingEvidence)
        assertEquals(false, hasEmptyHistory.showGettingStarted)

        // 11. Empty dayDoc for a different date → evidence=true (any doc counts)
        val emptyOtherDay = DayDocument(date = "2024-05-15", counts = emptyMap(), status = "closed")
        val hasEmptyOther = SmokingCalculator.getFirstWeekGuidance(listOf(cig), emptyList(), listOf(emptyOtherDay), emptyMap(), today)
        assertEquals(true, hasEmptyOther.hasTrackingEvidence)
        assertEquals(false, hasEmptyOther.showGettingStarted)
    }

    private fun monthLog(date: String, units: Double) = LogEntry(
        id = "${date}_M", logDate = date, counts = mapOf("cig" to units), origin = "MANUAL_ENTRY"
    )

    @Test
    fun monthlyTrend_needsTwoCompleteMonths_andIgnoresCurrentMonth() {
        // Only the current month: no trend (previously "increased from zero").
        val (onlyCurrent, _) = SmokingCalculator.aggregateMonthlyData(listOf(monthLog("2026-09-10", 30.0)), emptyList(), "2026-09-15")
        assertEquals(null, SmokingCalculator.monthlyTrend(onlyCurrent))

        // One complete month plus the current month: still no trend.
        val (oneComplete, _) = SmokingCalculator.aggregateMonthlyData(
            listOf(monthLog("2026-09-10", 30.0), monthLog("2026-08-10", 10.0)), emptyList(), "2026-09-15"
        )
        assertEquals(null, SmokingCalculator.monthlyTrend(oneComplete))
    }

    @Test
    fun monthlyTrend_comparesTheTwoNewestCompleteMonths() {
        // The 30-unit month-to-date must not take part in the comparison.
        val (months, _) = SmokingCalculator.aggregateMonthlyData(
            listOf(monthLog("2026-09-10", 30.0), monthLog("2026-08-10", 10.0), monthLog("2026-07-10", 5.0)),
            emptyList(), "2026-09-15"
        )
        val trend = SmokingCalculator.monthlyTrend(months)!!
        assertEquals(10.0, trend.current, 1e-9)
        assertEquals(5.0, trend.previous, 1e-9)
        assertEquals("up", trend.direction)
        assertEquals("100% more units", trend.text)
    }

    @Test
    fun formatUnitsPerDay_usesOneDecimalHalfUp() {
        assertEquals("3.3", SmokingCalculator.formatUnitsPerDay(10.0 / 3.0))
        assertEquals("2.3", SmokingCalculator.formatUnitsPerDay(2.25))
        assertEquals("12.0", SmokingCalculator.formatUnitsPerDay(12.0))
        assertEquals("0.0", SmokingCalculator.formatUnitsPerDay(0.0))
        assertEquals("0.0", SmokingCalculator.formatUnitsPerDay(-1.0))
    }
}
