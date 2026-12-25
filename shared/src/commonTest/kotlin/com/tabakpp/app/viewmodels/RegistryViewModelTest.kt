package com.tabakpp.app.viewmodels

import com.tabakpp.app.data.AuthRepository
import com.tabakpp.app.data.DailyFinancialRecord
import com.tabakpp.app.data.DayDocument
import com.tabakpp.app.data.DaySnapshot
import com.tabakpp.app.data.LifetimeAggregates
import com.tabakpp.app.data.LocalSettings
import com.tabakpp.app.data.LogEntry
import com.tabakpp.app.data.NetworkObserver
import com.tabakpp.app.data.ProfileExtra
import com.tabakpp.app.data.RegistryRepository
import com.tabakpp.app.data.TrackerConfig
import com.tabakpp.app.data.TrackerType
import com.tabakpp.app.data.TrustedFinancial
import com.tabakpp.app.data.TrustedOperationResult
import com.tabakpp.app.data.User
import com.tabakpp.app.data.UserProfile
import com.tabakpp.app.domain.CompleteExportSnapshot
import com.tabakpp.app.domain.FinancialSource
import com.tabakpp.app.domain.SmokingCalculator
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

// --- fakes ----------------------------------------------------------------

private class FakeAuthRepository(user: User?) : AuthRepository {
    val userFlow = MutableStateFlow(user)
    override val currentUser: Flow<User?> = userFlow
    override val isGoogleSignInAvailable = false
    val displayNameUpdates = mutableListOf<String>()
    override suspend fun signInWithGoogle() = Result.success(Unit)
    override suspend fun signInWithEmail(email: String, password: String) = Result.success(Unit)
    override suspend fun signUpWithEmail(email: String, password: String, displayName: String?) = Result.success(Unit)
    override suspend fun sendPasswordResetEmail(email: String) = Result.success(Unit)
    override suspend fun updateDisplayName(name: String): Result<Unit> { displayNameUpdates.add(name); return Result.success(Unit) }
    override suspend fun signOut() {}
    override suspend fun deleteAccount(password: String?) = Result.success(Unit)
}

data class LiveCounterCall(val uid: String, val trackerId: String, val delta: Double, val trackingDate: String, val defaultUnitPrice: Double)

private class FakeRegistryRepository : RegistryRepository {
    val profileFlow = MutableStateFlow<UserProfile?>(null)
    val configsFlow = MutableStateFlow<List<TrackerConfig>>(emptyList())
    val logsFlow = MutableStateFlow<List<LogEntry>>(emptyList())
    /** Today's dated day doc (item 1) — this, not the profile, is where live counts come from. */
    val dayFlow = MutableStateFlow<DayDocument?>(null)
    /** Optional IR-01 metadata-carrying override; null uses the interface default (server truth). */
    var daySnapshotFlow: MutableStateFlow<DaySnapshot>? = null
    val daysFlow = MutableStateFlow<List<DayDocument>>(emptyList())
    var olderDayPage = com.tabakpp.app.domain.HistoryPage<DayDocument>()
    var olderLogPage = com.tabakpp.app.domain.HistoryPage<LogEntry>()
    val olderDayCalls = mutableListOf<com.tabakpp.app.domain.HistoryCursor?>()
    val olderLogCalls = mutableListOf<com.tabakpp.app.domain.HistoryCursor?>()
    override suspend fun fetchOlderDays(uid: String, cursor: com.tabakpp.app.domain.HistoryCursor?, pageSize: Int): com.tabakpp.app.domain.HistoryPage<DayDocument> {
        maybeFail(); olderDayCalls.add(cursor); return olderDayPage
    }
    override suspend fun fetchOlderLogs(uid: String, cursor: com.tabakpp.app.domain.HistoryCursor?, pageSize: Int): com.tabakpp.app.domain.HistoryPage<LogEntry> {
        maybeFail(); olderLogCalls.add(cursor); return olderLogPage
    }
    val avatarFlow = MutableStateFlow<ProfileExtra?>(null)
    val ledgersFlow = MutableStateFlow<List<DailyFinancialRecord>>(emptyList())

    /** When set, every mutating call throws it (init bootstrap calls do not). */
    var failWith: Exception? = null
    /** When set, closeDay suspends on it — lets a test observe the in-flight state. */
    var closeDayGate: CompletableDeferred<Unit>? = null
    /** When set, updateLiveCounter suspends on it — for optimistic-flight tests. */
    var liveCounterGate: CompletableDeferred<Unit>? = null
    /** When set, updateProfileSettings suspends on it — for settings write serialization. */
    var profileSettingsGate: CompletableDeferred<Unit>? = null
    var ensureUserGate: CompletableDeferred<Unit>? = null

    val liveCounterCalls = mutableListOf<LiveCounterCall>()
    /** Returned by updateLiveCounter (day-doc rev, web parity); incrementing per write. */
    var liveCounterRev: Int = 0
    val closeDayCalls = mutableListOf<Pair<String, String>>()
    val addConfigCalls = mutableListOf<Pair<String, TrackerConfig>>()
    val profileSettingsCalls = mutableListOf<Pair<String, UserProfile>>()
    val updateAvatarCalls = mutableListOf<Pair<String, String?>>()
    val deleteConfigCalls = mutableListOf<Triple<String, String, String?>>()
    val updateHistoricalDayCalls = mutableListOf<Triple<String, String, Map<String, Double>>>()

    private fun maybeFail() { failWith?.let { throw it } }

    override fun subscribeToUserProfile(uid: String): Flow<UserProfile?> = profileFlow
    override fun subscribeToConfigs(uid: String): Flow<List<TrackerConfig>> = configsFlow
    override fun subscribeToLogs(uid: String): Flow<List<LogEntry>> = logsFlow
    val subscribeDayCalls = mutableListOf<Pair<String, String>>()
    override fun subscribeToDay(uid: String, date: String): Flow<DayDocument?> {
        subscribeDayCalls.add(uid to date)
        // Date fidelity: a real subscription to days/{date} never replays a
        // DIFFERENT day's document. Dateless docs (legacy test helper shape)
        // stay date-agnostic so existing tests keep their meaning.
        return dayFlow.map { doc -> doc?.takeIf { it.date.isEmpty() || it.date == date } }
    }
    override fun subscribeToDaySnapshots(uid: String, date: String): Flow<DaySnapshot> {
        val override = daySnapshotFlow
        if (override != null) {
            subscribeDayCalls.add(uid to date)
            return override
        }
        return super.subscribeToDaySnapshots(uid, date)
    }
    override fun subscribeToDays(uid: String): Flow<List<DayDocument>> = daysFlow
    override fun subscribeToLedgers(uid: String): Flow<List<DailyFinancialRecord>> = ledgersFlow
    override fun subscribeToProfileExtra(uid: String): Flow<ProfileExtra?> = avatarFlow

    override suspend fun updateLiveCounter(uid: String, trackerId: String, delta: Double, trackingDate: String, defaultUnitPrice: Double): Int {
        liveCounterGate?.await(); maybeFail(); liveCounterCalls.add(LiveCounterCall(uid, trackerId, delta, trackingDate, defaultUnitPrice))
        liveCounterRev += 1
        return liveCounterRev
    }
    override suspend fun closeDay(uid: String, date: String) {
        closeDayGate?.await(); maybeFail(); closeDayCalls.add(uid to date)
    }
    val reconcileCalls = mutableListOf<String>()
    override suspend fun reconcileStaleDays(uid: String, currentTrackingDate: String) { reconcileCalls.add(currentTrackingDate) }
    var staleDays: List<String> = emptyList()
    override suspend fun listStaleOpenDays(uid: String, currentTrackingDate: String): List<String> = staleDays
    val logDates = mutableMapOf<String, String>()
    override suspend fun getLogDate(uid: String, logId: String): String? = logDates[logId]
    override suspend fun updateHistoricalDay(uid: String, date: String, counts: Map<String, Double>) {
        maybeFail(); updateHistoricalDayCalls.add(Triple(uid, date, counts))
    }
    var legacyMigrationCalls = 0
    override suspend fun migrateLegacyActiveCounts(uid: String) { legacyMigrationCalls++ }
    override suspend fun migrateAvatarToProfileMeta(uid: String) { /* no-op */ }
    override suspend fun updateAvatar(uid: String, avatar: String?) { maybeFail(); updateAvatarCalls.add(uid to avatar) }
    override suspend fun createManualEntry(uid: String, date: String, counts: Map<String, Double>) { maybeFail() }
    override suspend fun deleteLog(uid: String, logId: String) { maybeFail() }
    override suspend fun restoreLog(uid: String, log: LogEntry) { maybeFail() }
    val updateHistoricalLogCalls = mutableListOf<String>()
    override suspend fun updateHistoricalLog(uid: String, logId: String, counts: Map<String, Double>) { maybeFail(); updateHistoricalLogCalls.add(logId) }
    override suspend fun createManualLogAtomic(uid: String, logId: String, date: String, counts: Map<String, Double>, snapshots: Map<String, com.tabakpp.app.data.TrackerSnapshot>, defaultUnitPrice: Double, operationId: String) { maybeFail() }
    override suspend fun updateManualLogAtomic(uid: String, logId: String, date: String, counts: Map<String, Double>, snapshots: Map<String, com.tabakpp.app.data.TrackerSnapshot>, defaultUnitPrice: Double, operationId: String) { maybeFail() }
    override suspend fun deleteManualLogAtomic(uid: String, logId: String, date: String, defaultUnitPrice: Double, operationId: String) { maybeFail() }
    override suspend fun restoreManualLogAtomic(uid: String, log: com.tabakpp.app.data.LogEntry, defaultUnitPrice: Double, operationId: String) { maybeFail() }
    // Live like the real profile listener: changing it mid-test is seen at once.
    private val financialModeFlow = MutableStateFlow("LEGACY")
    var financialMode: String
        get() = financialModeFlow.value
        set(value) { financialModeFlow.value = value }
    override fun subscribeToFinancialMode(uid: String): Flow<String> = financialModeFlow
    val adjustCounterAtomicCalls = mutableListOf<LiveCounterCall>()
    var modeReads = 0
    var modeReadFails = false
    override suspend fun getFinancialMode(uid: String): String {
        modeReads++
        if (modeReadFails) throw IllegalStateException("permission-denied")
        return financialMode
    }
    override suspend fun adjustCounterAtomic(uid: String, date: String, trackerId: String, delta: Double, snapshots: Map<String, com.tabakpp.app.data.TrackerSnapshot>, defaultUnitPrice: Double, operationId: String) { maybeFail(); adjustCounterAtomicCalls.add(LiveCounterCall(uid, trackerId, delta, date, defaultUnitPrice)) }
    override suspend fun foldLedgerIntoLifetime(uid: String, date: String) { maybeFail() }
    override suspend fun addConfig(uid: String, config: TrackerConfig) { maybeFail(); addConfigCalls.add(uid to config) }
    val updateConfigCalls = mutableListOf<Triple<String, TrackerConfig, String?>>()
    override suspend fun updateConfig(uid: String, config: TrackerConfig, trackingDate: String?, defaultUnitPrice: Double) {
        maybeFail(); updateConfigCalls.add(Triple(uid, config, trackingDate))
    }
    override suspend fun deleteConfig(uid: String, configId: String, trackingDate: String?) {
        maybeFail(); deleteConfigCalls.add(Triple(uid, configId, trackingDate))
    }
    override suspend fun reorderConfigs(uid: String, configId1: String, order1: Int, configId2: String, order2: Int) { maybeFail() }
    override suspend fun updateProfileSettings(uid: String, profile: UserProfile) {
        profileSettingsGate?.await(); maybeFail(); profileSettingsCalls.add(uid to profile)
    }
    override suspend fun ensureUserDocument(uid: String, displayName: String?) {
        ensureUserGate?.await()
    }
    var smokingUnitsMigrationCalls = 0
    override suspend fun migrateSmokingUnitsIfNeeded(uid: String) { smokingUnitsMigrationCalls++ }
    override suspend fun deleteAllUserData(uid: String) { maybeFail() }
    override suspend fun clearLocalCache() { maybeFail() }
    override suspend fun readCompleteExportSnapshot(uid: String): CompleteExportSnapshot =
        CompleteExportSnapshot(
            generatedAt = "2026-09-16T08:15:00Z",
            profile = profileFlow.value,
            configs = configsFlow.value,
            days = daysFlow.value,
            logs = logsFlow.value,
            ledgers = ledgersFlow.value,
            sourceFinancialMode = financialMode,
            consistency = exportConsistency,
        )

