package com.tabakpp.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** IR-03 — shared revision normalisation / ceiling contract (Web/Kotlin/rules parity). */
class DayRevTest {
    @Test
    fun validIntegerValuesArePreserved() {
        assertEquals(1, normalizeDayRevValue(1))
        assertEquals(1, normalizeDayRevValue(1L))
        assertEquals(1, normalizeDayRevValue(1.toShort()))
        assertEquals(1, normalizeDayRevValue(1.toByte()))
        assertEquals(10, normalizeDayRevValue(10.0))
        assertEquals(10, normalizeDayRevValue(10f))
        assertEquals(1_000_000_000, normalizeDayRevValue(1_000_000_000))
        assertEquals(1_000_000_000, normalizeDayRevValue(1_000_000_000L))
        assertEquals(1_000_000_000, normalizeDayRevValue(1_000_000_000.0))
    }

    @Test
    fun invalidAndCoercibleValuesNormaliseToNull() {
        val bad: List<Any?> = listOf(
            null, 0, 0L, -1, -7, -7L, 1.5, 1.5f, "10", "1e2", "", "true", true, false,
            mapOf("n" to 1), listOf(1), 1_000_000_001, 1_000_000_001L,
            2_147_483_647, Int.MAX_VALUE, Long.MAX_VALUE, Double.NaN, Double.POSITIVE_INFINITY,
            Float.NaN, Float.POSITIVE_INFINITY,
        )
        for (value in bad) {
            assertNull(normalizeDayRevValue(value), "value=$value must normalise to null")
        }
    }

    @Test
    fun nextRevisionIncrementsBelowCeilingAndWrapsOnlyAtCeiling() {
        assertEquals(2, nextDayRev(1))
        assertEquals(2, nextDayRev(1L))
        assertEquals(1_000_000_000, nextDayRev(999_999_999))
        assertEquals(1, nextDayRev(1_000_000_000))
        assertEquals(1, nextDayRev(1_000_000_000L))
        assertEquals(1, nextDayRev(1_000_000_000.0))
    }

    @Test
    fun nextRevisionNeverOverflowsAndRepairsInvalidToZero() {
        // Int.MAX_VALUE / MAX+1 / Long.MAX_VALUE are above the ceiling -> invalid -> 1.
        assertEquals(1, nextDayRev(Int.MAX_VALUE))
        assertEquals(1, nextDayRev(Int.MAX_VALUE.toLong()))
        assertEquals(1, nextDayRev(1_000_000_001))
        assertEquals(1, nextDayRev(Long.MAX_VALUE))
        for (value in listOf<Any?>(null, 0, -7, 1.5, "10", true, mapOf("n" to 1))) {
            assertEquals(1, nextDayRev(value), "value=$value")
        }
    }

    @Test
    fun typedHelpersMatchSharedContract() {
        assertEquals(0, normalizeDayRev(null))
        assertEquals(0, normalizeDayRev(0))
        assertEquals(0, normalizeDayRev(-3))
        assertEquals(0, normalizeDayRev(MAX_DAY_REV + 1))
        assertEquals(42, normalizeDayRev(42))
        assertEquals(MAX_DAY_REV, normalizeDayRev(MAX_DAY_REV))
    }

    @Test
    fun daySnapshotServerConfirmedRequiresNeitherCacheNorPendingWrites() {
        assertTrue(DaySnapshot(day = null, fromCache = false, hasPendingWrites = false).isServerConfirmed)
        assertFalse(DaySnapshot(day = null, fromCache = true, hasPendingWrites = false).isServerConfirmed)
        assertFalse(DaySnapshot(day = null, fromCache = false, hasPendingWrites = true).isServerConfirmed)
        assertFalse(DaySnapshot(day = null, fromCache = true, hasPendingWrites = true).isServerConfirmed)
    }
}