    var exportConsistency: com.tabakpp.app.domain.ExportConsistency? = null
}

private class FakeLocalSettings : LocalSettings {
    private val map = mutableMapOf<String, String>()
    override fun getString(key: String, defaultValue: String) = map[key] ?: defaultValue
    override fun putString(key: String, value: String) { map[key] = value }
}

private class FakeNetworkObserver(var online: Boolean = true) : NetworkObserver {
    override val isOnline: StateFlow<Boolean> = MutableStateFlow(online)
    fun goOffline() { online = false; (isOnline as MutableStateFlow).value = false }
    fun goOnline() { online = true; (isOnline as MutableStateFlow).value = true }
}

private class FakeTrustedFinancial : TrustedFinancial {
    val calls = mutableListOf<Pair<String, Map<String, Any?>>>()
    override suspend fun execute(type: String, payload: Map<String, Any?>): TrustedOperationResult {
        calls.add(type to payload)
        return TrustedOperationResult(applied = true)
    }
}

/** Deterministic clock for tracking-day tests — advance [now] to cross boundaries. */
private class FakeClock(var now: kotlinx.datetime.Instant) : kotlinx.datetime.Clock {
    override fun now(): kotlinx.datetime.Instant = now
}

// --- tests ----------------------------------------------------------------

@OptIn(ExperimentalCoroutinesApi::class)
class RegistryViewModelTest {

    private val scheduler = TestCoroutineScheduler()
    private val dispatcher = StandardTestDispatcher(scheduler)
    private val bg = CoroutineScope(dispatcher)

    @BeforeTest fun setup() { Dispatchers.setMain(dispatcher) }
    @AfterTest fun teardown() { bg.cancel(); Dispatchers.resetMain() }

    private val user = User(uid = "u1", email = "e@x.io", displayName = "N", photoUrl = null)

    private fun build(
        auth: FakeAuthRepository = FakeAuthRepository(user),
        reg: FakeRegistryRepository = FakeRegistryRepository(),
        networkObserver: FakeNetworkObserver = FakeNetworkObserver(),
        clock: FakeClock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T12:00:00Z")),
        timeZoneProvider: () -> kotlinx.datetime.TimeZone = { kotlinx.datetime.TimeZone.UTC },
        configure: RegistryViewModel.() -> Unit = {},
    ): Triple<RegistryViewModel, FakeRegistryRepository, FakeNetworkObserver> {
        val vm = RegistryViewModel(auth, reg, FakeLocalSettings(), networkObserver, clock, timeZoneProvider).apply(configure)
        scheduler.runCurrent() // let Eagerly authUser + init collectors settle (loop stays parked)
        // Settle the initial profile-sync window deterministically: with no
        // profile in the fake, the 12s sync timeout expires on virtual time and
        // loading clears — matching production, where taps are only gated
        // while the day-start setting is genuinely unknown.
        scheduler.advanceTimeBy(12_500)
        scheduler.runCurrent()
        vm.clearError() // drop the one-shot "Profile sync timed out" state for isolation
        return Triple(vm, reg, networkObserver)
    }

    @Test fun olderHistoryPagesBothLedgersAndStopsWhenBothExhaust() {
        val (vm, reg, _) = build()
        val day = DayDocument(date = "2025-01-01", status = "closed")
        val log = LogEntry(id = "old", logDate = "2025-01-01")
        reg.olderDayPage = com.tabakpp.app.domain.HistoryPage(listOf(day), com.tabakpp.app.domain.HistoryCursor(day.date, day.date), false)
        reg.olderLogPage = com.tabakpp.app.domain.HistoryPage(listOf(log), com.tabakpp.app.domain.HistoryCursor(log.logDate, log.id), false)
        val dayJob = bg.launch { vm.historyDays.collect {} }
        val logJob = bg.launch { vm.historyLogs.collect {} }
        scheduler.runCurrent()
        vm.loadOlderHistory(); scheduler.runCurrent()
        assertEquals(listOf(day), vm.historyDays.value)
        assertEquals(listOf(log), vm.historyLogs.value)
        assertFalse(vm.hasOlderHistory.value)
        assertFalse(vm.loadingOlderHistory.value)
        vm.loadOlderHistory(); scheduler.runCurrent()
        assertEquals(1, reg.olderDayCalls.size)
        assertEquals(1, reg.olderLogCalls.size)
        dayJob.cancel(); logJob.cancel()
    }

    @Test fun deletionStateStopsLocalMutations() {
        val (vm, reg, _) = build()
        val job = bg.launch { vm.userProfile.collect {} }
        reg.profileFlow.value = UserProfile(deleting = true)
        scheduler.runCurrent()
        vm.increment("cig"); vm.addTracker(TrackerConfig("new", "New", 1, 0))
        scheduler.runCurrent()
        assertTrue(reg.liveCounterCalls.isEmpty())
        assertTrue(reg.addConfigCalls.isEmpty())
        job.cancel()
    }

    @Test
    fun increment_withUser_incrementsByOne() {
        val (vm, reg, _) = build()
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.liveCounterCalls.size)
        val call = reg.liveCounterCalls.first()
        assertEquals("u1", call.uid)
        assertEquals("cig", call.trackerId)
        assertEquals(1.0, call.delta)
        assertEquals(vm.trackingDay.value, call.trackingDate) // caller decides the date at write time (item 1)
    }

    @Test
    fun increment_routesToLedger_whenOptionBEnabledAndAccountMode() {
        val (vm, reg, _) = build()
        val gw = FakeTrustedFinancial()
        vm.optionBGateway = gw
        reg.financialMode = "OPTION_B"
        scheduler.runCurrent() // the live mode listener delivers the change
        vm.optionBLedgerEnabled = true
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, gw.calls.size)
        assertEquals("COUNTER_INCREMENT", gw.calls.first().first)
        // The server has no timezone for the user: every trusted call carries the
        // device's current tracking date — for a tap, the date it was written to.
        val payload = gw.calls.first().second
        assertEquals(payload["date"], payload["currentTrackingDate"])
        assertEquals(vm.trackingDay.value, payload["currentTrackingDate"])
        assertEquals("UTC", payload["timeZone"])
        assertTrue(reg.liveCounterCalls.isEmpty())
    }

    @Test
    fun increment_stampsStoredProfileTimeZoneInTrustedPayload() {
        val (vm, reg, _) = build()
        val gw = FakeTrustedFinancial()
        vm.optionBGateway = gw
        reg.financialMode = "OPTION_B"
        reg.profileFlow.value = UserProfile(timeZone = "Europe/Berlin", dayStartHour = 6)
        scheduler.runCurrent()
        vm.optionBLedgerEnabled = true
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, gw.calls.size)
        val payload = gw.calls.first().second
        assertEquals("Europe/Berlin", payload["timeZone"])
    }

    @Test
    fun increment_staysLegacy_whenFlagOffEvenForOptionBAccount() {
        val (vm, reg, _) = build()
        val gw = FakeTrustedFinancial()
        vm.optionBGateway = gw
        reg.financialMode = "OPTION_B"
        vm.optionBLedgerEnabled = false
        vm.increment("cig")
        scheduler.runCurrent()
        assertTrue(gw.calls.isEmpty())
        assertEquals(1, reg.liveCounterCalls.size)
    }

    @Test
    fun increment_staysLegacy_whenFlagOnButLegacyAccount() {
        val (vm, reg, _) = build()
        val gw = FakeTrustedFinancial()
        vm.optionBGateway = gw
        reg.financialMode = "LEGACY"
        vm.optionBLedgerEnabled = true
        vm.increment("cig")
        scheduler.runCurrent()
        assertTrue(gw.calls.isEmpty())
        assertEquals(1, reg.liveCounterCalls.size)
    }

    private fun optionBReg(mode: String = "OPTION_B") = FakeRegistryRepository().apply { financialMode = mode }

    @Test
    fun optionB_routesEveryFinancialMutation_throughTheTrustedGateway() {
        val gw = FakeTrustedFinancial()
        val (vm, reg, _) = build(reg = optionBReg()) { optionBGateway = gw; optionBLedgerEnabled = true }
        reg.logDates["L1"] = "2026-10-01"

        vm.endDay()
        scheduler.runCurrent()
        vm.deleteTracker("cig")
        scheduler.runCurrent()
        vm.updateLog("L1", mapOf("cig" to 2.0))
        scheduler.runCurrent()
        vm.updateDayRecord("2026-10-02", mapOf("cig" to 3.0))
        scheduler.runCurrent()

        val byType = gw.calls.associate { it.first to it.second }
        val today = vm.trackingDay.value
        assertEquals("close_$today", byType["DAY_CLOSE"]?.get("operationId"))
        assertEquals(today, byType["TRACKER_DELETE"]?.get("date"))
        assertEquals("cig", byType["TRACKER_DELETE"]?.get("trackerId"))
        assertEquals("2026-10-01", byType["MANUAL_UPDATE"]?.get("date"), "the log's own date, looked up when not loaded")
        assertEquals("2026-10-02", byType["HISTORICAL_DAY_UPDATE"]?.get("date"))
        // No direct (rules-denied) financial write was attempted.
        assertTrue(reg.closeDayCalls.isEmpty())
        assertTrue(reg.deleteConfigCalls.isEmpty())
        assertTrue(reg.updateHistoricalLogCalls.isEmpty())
        assertTrue(reg.updateHistoricalDayCalls.isEmpty())
        assertNull(vm.error.value)
    }

    @Test
    fun optionB_updateLog_withUnknownLog_failsWithoutWriting() {
        val gw = FakeTrustedFinancial()
        val (vm, reg, _) = build(reg = optionBReg()) { optionBGateway = gw; optionBLedgerEnabled = true }
        vm.updateLog("missing", mapOf("cig" to 2.0))
        scheduler.runCurrent()
        assertTrue(gw.calls.none { it.first == "MANUAL_UPDATE" })
        assertTrue(reg.updateHistoricalLogCalls.isEmpty())
        assertNotNull(vm.error.value)
    }

    @Test
    fun optionB_reconcile_closesEachStaleDayThroughTheTrustedGateway() {
        val gw = FakeTrustedFinancial()
        val reg = optionBReg().apply { staleDays = listOf("2026-10-01", "2026-10-02") }
        build(reg = reg) { optionBGateway = gw; optionBLedgerEnabled = true }
        val closes = gw.calls.filter { it.first == "DAY_CLOSE" }.map { it.second["operationId"] }
        assertEquals(listOf("close_2026-10-01", "close_2026-10-02"), closes)
        assertTrue(reg.reconcileCalls.isEmpty(), "no direct (rules-denied) close")
    }

    @Test
    fun legacy_reconcile_staysOnTheRepository() {
        val gw = FakeTrustedFinancial()
        val (_, reg, _) = build { optionBGateway = gw; optionBLedgerEnabled = true }
        assertTrue(reg.reconcileCalls.isNotEmpty())
        assertTrue(gw.calls.isEmpty())
    }

    @Test
    fun routing_followsALiveModeChange_withoutAReadPerMutation() {
        val gw = FakeTrustedFinancial()
        val (vm, reg, _) = build { optionBGateway = gw; optionBLedgerEnabled = true }
        reg.modeReads = 0

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.liveCounterCalls.size, "LEGACY: direct write")

        reg.financialMode = "OPTION_B" // an operator migrates the account
        scheduler.runCurrent()
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals("COUNTER_INCREMENT", gw.calls.single().first, "OPTION_B: trusted call")
        assertEquals(1, reg.liveCounterCalls.size)
        assertEquals(0, reg.modeReads, "the live mode answers routing; no read per mutation")
    }

    @Test
    fun lockedAccount_skipsTheFinancialLegacyMigrations() {
        for (mode in listOf("MIGRATING", "OPTION_B")) {
            val (_, reg, _) = build(reg = optionBReg(mode))
            assertEquals(0, reg.smokingUnitsMigrationCalls, mode)
            assertEquals(0, reg.legacyMigrationCalls, mode)
        }
        val (_, legacy, _) = build()
        assertEquals(1, legacy.smokingUnitsMigrationCalls)
        assertEquals(1, legacy.legacyMigrationCalls)
    }

    @Test
    fun increment_withoutUser_isNoop() {
        val (vm, reg, _) = build(auth = FakeAuthRepository(null))
        vm.increment("cig")
        scheduler.runCurrent()
        assertTrue(reg.liveCounterCalls.isEmpty())
    }

    @Test
    fun decrement_atZero_isNoop() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()
        vm.decrement("cig")
        scheduler.runCurrent()
        assertTrue(reg.liveCounterCalls.isEmpty())
    }

    @Test
    fun decrement_aboveZero_decrementsByOne() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 3.0))
        scheduler.runCurrent()
        vm.decrement("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.liveCounterCalls.size)
        assertEquals(-1.0, reg.liveCounterCalls.first().delta)
    }

    @Test
    fun endDay_togglesEndingDayAndCallsCloseDay() {
        val (vm, reg, _) = build()
        val gate = CompletableDeferred<Unit>()
        reg.closeDayGate = gate

        assertFalse(vm.endingDay.value)
        vm.endDay()
        scheduler.runCurrent()
        assertTrue(vm.endingDay.value) // in flight, blocked on the gate

        gate.complete(Unit)
        scheduler.runCurrent()
        assertFalse(vm.endingDay.value) // reset in finally
        assertEquals(1, reg.closeDayCalls.size)
        assertEquals("u1", reg.closeDayCalls.first().first)
    }

    @Test
    fun endDay_repositoryError_setsErrorAndResetsEndingDay() {
        val (vm, reg, _) = build()
        reg.failWith = RuntimeException("boom")
        vm.endDay()
        scheduler.runCurrent()
        assertNotNull(vm.error.value)
        assertFalse(vm.endingDay.value)
    }

    @Test
    fun increment_repositoryError_setsError() {
        val (vm, reg, _) = build()
        reg.failWith = RuntimeException("boom")
        vm.increment("cig")
        scheduler.runCurrent()
        assertNotNull(vm.error.value)
    }

    @Test
    fun addTracker_blankName_isNoop() {
        val (vm, reg, _) = build()
        vm.addTracker(TrackerConfig(id = "", name = "   ", limit = 5, order = 0))
        scheduler.runCurrent()
        assertTrue(reg.addConfigCalls.isEmpty())
    }

    @Test
    fun addTracker_validName_sanitizesAndAssignsNextOrder() {
        val (vm, reg, _) = build()
        bg.launch { vm.configs.collect {} } // subscribe so configs.value reflects the fake
        reg.configsFlow.value = listOf(
            TrackerConfig(id = "a", name = "A", limit = 10, order = 0),
            TrackerConfig(id = "b", name = "B", limit = 10, order = 2),
        )
        scheduler.runCurrent()

        vm.addTracker(TrackerConfig(id = "", name = "Cigarettes", limit = 99_999, order = 0))
        scheduler.runCurrent()

        assertEquals(1, reg.addConfigCalls.size)
        val added = reg.addConfigCalls.first().second
        assertEquals("Cigarettes", added.name)
        assertEquals(3, added.order)      // maxOf(0, 2) + 1
        assertEquals(10_000, added.limit) // coerced into [0, 10000]
    }

    @Test
    fun addTracker_coercesBaselineIntoBounds() {
        val (vm, reg, _) = build()
        vm.addTracker(TrackerConfig(id = "", name = "Cig", limit = 10, order = 0, baseline = 99_999))
        scheduler.runCurrent()
        assertEquals(10_000, reg.addConfigCalls.first().second.baseline)
    }

    @Test
    fun clearError_resetsError() {
        val (vm, reg, _) = build()
        reg.failWith = RuntimeException("boom")
        vm.increment("cig")
        scheduler.runCurrent()
        assertNotNull(vm.error.value)
        vm.clearError()
        assertEquals(null, vm.error.value)
    }

    @Test
    fun increment_bumpsActiveCountsOptimisticallyBeforeWriteSettles() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 2.0))
        scheduler.runCurrent() // overlay follows the server: cig = 2
        reg.liveCounterGate = CompletableDeferred() // keep the write in flight

        vm.increment("cig")
        // the bump is synchronous — visible before the repo call (or runCurrent) settles
        assertEquals(3.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun increment_rollsBackOptimisticBumpOnFailure() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 2.0))
        scheduler.runCurrent()
        reg.failWith = RuntimeException("denied")

        vm.increment("cig")
        assertEquals(3.0, vm.activeCounts.value["cig"]) // optimistic
        scheduler.runCurrent()
        assertEquals(2.0, vm.activeCounts.value["cig"]) // rolled back after the write fails
        assertNotNull(vm.error.value)
    }

    @Test
    fun serverSnapshot_whileWriteInFlight_mergesWithPendingDelta() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 2.0))
        scheduler.runCurrent()
        reg.liveCounterGate = CompletableDeferred()

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(3.0, vm.activeCounts.value["cig"]) // server 2 + pending 1

        // A higher mid-flight snapshot merges with the still-pending tap.
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 9.0))
        scheduler.runCurrent()
        assertEquals(10.0, vm.activeCounts.value["cig"]) // server 9 + pending 1

        reg.liveCounterGate!!.complete(Unit)
        scheduler.runCurrent()
        // Write folded into baseline; pending cleared → follow server (or local fold).
        assertEquals(10.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun burstTaps_doNotSnapBackOnStaleServerSnapshot() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 2.0))
        scheduler.runCurrent()
        reg.liveCounterGate = CompletableDeferred()

        vm.increment("cig")
        vm.increment("cig")
        assertEquals(4.0, vm.activeCounts.value["cig"])

        // Stale echo of the pre-burst value must not rewind the overlay.
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 2.0))
        scheduler.runCurrent()
        assertEquals(4.0, vm.activeCounts.value["cig"])

        reg.liveCounterGate!!.complete(Unit)
        scheduler.runCurrent()
        // Both writes folded locally: baseline 4, pending 0.
        assertEquals(4.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun deleteTracker_passesCurrentTrackingDateForLiveCleanup() {
        val (vm, reg, _) = build()
        vm.deleteTracker("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.deleteConfigCalls.size)
        val (uid, id, date) = reg.deleteConfigCalls.first()
        assertEquals("u1", uid)
        assertEquals("cig", id)
        assertEquals(vm.trackingDay.value, date)
    }

    @Test
    fun updateAvatar_delegatesToRepository() {
        val (vm, reg, _) = build()
        vm.updateAvatar("data:new")
        scheduler.runCurrent()
        assertEquals(listOf<Pair<String, String?>>("u1" to "data:new"), reg.updateAvatarCalls)
    }

    @Test
    fun avatar_reflectsProfileExtraFlow_notTheProfileDocument() {
        val (vm, reg, _) = build()
        reg.avatarFlow.value = ProfileExtra(avatar = "data:x")
        bg.launch { vm.avatar.collect {} }
        scheduler.runCurrent()
        assertEquals("data:x", vm.avatar.value)
    }

    @Test
    fun updateDayRecord_delegatesToUpdateHistoricalDay() {
        val (vm, reg, _) = build()
        vm.updateDayRecord("2026-07-10", mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(1, reg.updateHistoricalDayCalls.size)
        assertEquals(Triple("u1", "2026-07-10", mapOf("cig" to 5.0)), reg.updateHistoricalDayCalls.first())
    }

    @Test
    fun updateProfile_chainsOffLastSubmitted_soRapidEditsDoNotClobber() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(name = "Alice", accent = "#FF5F5F")
        scheduler.runCurrent()
        reg.profileSettingsGate = CompletableDeferred()

        vm.updateProfile { it.copy(accent = "#111111") }
        scheduler.runCurrent()
        assertEquals(0, reg.profileSettingsCalls.size) // parked on the gate

        // Second edit while the first write is in flight must chain from the
        // pending submitted profile (accent already #111111), not the stale server snap.
        vm.updateProfile { it.copy(name = "Bob") }
        scheduler.runCurrent()
        assertEquals(0, reg.profileSettingsCalls.size)

        reg.profileSettingsGate!!.complete(Unit)
        scheduler.runCurrent()

        assertEquals(2, reg.profileSettingsCalls.size)
        assertEquals("#111111", reg.profileSettingsCalls[0].second.accent)
        assertEquals("Alice", reg.profileSettingsCalls[0].second.name)
        assertEquals("#111111", reg.profileSettingsCalls[1].second.accent)
        assertEquals("Bob", reg.profileSettingsCalls[1].second.name)
    }

    @Test
    fun updateProfile_withNullProfile_isNoop() {
        val (vm, reg, _) = build()
        // profileFlow stays null — must not seed UserProfile() defaults
        vm.updateProfile { it.copy(accent = "#000000") }
        scheduler.runCurrent()
        assertTrue(reg.profileSettingsCalls.isEmpty())
    }

    @Test
    fun scenarioA_snapshotArrivesBeforeMutationCompletes_doesNotDoubleCount() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // In-flight mutation gate
        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate

        vm.increment("cig")
        scheduler.runCurrent()
        // Optimistic display shows 6.0
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Snapshot arrives with 6.0 BEFORE mutation completes
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 6.0))
        scheduler.runCurrent()
        // MUST NOT double-count to 7.0!
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Mutation completes
        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun scenarioB_mutationCompletesBeforeSnapshot_doesNotDownwardFlicker() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Mutation resolves while server snapshot is still 5.0
        gate.complete(Unit)
        scheduler.runCurrent()
        // MUST NOT flicker down to 5.0!
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Snapshot arrives with 6.0
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 6.0))
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun scenarioC_twoFastIncrementsBeforeAcknowledgement() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])

        // Snapshot 1 arrives
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 6.0))
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])

        // Snapshot 2 arrives
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 7.0))
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])

        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun scenarioD_overlappingIncrementAndDecrement() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        vm.decrement("cig")
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun scenarioH_mutationFailureCleanlyRollsBack() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()

        reg.failWith = Exception("Mutation denied")
        vm.increment("cig")
        scheduler.runCurrent()

        // Rolled back to 5.0
        assertEquals(5.0, vm.activeCounts.value["cig"])
        assertNotNull(vm.error.value)
    }

    // --- item 30: transaction offline guard ---

    @Test
    fun increment_knownOffline_doesNotCreatePendingOpAndShowsOfflineError() {
        val (vm, reg, net) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        net.goOffline()
        vm.increment("cig") // should be blocked
        scheduler.runCurrent()

        assertTrue(reg.liveCounterCalls.isEmpty())
        assertNotNull(vm.error.value)
        assertTrue(vm.error.value!!.contains("internet"))
    }

    @Test
    fun decrement_knownOffline_doesNotMoveCountAndShowsOfflineError() {
        val (vm, reg, net) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()

        net.goOffline()
        vm.decrement("cig")
        scheduler.runCurrent()

        assertTrue(reg.liveCounterCalls.isEmpty())
        assertNotNull(vm.error.value)
        assertTrue(vm.error.value!!.contains("internet"))
    }

    @Test
    fun reportedOnline_transactionFailure_rollsBackOptimisticCountAndShowsRollbackError() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()

        reg.failWith = RuntimeException("denied") // no matching mapper code → fallback
        vm.increment("cig")
        scheduler.runCurrent()

        // Optimistic bump then rollback
        assertEquals(5.0, vm.activeCounts.value["cig"])
        assertNotNull(vm.error.value)
        assertTrue(vm.error.value!!.contains("was restored"))
    }

    @Test
    fun rapidOps_mixedSuccessFailure_successPreserved() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        // op1: success
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1.0, vm.activeCounts.value["cig"])

        // op2: failure
        reg.failWith = RuntimeException("denied")
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1.0, vm.activeCounts.value["cig"]) // rolled back

        // op3: success
        reg.failWith = null
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(2.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun successfulIncrementalTransaction_noFalseErrorFromDelayedListener() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()
        assertEquals(0.0, vm.activeCounts.value["cig"])

        vm.increment("cig")
        scheduler.runCurrent()
        // Write succeeds; listener delay must not surface an error.
        assertEquals(1.0, vm.activeCounts.value["cig"])
        assertNull(vm.error.value)
    }

    // --- item 31: Undo failure handling ---

    @Test
    fun undoneIncrement_undoFails_countRemains() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        // Increment succeeds
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1.0, vm.activeCounts.value["cig"])

        // Undo = decrement; make it fail
        reg.failWith = RuntimeException("denied") // no matching mapper code → fallback
        vm.undoIncrement("cig")
        scheduler.runCurrent()

        // Original increment remains, error shown
        assertEquals(1.0, vm.activeCounts.value["cig"])
        assertNotNull(vm.error.value)
        assertTrue(vm.error.value!!.contains("was restored"))
    }

    // --- item 32: end-day success/failure distinction ---

    @Test
    fun endDay_knownOffline_dialogStaysOpen_errorShown() {
        val (vm, reg, net) = build()
        val gate = CompletableDeferred<Unit>()
        reg.closeDayGate = gate

        net.goOffline()
        vm.endDay()
        scheduler.runCurrent()

        // closeDay must NOT be called while offline
        assertTrue(reg.closeDayCalls.isEmpty())
        assertNotNull(vm.error.value)
        assertTrue(vm.error.value!!.contains("internet"))
        assertFalse(vm.endingDay.value) // never started
    }

    @Test
    fun endDay_backendFailure_dialogStaysOpen_spinnerClears() {
        val (vm, reg, net) = build()
        val gate = CompletableDeferred<Unit>()
        reg.closeDayGate = gate
        reg.failWith = RuntimeException("boom")

        vm.endDay()
        scheduler.runCurrent()
        assertTrue(vm.endingDay.value) // spinner showing

        gate.complete(Unit)
        scheduler.runCurrent()

        assertFalse(vm.endingDay.value) // spinner cleared
        assertNotNull(vm.error.value)
        assertTrue(reg.closeDayCalls.isEmpty()) // repo threw, no call recorded
    }

    @Test
    fun endDay_success_emitsSuccessAndCloses() {
        val (vm, reg, _) = build()
        val gate = CompletableDeferred<Unit>()
        reg.closeDayGate = gate

        vm.endDay()
        scheduler.runCurrent()
        assertTrue(vm.endingDay.value)

        val results = mutableListOf<Boolean>()
        bg.launch { vm.endDayResult.collect { results.add(it) } }
        scheduler.runCurrent()

        gate.complete(Unit)
        scheduler.runCurrent()

        assertFalse(vm.endingDay.value)
        assertEquals(1, reg.closeDayCalls.size)
        assertTrue(results.any { it }) // emitted true (success)
    }

    // --- R-02: plain writes also require online (memory-only cache loses queued writes) ---

    @Test
    fun addTracker_offline_isRefusedSoTheSheetStaysOpen() {
        val (vm, reg, net) = build()
        net.goOffline()
        assertFalse(vm.addTracker(TrackerConfig(id = "", name = "Cigarettes", limit = 10, order = 0)))
        scheduler.runCurrent()
        assertTrue(reg.addConfigCalls.isEmpty())
        assertEquals("Connect to the internet to add a tracker.", vm.error.value)
    }

    @Test
    fun updateProfile_offline_isRefusedAndDoesNotBlockLaterSaves() {
        val (vm, reg, net) = build()
        reg.profileFlow.value = UserProfile(name = "Alice", accent = "#FF5F5F")
        scheduler.runCurrent()
        net.goOffline()
        vm.updateProfile { it.copy(accent = "#111111") }
        scheduler.runCurrent()
        assertTrue(reg.profileSettingsCalls.isEmpty())
        assertEquals("Connect to the internet to change your settings.", vm.error.value)

        net.goOnline()
        vm.updateProfile { it.copy(name = "Bob") }
        scheduler.runCurrent()
        assertEquals("Bob", reg.profileSettingsCalls.single().second.name)
        assertEquals("#FF5F5F", reg.profileSettingsCalls.single().second.accent, "refused edit must not leak into a later save")
    }

    @Test
    fun updateAvatar_offline_isRefused() {
        val (vm, reg, net) = build()
        net.goOffline()
        vm.updateAvatar("data:new")
        scheduler.runCurrent()
        assertTrue(reg.updateAvatarCalls.isEmpty())
        assertEquals("Connect to the internet to change your photo.", vm.error.value)
    }

    @Test
    fun updateDisplayName_offline_isRefused() {
        val auth = FakeAuthRepository(user)
        val (vm, _, net) = build(auth = auth)
        net.goOffline()
        vm.updateDisplayName("Bob")
        scheduler.runCurrent()
        assertTrue(auth.displayNameUpdates.isEmpty())
        assertEquals("Connect to the internet to change your settings.", vm.error.value)
    }

    @Test
    fun updateTracker_passesCurrentTrackingDateForSnapshotRestamp() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 1.0), rev = 1)
        scheduler.runCurrent()
        vm.updateTracker(TrackerConfig(id = "cig", name = "Cigarettes", limit = 20, order = 0, pricePerUnit = 2.0))
        scheduler.runCurrent()
        assertEquals(1, reg.updateConfigCalls.size)
        assertEquals(vm.trackingDay.value, reg.updateConfigCalls.first().third, "DOM-02: restamp target day")
        assertEquals(20, reg.updateConfigCalls.first().second.limit)
    }

    @Test
    fun updateTracker_optionB_skipsDayRestampSoConfigEditSucceeds() {
        val reg = FakeRegistryRepository().apply { financialMode = "OPTION_B" }
        val (vm, _, _) = build(reg = reg)
        vm.updateTracker(TrackerConfig(id = "cig", name = "Cigarettes", limit = 20, order = 0, pricePerUnit = 2.0))
        scheduler.runCurrent()
        assertEquals(1, reg.updateConfigCalls.size)
        assertNull(reg.updateConfigCalls[0].third, "OPTION_B tracker edit must not write days (rules lock financial state)")
    }

    @Test
    fun updateTracker_offline_failsWithNetworkCopyAndNoWrite() {
        val (vm, reg, net) = build()
        net.goOffline()
        vm.updateTracker(TrackerConfig(id = "cig", name = "Cigarettes", limit = 20, order = 0))
        scheduler.runCurrent()
        assertTrue(reg.updateConfigCalls.isEmpty())
        assertEquals("Connect to the internet to update this tracker.", vm.error.value)
    }

    // --- Counter write serialization (rapid taps cannot fire concurrent transactions) --

    @Test
    fun rapidIncrements_withGate_serializeWritesInOrder() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        // First increment stays in flight (gate not yet completed)
        reg.liveCounterGate = CompletableDeferred()
        vm.increment("cig")
        scheduler.runCurrent()
        // First increment is in flight (blocked on gate) — call not yet recorded
        assertEquals(0, reg.liveCounterCalls.size)
        assertEquals(1.0, vm.activeCounts.value["cig"]) // optimistic

        // Second increment is called while the first write is still pending.
        // Because counterWriteMutex serializes writes, the second write
        // coroutine cannot start until the first completes.
        vm.increment("cig")
        scheduler.runCurrent()
        // Second write is queued behind mutex — still not recorded
        assertEquals(0, reg.liveCounterCalls.size)
        assertEquals(2.0, vm.activeCounts.value["cig"]) // both pending optimistically

        reg.liveCounterGate!!.complete(Unit)
        scheduler.runCurrent()
        // Both increments completed: first released the mutex, second acquired it
        assertEquals(2, reg.liveCounterCalls.size)
        assertEquals(2.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun endDay_waitsForPendingWritesBeforeClosing() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        // Start an increment that stays in flight
        reg.liveCounterGate = CompletableDeferred()
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1.0, vm.activeCounts.value["cig"]) // optimistic

        // Start endDay while the increment is still in flight
        val closeDayGate = CompletableDeferred<Unit>()
        reg.closeDayGate = closeDayGate
        vm.endDay()
        scheduler.runCurrent()

        // closeDay must NOT have been called yet — it's blocked on the counterWriteMutex
        // held by the in-flight increment
        assertTrue(vm.endingDay.value) // end-day spinner is showing (waiting for lock)
        assertEquals(0, reg.closeDayCalls.size)

        // Complete the increment — this releases the mutex, allowing endDay
        // to acquire it and call closeDay
        reg.liveCounterGate!!.complete(Unit)
        scheduler.runCurrent()

        // closeDay is now in flight (suspended on its gate)
        assertEquals(0, reg.closeDayCalls.size) // not yet recorded — gate not completed
        assertTrue(vm.endingDay.value)

        // Complete closeDay
        closeDayGate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(1, reg.closeDayCalls.size)
        assertFalse(vm.endingDay.value)
    }

    // --- L-01: optimistic ops acknowledge by the day document rev ----------

    @Test
    fun decrementWithConcurrentExternalIncrement_settlesOnServerValue() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 3)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 4 // our write is rev 5
        vm.decrement("cig")
        scheduler.runCurrent()
        assertEquals(4.0, vm.activeCounts.value["cig"])

        // Another device increments 5 -> 6 at rev 4 while our write is in flight.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 6.0), rev = 4)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        gate.complete(Unit)
        scheduler.runCurrent()
        // Committed rev 5 not observed yet: overlay still adds our pending -1.
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // Our write (6 -> 5 at rev 5) is observed: the op is acknowledged and
        // no longer subtracted from future snapshots.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 5)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun incrementWithConcurrentExternalDecrement_settlesOnServerValue() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 3)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 4 // our write is rev 5
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Another device decrements 5 -> 4 at rev 4.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 4.0), rev = 4)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // Our write (4 -> 5 at rev 5) is observed: overlay must not add +1 again.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 5)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun twoRapidIncrementsCoalescedIntoOneSnapshot_showTheServerValue() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 3)
        scheduler.runCurrent()
        reg.liveCounterRev = 3 // two serialized writes -> rev 4 and rev 5

        vm.increment("cig")
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])

        // The listener coalesces both commits into the final rev-5 snapshot.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 7.0), rev = 5)
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun twoRapidDecrementsCoalescedIntoOneSnapshot_showTheServerValue() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 3)
        scheduler.runCurrent()
        reg.liveCounterRev = 3 // rev 4 and rev 5

        vm.decrement("cig")
        vm.decrement("cig")
        scheduler.runCurrent()
        assertEquals(3.0, vm.activeCounts.value["cig"])

        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 3.0), rev = 5)
        scheduler.runCurrent()
        assertEquals(3.0, vm.activeCounts.value["cig"])
    }

    // --- Phase 2: legacy full-replace revision reset (Android v1.0.6/v1.0.7) ---

    // --- IR-01: snapshot metadata gating (real SDK: pending + metadata-only confirmation) ---

    @Test
    fun pendingLocalSnapshot_isIgnoredUntilServerConfirmation_metadataOnly() {
        val reg = FakeRegistryRepository()
        val date0 = "2026-06-01" // FakeClock 2026-06-01T12:00Z, dayStartHour default 6
        reg.daySnapshotFlow = MutableStateFlow(
            DaySnapshot(DayDocument(date = date0, counts = mapOf("cig" to 5.0), rev = 10), fromCache = false, hasPendingWrites = false)
        )
        val (vm, _, _) = build(reg = reg)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10 // committed rev 11
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Local pending snapshot contains the write but is NOT server-confirmed.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 6.0), rev = 11), fromCache = false, hasPendingWrites = true
        )
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
        // Still ignored for baseline: a pending 99 must not replace server counts.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 99.0), rev = 12), fromCache = false, hasPendingWrites = true
        )
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Metadata-only server confirmation (same rev 11/count 6, pending=false).
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 6.0), rev = 11), fromCache = false, hasPendingWrites = false
        )
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
        // Op is acknowledged: a later remote snapshot is not double-counted.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 7.0), rev = 12), fromCache = false, hasPendingWrites = false
        )
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun cachedSnapshot_doesNotAckOrReplaceBaseline() {
        val reg = FakeRegistryRepository()
        val date0 = "2026-06-01"
        reg.daySnapshotFlow = MutableStateFlow(
            DaySnapshot(DayDocument(date = date0, counts = mapOf("cig" to 5.0), rev = 10), fromCache = false, hasPendingWrites = false)
        )
        val (vm, _, _) = build(reg = reg)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10
        vm.increment("cig")
        scheduler.runCurrent()
        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Cached snapshot with the committed rev: must not be treated as server.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 6.0), rev = 11), fromCache = true, hasPendingWrites = false
        )
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
        // A stale cached count must not replace the server baseline.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 99.0), rev = 99), fromCache = true, hasPendingWrites = false
        )
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Server-confirmed snapshot acks; subsequent remote change is not double-counted.
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 6.0), rev = 11), fromCache = false, hasPendingWrites = false
        )
        scheduler.runCurrent()
        reg.daySnapshotFlow!!.value = DaySnapshot(
            DayDocument(date = date0, counts = mapOf("cig" to 7.0), rev = 12), fromCache = false, hasPendingWrites = false
        )
        scheduler.runCurrent()
        assertEquals(7.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun legacyResetAfterCommit_dropsSettledOpInsteadOfLeavingItStuck() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 10)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10 // committed rev 11
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"]) // awaiting rev-11 snapshot

        // Legacy v1.0.6/7 full replace removes rev.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // New client initializes rev=1 and is acknowledged normally.
        reg.liveCounterRev = 0 // next write returns 1
        vm.increment("cig")
        scheduler.runCurrent()
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 6.0), rev = 1)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun resetObservedWhileInFlight_acksOnSettlement() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 10)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        // Legacy reset lands while our op is in flight (rev 10 -> absent).
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"]) // still optimistic while in flight

        gate.complete(Unit)
        scheduler.runCurrent()
        // The old-epoch commit must not stay in the overlay.
        assertEquals(5.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun unseenRevReset_isReleasedByBoundedGraceTimer() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 10)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10 // commit rev 11; no rev-11 snapshot ever arrives
        vm.increment("cig")
        scheduler.runCurrent()
        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])

        scheduler.advanceTimeBy(COUNTER_ACK_GRACE_MS + 100)
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // A late legacy snapshot must not resurrect the dropped op.
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun revReuseAfterReset_doesNotDoubleCountOrDeadlock() {
        val (vm, reg, _) = build()
        val date = vm.trackingDay.value
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0), rev = 10)
        scheduler.runCurrent()

        val gate = CompletableDeferred<Unit>()
        reg.liveCounterGate = gate
        reg.liveCounterRev = 10
        vm.increment("cig")
        scheduler.runCurrent()
        gate.complete(Unit)
        scheduler.runCurrent()

        // Legacy reset drops rev (op 1 acknowledged/superseded).
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 5.0))
        scheduler.runCurrent()
        assertEquals(5.0, vm.activeCounts.value["cig"])

        // New epoch rev starts at 1; old op must not return.
        reg.liveCounterRev = 0
        vm.increment("cig")
        scheduler.runCurrent()
        reg.dayFlow.value = DayDocument(date = date, counts = mapOf("cig" to 6.0), rev = 1)
        scheduler.runCurrent()
        assertEquals(6.0, vm.activeCounts.value["cig"])
    }

    @Test
    fun concurrentIncrementAndEndDay_doitNotDoubleCount() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 3.0))
        scheduler.runCurrent()
        assertEquals(3.0, vm.activeCounts.value["cig"])

        reg.liveCounterGate = CompletableDeferred()
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(4.0, vm.activeCounts.value["cig"]) // optimistic

        // Trigger endDay while increment is in flight
        vm.endDay()
        scheduler.runCurrent()

        // Increment write completes
        reg.liveCounterGate!!.complete(Unit)
        scheduler.runCurrent()
        // closeDay should have been called (after mutex released)
        assertEquals(1, reg.closeDayCalls.size)

        // Server confirms the increment
        reg.dayFlow.value = DayDocument(date = vm.trackingDay.value, counts = mapOf("cig" to 4.0))
        scheduler.runCurrent()
        assertEquals(4.0, vm.activeCounts.value["cig"])
        assertNull(vm.error.value)
    }

    @Test
    fun metrics_and_canonical_useTheLedger_whenOptionB() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "OPTION_B"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = vm.trackingDay.value,
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
            eligible = true,
        ))
        val metrics = mutableListOf<SmokingCalculator.GlobalMetrics?>()
        val canon = mutableListOf<RegistryViewModel.CanonicalFinancials?>()
        val j1 = bg.launch { vm.metrics.collect { metrics.add(it) } }
        val j2 = bg.launch { vm.canonical.collect { canon.add(it) } }
        scheduler.runCurrent()
        assertEquals(FinancialSource.OPTION_B_CANONICAL, canon.last()!!.today.source)
        assertEquals(6.0, canon.last()!!.today.canonical!!.spent, 0.001)
        assertEquals(4.0, canon.last()!!.totals.saved, 0.001)
        assertEquals(6.0, metrics.last()!!.spentToday, 0.001)
        assertEquals(4.0, metrics.last()!!.saved, 0.001)
        assertEquals(9.0, metrics.last()!!.baselineSavedToday, 0.001)
        j1.cancel(); j2.cancel()
    }

    @Test
    fun canonical_isNull_andMetricsStayLegacy_forLegacyAccount() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(unitPrice = 1.0, lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "LEGACY"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = vm.trackingDay.value,
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
        ))
        val canon = mutableListOf<RegistryViewModel.CanonicalFinancials?>()
        val j = bg.launch { vm.canonical.collect { canon.add(it) } }
        scheduler.runCurrent()
        kotlin.test.assertNull(canon.last())
        j.cancel()
    }

    @Test
    fun canonical_marksMissingLedgerUnavailable_whenOptionB() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "OPTION_B"
        reg.logsFlow.value = listOf(LogEntry(id = "A", logDate = vm.trackingDay.value, counts = mapOf("cig" to 1.0), origin = "MANUAL_ENTRY"))
        reg.ledgersFlow.value = emptyList()
        val canon = mutableListOf<RegistryViewModel.CanonicalFinancials?>()
        val j = bg.launch { vm.canonical.collect { canon.add(it) } }
        scheduler.runCurrent()
        assertEquals(FinancialSource.MISSING_CANONICAL_LEDGER, canon.last()!!.today.source)
        kotlin.test.assertFalse(canon.last()!!.today.available)
        kotlin.test.assertFalse(canon.last()!!.totals.complete)
        j.cancel()
    }

    // F-06: the export threads the account's mode and ledgers into the JSON.
    @Test
    fun exportJson_includesDailyFinancials_forOptionB() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "OPTION_B"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = "2026-10-01",
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
        ))
        vm.exportData(com.tabakpp.app.domain.ExportFormat.JSON)
        scheduler.runCurrent()
        val ready = vm.exportState.value as com.tabakpp.app.domain.ExportState.Ready
        assertTrue(ready.content.contains("\"dailyFinancials\""), ready.content)
        assertTrue(ready.content.contains("\"OPTION_B_CANONICAL_SOURCE\""))
    }

    // F-06 (Android parity): an export that never settled is delivered with a warning.
    @Test
    fun export_carriesStabilityToTheUi() {
        val (vm, reg, _) = build()
        fun export(): com.tabakpp.app.domain.ExportState.Ready {
            vm.exportData(com.tabakpp.app.domain.ExportFormat.CSV)
            scheduler.runCurrent()
            return vm.exportState.value as com.tabakpp.app.domain.ExportState.Ready
        }
        reg.exportConsistency = com.tabakpp.app.domain.ExportConsistency(stable = false, attempts = 3)
        val unstable = export()
        assertTrue(unstable.content.startsWith("date,source"))
        assertTrue(unstable.inconsistencyWarning!!.contains("changed while exporting"))

        reg.exportConsistency = com.tabakpp.app.domain.ExportConsistency(stable = true, attempts = 2)
        assertEquals(null, export().inconsistencyWarning)
    }

    // A-1: a failed mode read must not silently become LEGACY money.
    @Test
    fun unreadableFinancialMode_marksTodayUnavailable_notLegacy() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(unitPrice = 1.0, lifetimeAggregates = LifetimeAggregates(saved = 3.0, wasted = 0.0, smokingUnits = 0.0, baselineSaved = 5.0))
        reg.modeReadFails = true
        reg.logsFlow.value = listOf(LogEntry(id = "A", logDate = vm.trackingDay.value, counts = mapOf("cig" to 1.0), origin = "MANUAL_ENTRY"))
        val metrics = mutableListOf<SmokingCalculator.GlobalMetrics?>()
        val canon = mutableListOf<RegistryViewModel.CanonicalFinancials?>()
        val j1 = bg.launch { vm.metrics.collect { metrics.add(it) } }
        val j2 = bg.launch { vm.canonical.collect { canon.add(it) } }
        val j3 = bg.launch { vm.financialMode.collect {} }
        scheduler.runCurrent()
        assertEquals(UNKNOWN_FINANCIAL_MODE, vm.financialMode.value)
        assertEquals(FinancialSource.MISSING_CANONICAL_LEDGER, canon.last()!!.today.source)
        kotlin.test.assertFalse(canon.last()!!.totals.complete)
        val m = metrics.last()!!
        kotlin.test.assertFalse(m.todayAvailable)
        assertEquals(3.0, m.savedLifetime, 0.001) // closed days only, no legacy open-day credit
        assertEquals(5.0, m.baselineSavedLifetime, 0.001)
        kotlin.test.assertNotNull(vm.error.value)
        j1.cancel(); j2.cancel(); j3.cancel()
    }

    @Test
    fun financialMode_isReRead_whenTheScreenSubscribesAgain() {
        val (vm, reg, _) = build()
        reg.modeReadFails = true
        val j = bg.launch { vm.financialMode.collect {} }
        scheduler.runCurrent()
        assertEquals(UNKNOWN_FINANCIAL_MODE, vm.financialMode.value)
        j.cancel()
        reg.modeReadFails = false
        reg.financialMode = "OPTION_B"
        scheduler.advanceTimeBy(6000) // WhileSubscribed(5000) drops the stale value
        scheduler.runCurrent()
        val j2 = bg.launch { vm.financialMode.collect {} }
        scheduler.runCurrent()
        assertEquals("OPTION_B", vm.financialMode.value)
        j2.cancel()
    }

    @Test
    fun financialMode_streamsLiveTransitions_withoutScreenResubscription_F02() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(
            unitPrice = 1.0,
            lifetimeAggregates = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0)
        )
        reg.ledgersFlow.value = listOf(
            DailyFinancialRecord(
                date = vm.trackingDay.value,
                canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
                eligible = true,
                foldedIntoLifetime = false,
            )
        )
        val jMode = bg.launch { vm.financialMode.collect {} }
        val jCanon = bg.launch { vm.canonical.collect {} }
        val jMetrics = bg.launch { vm.metrics.collect {} }
        scheduler.runCurrent()

        assertEquals("LEGACY", vm.financialMode.value)
        assertNull(vm.canonical.value)

        // Transition LEGACY -> MIGRATING -> OPTION_B while collectors stay active
        reg.financialMode = "MIGRATING"
        scheduler.runCurrent()
        assertEquals("MIGRATING", vm.financialMode.value)
        assertEquals("MIGRATING", vm.canonical.value?.mode)

        reg.financialMode = "OPTION_B"
        scheduler.runCurrent()
        assertEquals("OPTION_B", vm.financialMode.value)
        assertEquals("OPTION_B", vm.canonical.value?.mode)
        assertEquals(8.0, vm.metrics.value!!.savedLifetime, 0.001) // 4.0 lifetime + 4.0 open canonical

        jMode.cancel(); jCanon.cancel(); jMetrics.cancel()
    }

    @Test
    fun mutationBlocked_usesInjectedClock_forSmokingMigrationLease_F08() {
        // Clock is set to 2026-06-01T12:00:00Z, and lease expires 5 minutes later
        // (2026-06-01T12:05:00Z), which is in the past relative to wall-clock Clock.System.now()
        // but in the future relative to the injected clock.
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T12:00:00Z"))
        val leaseUntil = dev.gitlive.firebase.firestore.Timestamp(
            kotlinx.datetime.Instant.parse("2026-06-01T12:05:00Z").epochSeconds,
            0
        )
        val (vm, reg, _) = build(clock = clock)
        reg.profileFlow.value = UserProfile(smokingMigrationLeaseUntil = leaseUntil)
        scheduler.runCurrent()

        vm.increment("cig")
        scheduler.runCurrent()
        assertTrue(reg.liveCounterCalls.isEmpty(), "active lease relative to injected clock must block mutations")
        assertNotNull(vm.error.value)

        // Advance injected clock past lease expiry -> mutation is allowed
        vm.clearError()
        clock.now = kotlinx.datetime.Instant.parse("2026-06-01T12:06:00Z")
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.liveCounterCalls.size)
        assertNull(vm.error.value)
    }

    @Test
    fun metrics_doNotDoubleCountAFoldedLedger() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0))
        reg.financialMode = "OPTION_B"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = vm.trackingDay.value,
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
            eligible = true,
            foldedIntoLifetime = true,
        ))
        val metrics = mutableListOf<SmokingCalculator.GlobalMetrics?>()
        val j = bg.launch { vm.metrics.collect { metrics.add(it) } }
        scheduler.runCurrent()
        // already folded ⇒ the credit is not added a second time
        assertEquals(4.0, metrics.last()!!.savedLifetime, 0.001)
        j.cancel()
    }

    @Test
    fun metrics_flagUnavailable_forMissingLedger() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(unitPrice = 1.0, lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "OPTION_B"
        reg.logsFlow.value = listOf(LogEntry(id = "A", logDate = vm.trackingDay.value, counts = mapOf("cig" to 6.0), origin = "MANUAL_ENTRY"))
        reg.ledgersFlow.value = emptyList()
        val metrics = mutableListOf<SmokingCalculator.GlobalMetrics?>()
        val j = bg.launch { vm.metrics.collect { metrics.add(it) } }
        scheduler.runCurrent()
        // Source activity exists but the ledger is missing ⇒ UNAVAILABLE, never legacy.
        kotlin.test.assertFalse(metrics.last()!!.todayAvailable)
        j.cancel()
    }

    @Test
    fun migrating_appliesCanonicalPerDate_notToEveryDate() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(4.0, 6.0, 6.0, 9.0))
        reg.financialMode = "MIGRATING"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = vm.trackingDay.value,
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
            eligible = true,
        ))
        reg.logsFlow.value = listOf(LogEntry(id = "B", logDate = "2020-01-02", counts = mapOf("cig" to 3.0), origin = "MANUAL_ENTRY"))
        val canon = mutableListOf<RegistryViewModel.CanonicalFinancials?>()
        val j = bg.launch { vm.canonical.collect { canon.add(it) } }
        scheduler.runCurrent()
        val c = canon.last()!!
        assertEquals(FinancialSource.OPTION_B_CANONICAL, c.today.source) // migrated date
        assertEquals(4.0, c.totals.saved, 0.001)                        // only the canonical date
        kotlin.test.assertFalse(c.totals.complete)                     // the legacy-owned date is incomplete
        j.cancel()
    }

    @Test
    fun metrics_includeAnUnfoldedLedgerOnce() {
        val (vm, reg, _) = build()
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(0.0, 0.0, 0.0, 0.0))
        reg.financialMode = "OPTION_B"
        reg.ledgersFlow.value = listOf(DailyFinancialRecord(
            date = vm.trackingDay.value,
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, smokingUnits = 6.0, baselineSaved = 9.0),
            eligible = true,
            foldedIntoLifetime = false,
        ))
        val metrics = mutableListOf<SmokingCalculator.GlobalMetrics?>()
        val j = bg.launch { vm.metrics.collect { metrics.add(it) } }
        scheduler.runCurrent()
        assertEquals(4.0, metrics.last()!!.savedLifetime, 0.001)
        j.cancel()
    }

    // --- tracking-day determinism (injected clock/zone) -----------------------

    @Test
    fun increment_atMidnight_datesCountToTheNewDay_withoutWaitingForPoll() {
        // dayStartHour = 0 -> the day rolls at 00:00 local. The poll (30s) has
        // NOT fired and the profile has NOT changed: only the tap itself knows
        // the boundary was crossed.
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-03-07T23:59:59Z"))
        val (vm, reg, _) = build(clock = clock)
        reg.profileFlow.value = UserProfile(dayStartHour = 0)
        reg.dayFlow.value = DayDocument(date = "2026-03-07", counts = mapOf("cig" to 2.0))
        scheduler.runCurrent()
        assertEquals("2026-03-07", vm.trackingDay.value)
        assertEquals(2.0, vm.activeCounts.value["cig"])

        clock.now = kotlinx.datetime.Instant.parse("2026-03-08T00:00:01Z")
        vm.increment("cig")
        scheduler.runCurrent()

        assertEquals("2026-03-08", vm.trackingDay.value) // UI day advanced
        assertEquals(1, reg.liveCounterCalls.size)
        assertEquals("2026-03-08", reg.liveCounterCalls.first().trackingDate) // written to the NEW day
        assertEquals("2026-03-08", reg.subscribeDayCalls.last().second) // live listener re-keyed

        // Optimistic state transitions to the new day, then reconciles with
        // the server snapshot for that day without double-counting.
        reg.dayFlow.value = DayDocument(date = "2026-03-08", counts = mapOf("cig" to 1.0))
        scheduler.runCurrent()
        assertEquals(1.0, vm.activeCounts.value["cig"])
        assertNull(vm.error.value)
    }

    @Test
    fun increment_atCustomDayStart_datesCountToTheNextDay() {
        // dayStartHour = 23 -> 22:59 belongs to "yesterday" (the running day
        // started at 23:00 the calendar day before).
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T22:59:59Z"))
        val (vm, reg, _) = build(clock = clock)
        reg.profileFlow.value = UserProfile(dayStartHour = 23)
        scheduler.runCurrent()
        assertEquals("2026-05-31", vm.trackingDay.value)

        clock.now = kotlinx.datetime.Instant.parse("2026-06-01T23:00:01Z")
        vm.increment("cig")
        scheduler.runCurrent()

        assertEquals("2026-06-01", vm.trackingDay.value)
        assertEquals("2026-06-01", reg.liveCounterCalls.first().trackingDate)
    }

    @Test
    fun increment_acrossDstSpringForward_datesCountToLocalDay() {
        // Europe/London 2026-03-29: local times 01:00-01:59 do not exist
        // (clocks jump 01:00 GMT -> 02:00 BST). The date must follow LOCAL
        // wall-clock hours, not fixed offsets.
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-03-29T00:30:00Z")) // local 00:30 GMT
        val (vm, reg, _) = build(clock = clock, timeZoneProvider = { kotlinx.datetime.TimeZone.of("Europe/London") })
        reg.profileFlow.value = UserProfile(dayStartHour = 6)
        scheduler.runCurrent()
        assertEquals("2026-03-28", vm.trackingDay.value) // 00:30 < 06:00 -> running day = 28th

        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals("2026-03-28", reg.liveCounterCalls[0].trackingDate)

        clock.now = kotlinx.datetime.Instant.parse("2026-03-29T05:30:00Z") // local 06:30 BST
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals("2026-03-29", reg.liveCounterCalls[1].trackingDate) // 06:30 >= 06:00 -> new day
    }

    @Test
    fun increment_acrossDstFallBack_datesCountToLocalDay() {
        // Europe/London 2026-10-25: 02:00 BST -> 01:00 GMT (local hour repeats).
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-10-25T00:30:00Z")) // local 01:30 BST
        val (vm, reg, _) = build(clock = clock, timeZoneProvider = { kotlinx.datetime.TimeZone.of("Europe/London") })
        reg.profileFlow.value = UserProfile(dayStartHour = 6)
        scheduler.runCurrent()
        assertEquals("2026-10-24", vm.trackingDay.value)

        clock.now = kotlinx.datetime.Instant.parse("2026-10-25T05:30:00Z") // local 05:30 GMT
        vm.increment("cig")
        scheduler.runCurrent()
        // Still before 06:00 local despite being 05:30Z — no spurious rollover.
        assertEquals("2026-10-24", reg.liveCounterCalls[0].trackingDate)

        clock.now = kotlinx.datetime.Instant.parse("2026-10-25T06:30:00Z") // local 06:30 GMT
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals("2026-10-25", reg.liveCounterCalls[1].trackingDate)
    }

    @Test
    fun increment_afterTimezoneChange_usesTheNewZoneForDateDerivation() {
        // Simulates a device zone change (e.g. user flies UTC -> Auckland):
        // the injected provider is re-evaluated at every mutation, so the date
        // follows the zone in effect at tap time.
        var tz: kotlinx.datetime.TimeZone = kotlinx.datetime.TimeZone.UTC
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T20:00:00Z"))
        val (vm, reg, _) = build(clock = clock, timeZoneProvider = { tz })
        assertEquals("2026-06-01", vm.trackingDay.value) // 20:00 local UTC

        tz = kotlinx.datetime.TimeZone.of("Pacific/Auckland") // local 08:00 on 2026-06-02
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals("2026-06-02", vm.trackingDay.value)
        assertEquals("2026-06-02", reg.liveCounterCalls.first().trackingDate)
    }

    @Test
    fun existingProfile_isReadyWhileAccountPreparationIsStillPending() {
        val gate = CompletableDeferred<Unit>()
        val reg = FakeRegistryRepository().apply {
            ensureUserGate = gate
            profileFlow.value = UserProfile(dayStartHour = 6)
        }
        val vm = RegistryViewModel(FakeAuthRepository(user), reg, FakeLocalSettings(), FakeNetworkObserver())
        scheduler.runCurrent()

        assertFalse(vm.loading.value)
        assertEquals(0, reg.legacyMigrationCalls)
        gate.complete(Unit)
        scheduler.runCurrent()
        assertEquals(1, reg.legacyMigrationCalls)
    }

    @Test
    fun increment_whileProfileSyncPending_isBlockedUntilDayStartHourIsKnown() {
        // Before the profile arrives, dayStartHour is unknown: a tap at a
        // custom boundary would be dated with the default hour and land on the
        // wrong days/{date} document. Taps must be blocked, then dated with
        // the real setting once the profile lands.
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T22:30:00Z"))
        val reg = FakeRegistryRepository()
        val vm = RegistryViewModel(
            FakeAuthRepository(user), reg, FakeLocalSettings(), FakeNetworkObserver(), clock
        ) { kotlinx.datetime.TimeZone.UTC }
        scheduler.runCurrent() // auth session started; profile sync in flight (loading=true)

        vm.increment("cig")
        scheduler.runCurrent()
        assertTrue(reg.liveCounterCalls.isEmpty(), "writes must be blocked while dayStartHour is unknown")
        assertNotNull(vm.error.value)

        reg.profileFlow.value = UserProfile(dayStartHour = 23)
        scheduler.runCurrent() // profile arrives -> loading clears, day known
        assertEquals("2026-05-31", vm.trackingDay.value) // 22 < 23 -> running day = 31st
        vm.increment("cig")
        scheduler.runCurrent()
        assertEquals(1, reg.liveCounterCalls.size)
        assertEquals("2026-05-31", reg.liveCounterCalls.first().trackingDate)
    }

    @Test
    fun endDay_afterRollover_closesTheFreshlyDerivedDay() {
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-03-07T23:59:59Z"))
        val (vm, reg, _) = build(clock = clock)
        reg.profileFlow.value = UserProfile(dayStartHour = 0)
        scheduler.runCurrent()
        assertEquals("2026-03-07", vm.trackingDay.value)

        clock.now = kotlinx.datetime.Instant.parse("2026-03-08T00:00:01Z")
        vm.endDay()
        scheduler.runCurrent()
        assertEquals(1, reg.closeDayCalls.size)
        assertEquals("2026-03-08", reg.closeDayCalls.first().second)
    }

    @Test
    fun profileEmission_recomputesTrackingDayImmediately_withProfileDayStartHour() {
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-06-01T22:30:00Z"))
        val (vm, reg, _) = build(clock = clock)
        assertEquals("2026-06-01", vm.trackingDay.value) // default hour 6: 22 >= 6 -> today

        reg.profileFlow.value = UserProfile(dayStartHour = 23)
        scheduler.runCurrent() // collector must recompute WITHOUT the 30s poll advancing
        assertEquals("2026-05-31", vm.trackingDay.value) // 22 < 23 -> running day = 31st
    }

    @Test
    fun canonical_overridesLegacyAggregateCredit_whenOptionB() {
        val (vm, reg, _) = build()
        reg.financialMode = "OPTION_B"
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(saved = 100.0, wasted = 50.0))
        reg.configsFlow.value = listOf(
            TrackerConfig(id = "cig", name = "Cigarettes", limit = 10, order = 0, pricePerUnit = 1.0, type = TrackerType.CIGARETTE)
        )
        // Conflicting legacy aggregateCredit on the day doc (e.g. 99.0 vs canonical 6.0)
        val legacyCredit = LifetimeAggregates(saved = 99.0, wasted = 99.0, baselineSaved = 99.0, smokingUnits = 99.0)
        val dayDoc = DayDocument(
            date = "2026-06-01",
            counts = mapOf("cig" to 6.0),
            status = "open",
            aggregateCredit = legacyCredit
        )
        reg.dayFlow.value = dayDoc
        reg.daysFlow.value = listOf(dayDoc)

        val canonicalRecord = DailyFinancialRecord(
            date = "2026-06-01",
            canonicalCredit = LifetimeAggregates(saved = 4.0, wasted = 6.0, baselineSaved = 9.0, smokingUnits = 6.0),
            eligible = true
        )
        reg.ledgersFlow.value = listOf(canonicalRecord)

        bg.launch { vm.canonical.collect {} }
        bg.launch { vm.metrics.collect {} }
        scheduler.runCurrent()

        // Canonical credit must win over legacy credit
        assertNotNull(vm.canonical.value)
        assertEquals(FinancialSource.OPTION_B_CANONICAL, vm.canonical.value?.today?.source)
        val metrics = vm.metrics.value!!
        assertTrue(metrics.todayAvailable)
        assertEquals(6.0, metrics.spentToday)
        assertEquals(4.0, metrics.saved)
        assertEquals(4.0, metrics.budgetLeftToday)
        assertEquals(9.0, metrics.baselineSavedToday)
    }

    @Test
    fun canonical_zeroRetrievedLedgers_flagsUnavailable_neverFabricatesZeroOrLegacy() {
        val (vm, reg, _) = build()
        reg.financialMode = "OPTION_B"
        reg.profileFlow.value = UserProfile(lifetimeAggregates = LifetimeAggregates(saved = 100.0, wasted = 50.0))
        reg.configsFlow.value = listOf(
            TrackerConfig(id = "cig", name = "Cigarettes", limit = 10, order = 0, pricePerUnit = 1.0, type = TrackerType.CIGARETTE)
        )
        // Today has activity, with a legacy credit of 50.0
        val dayDoc = DayDocument(
            date = "2026-06-01",
            counts = mapOf("cig" to 5.0),
            status = "open",
            aggregateCredit = LifetimeAggregates(saved = 50.0, wasted = 50.0)
        )
        reg.dayFlow.value = dayDoc
        reg.daysFlow.value = listOf(dayDoc)
        // Zero retrieved ledgers for Option B account with activity
        reg.ledgersFlow.value = emptyList()

        bg.launch { vm.canonical.collect {} }
        bg.launch { vm.metrics.collect {} }
        scheduler.runCurrent()

        // Missing canonical ledger must be marked as UNAVAILABLE, never silently falling back to legacy or fabricating zero
        assertNotNull(vm.canonical.value)
        assertEquals(FinancialSource.MISSING_CANONICAL_LEDGER, vm.canonical.value?.today?.source)
        val metrics = vm.metrics.value!!
        assertFalse(metrics.todayAvailable, "todayAvailable must be false when canonical ledger is missing")
    }

    // --- 2026-11-04 audit regressions (web parity) ----------------------------

    @Test
    fun undoIncrement_acrossDayStartBoundary_reversesTheOriginalDate() {
        // F-01: increment at 05:59:58 with a 06:00 day start (tracking day
        // 2026-03-07), Undo at 06:00:02 (tracking day 2026-03-08). The undo must
        // hit 2026-03-07; it used to re-derive the date and hit 2026-03-08.
        val clock = FakeClock(kotlinx.datetime.Instant.parse("2026-03-08T05:59:58Z"))
        val (vm, reg, _) = build(clock = clock)
        reg.profileFlow.value = UserProfile(dayStartHour = 6)
        reg.dayFlow.value = DayDocument(date = "2026-03-07", counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()

        var landedOn: String? = null
        vm.increment("cig") { landedOn = it }
        scheduler.runCurrent()
        assertEquals("2026-03-07", landedOn)

        clock.now = kotlinx.datetime.Instant.parse("2026-03-08T06:00:02Z")
        vm.undoIncrement("cig", landedOn)
        scheduler.runCurrent()

        assertEquals(2, reg.liveCounterCalls.size)
        val undo = reg.liveCounterCalls.last()
        assertEquals(-1.0, undo.delta)
        assertEquals("2026-03-07", undo.trackingDate)
        assertNull(vm.error.value)
    }

    @Test
    fun undoIncrement_sameDay_usesOrdinaryDecrement() {
        val (vm, reg, _) = build()
        reg.dayFlow.value = DayDocument(counts = mapOf("cig" to 0.0))
        scheduler.runCurrent()
        var landedOn: String? = null
        vm.increment("cig") { landedOn = it }
        scheduler.runCurrent()
        vm.undoIncrement("cig", landedOn)
        scheduler.runCurrent()
        assertEquals(2, reg.liveCounterCalls.size)
        assertEquals(-1.0, reg.liveCounterCalls.last().delta)
        assertEquals(landedOn, reg.liveCounterCalls.last().trackingDate)
        assertEquals(0.0, vm.activeCounts.value["cig"] ?: 0.0)
    }

    @Test
    fun addTracker_atCap_returnsFalseSoTheSheetStaysOpen() {
        // F-09: the add sheet closed as if saved although the cap rejected it.
        val (vm, reg, _) = build()
        bg.launch { vm.configs.collect {} }
        reg.configsFlow.value = (0 until 8).map { TrackerConfig(id = "t$it", name = "T$it", limit = 10, order = it) }
        scheduler.runCurrent()
        assertFalse(vm.addTracker(TrackerConfig(id = "", name = "Ninth", limit = 5, order = 0)))
        scheduler.runCurrent()
        assertTrue(reg.addConfigCalls.isEmpty())
        assertNotNull(vm.error.value)
    }

    @Test
    fun addTracker_belowCap_returnsTrue() {
        val (vm, reg, _) = build()
        assertTrue(vm.addTracker(TrackerConfig(id = "", name = "First", limit = 5, order = 0)))
        scheduler.runCurrent()
        assertEquals(1, reg.addConfigCalls.size)
    }
}
