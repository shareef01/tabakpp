package com.tabakpp.app.viewmodels

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tabakpp.app.data.*
import com.tabakpp.app.domain.DateFinancial
import com.tabakpp.app.domain.ExportBuilder
import com.tabakpp.app.domain.ExportFormat
import com.tabakpp.app.domain.ExportState
import com.tabakpp.app.domain.FinancialReadModel
import com.tabakpp.app.domain.FinancialSource
import com.tabakpp.app.domain.FinancialTotals
import com.tabakpp.app.domain.SmokingCalculator
import com.tabakpp.app.domain.HistoryCursor
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.time.Clock
import kotlinx.datetime.TimeZone

/** [RegistryViewModel.financialMode] when the server mode could not be read. */
const val UNKNOWN_FINANCIAL_MODE = "UNKNOWN"

/**
 * Grace window (web parity) for a committed counter op whose day-doc `rev`
 * snapshot has not been observed. If an old Android v1.0.6/v1.0.7 client
 * full-replaces the day (dropping `rev`) after our commit, no snapshot can ever
 * reach `committedRev`; after this window the op stops contributing and the
 * latest server snapshot is authoritative.
 */
const val COUNTER_ACK_GRACE_MS = 1500L

@OptIn(ExperimentalCoroutinesApi::class)
class RegistryViewModel(
    private val authRepository: AuthRepository,
    private val registryRepository: RegistryRepository,
    private val localSettings: LocalSettings,
    private val networkObserver: NetworkObserver,
    // Test seams (production defaults preserve exact behavior): the tracking
    // date must be derived from the clock AT MUTATION TIME (see
    // [currentTrackingDate]), so tests inject a fixed clock/zone to prove
    // midnight, custom-boundary, and DST rollovers deterministically.
    private val clock: Clock = Clock.System,
    private val timeZoneProvider: () -> TimeZone = { TimeZone.currentSystemDefault() }
) : ViewModel() {

    val isOnline = networkObserver.isOnline

    private val authUser: StateFlow<User?> = authRepository.currentUser
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private val userUid: Flow<String?> = authUser.map { it?.uid }

    /**
     * Live (uid, financialMode) for routing — no profile read per mutation, and
     * a migration takes effect as it happens. Paired with the uid so a cached
     * mode can never apply to a different signed-in account; null until the
     * first snapshot or after a listener error, which makes routing fall back to
     * a one-off read (fail-closed, never a silent LEGACY default).
     */
    private val liveFinancialMode: StateFlow<Pair<String, String>?> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(null)
        else registryRepository.subscribeToFinancialMode(uid)
            .map<String, Pair<String, String>?> { uid to it }
            .onStart { emit(null) }
            .catch { emit(null) }
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private suspend fun currentFinancialMode(uid: String): String =
        liveFinancialMode.value?.takeIf { it.first == uid }?.second
            ?: registryRepository.getFinancialMode(uid)

    // Every Firestore-backed flow below is defensively `.catch`-guarded: a
    // rejected/failed listener (permission-denied, a dropped connection, an
    // expired token — anything) must degrade to an error message, never
    // propagate as an uncaught exception and kill the app. This mirrors the
    // web client's onListenerError callbacks, which have always done this.

    private val sessionProfile = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(null)
        else registryRepository.subscribeToUserProfile(uid)
            .map { profile -> profile?.let { uid to it } }
            .onStart { emit(null) }
            .catch { e -> setError(e, "Could not sync your profile. Check your connection and try again."); emit(null) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val userProfile: StateFlow<UserProfile?> = sessionProfile
        .map { session -> session?.takeIf { it.first == authUser.value?.uid }?.second }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val configs: StateFlow<List<TrackerConfig>> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(emptyList())
        else registryRepository.subscribeToConfigs(uid)
    }.catch { e -> setError(e, "Could not sync your trackers. Check your connection and try again."); emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val logs: StateFlow<List<LogEntry>> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(emptyList())
        else registryRepository.subscribeToLogs(uid).onStart { emit(emptyList()) }
    }.catch { e -> setError(e, "Could not sync your history. Check your connection and try again."); emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    /** Bounded window of `days/{date}` documents (item 1) — chart/streak use. */
    val dayDocs: StateFlow<List<DayDocument>> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(emptyList())
        else registryRepository.subscribeToDays(uid).onStart { emit(emptyList()) }
    }.catch { e -> setError(e, "Could not sync your history. Check your connection and try again."); emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    /** Avatar (item 12) — decoupled from the high-frequency profile document. */
    val avatar: StateFlow<String?> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(null)
        else registryRepository.subscribeToProfileExtra(uid).map { it?.avatar }
    }.catch { _ ->
        // Avatar is decorative — fail silently (no avatar shown) rather than
        // surfacing a user-facing error for a non-essential listener.
        emit(null)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val historyIsTruncated: StateFlow<Boolean> = logs
        .map { it.size.toLong() >= LIVE_LOG_QUERY_LIMIT }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), false)

    private val olderLogs = MutableStateFlow<List<LogEntry>>(emptyList())
    private val olderDays = MutableStateFlow<List<DayDocument>>(emptyList())
    val historyLogs = combine(olderLogs, logs) { older, live -> (older + live).associateBy { it.id }.values.sortedWith(
        compareByDescending<LogEntry> { it.logDate }.thenByDescending { it.id }) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val historyDays = combine(olderDays, dayDocs) { older, live -> (older + live).associateBy { it.date }.values.sortedByDescending { it.date } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    private var logCursor: HistoryCursor? = null
    private var dayCursor: HistoryCursor? = null
    private var logsExhausted = false
    private var daysExhausted = false
    private var historyGeneration = 0
    private val _loadingOlderHistory = MutableStateFlow(false)
    val loadingOlderHistory = _loadingOlderHistory.asStateFlow()
    private val _hasOlderHistory = MutableStateFlow(true)
    val hasOlderHistory = _hasOlderHistory.asStateFlow()

    fun loadOlderHistory() {
        val uid = authUser.value?.uid ?: return
        if (_loadingOlderHistory.value || !_hasOlderHistory.value) return
        _loadingOlderHistory.value = true
        val generation = historyGeneration
        viewModelScope.launch {
            try {
                if (!logsExhausted) {
                    val page = registryRepository.fetchOlderLogs(uid, logCursor ?: logs.value.lastOrNull()?.let { HistoryCursor(it.logDate, it.id) })
                    if (generation != historyGeneration || uid != authUser.value?.uid) return@launch
                    olderLogs.value = (olderLogs.value + page.items).distinctBy { it.id }
                    logCursor = page.cursor
                    logsExhausted = !page.hasMore
                }
                if (!daysExhausted) {
                    val page = registryRepository.fetchOlderDays(uid, dayCursor ?: dayDocs.value.lastOrNull()?.let { HistoryCursor(it.date, it.date) })
                    if (generation != historyGeneration || uid != authUser.value?.uid) return@launch
                    olderDays.value = (olderDays.value + page.items).distinctBy { it.date }
                    dayCursor = page.cursor
                    daysExhausted = !page.hasMore
                }
                _hasOlderHistory.value = !(logsExhausted && daysExhausted)
            } catch (e: Exception) {
                if (generation == historyGeneration) setError(e, "Could not load older history. Try again.")
            } finally {
                if (generation == historyGeneration) _loadingOlderHistory.value = false
            }
        }
    }

    private val _loading = MutableStateFlow(true)
    val loading = _loading.asStateFlow()

    /** Already mapped to user-safe copy by [RegistryErrorMapper] in [setError]. */
    private val _error = MutableStateFlow<String?>(null)
    val error = _error.asStateFlow()

    private val _endingDay = MutableStateFlow(false)
    val endingDay = _endingDay.asStateFlow()

    /**
     * End-day outcome — emitted after [endDay] completes so the UI can distinguish
     * success from failure and close/retain the confirmation dialog accordingly.
     * Null when no end-day operation is in progress.
     */
    private val _endDayResult = MutableSharedFlow<Boolean>()
    val endDayResult = _endDayResult.asSharedFlow()

    // IN-FLIGHT MUTATION LEDGER (H-01 fix: parity with Web useRegistry.js)
    // Tracks in-flight mutations explicitly by trackingDate and trackerId.
    // Authoritative baseline is exclusively from realtime Firestore listener snapshots.
    private data class PendingOp(
        val id: String,
        val trackerId: String,
        val delta: Double,
        val trackingDate: String,
        var targetCount: Double,
        /** Day-doc `rev` committed by this op (web parity); null while in flight or on the callable route. */
        var committedRev: Int? = null,
        var settled: Boolean = false,
        var acknowledged: Boolean = false,
        /** A revision regression was observed while this op was in flight. */
        var resetObserved: Boolean = false,
        /** Grace job started at settlement when no confirming snapshot exists yet. */
        var ackJob: Job? = null
    )

    private val _activeCounts = MutableStateFlow<Map<String, Double>>(emptyMap())
    val activeCounts = _activeCounts.asStateFlow()
    private var latestServerCounts: Map<String, Double> = emptyMap()
    /** `rev` of the last day snapshot seen for the current tracking day (0 when absent). */
    private var latestServerRev: Int = 0
    private val pendingOps = mutableListOf<PendingOp>()
    private var opSequence: Long = 0L

    // Serialize counter-write transactions so rapid taps cannot fire
    // concurrent Firestore `runTransaction` calls on the same `days/{date}`
    // document (which abort one another and surface as "Could not save that
    // change"). Each increment/decrement must wait for the previous to land.
    private val counterWriteMutex = Mutex()

    private fun nextOpId(): String =
        "${clock.now().toEpochMilliseconds()}_${++opSequence}"

    private fun clearAckJob(op: PendingOp) {
        op.ackJob?.cancel()
        op.ackJob = null
    }

    private fun acknowledgeOp(op: PendingOp) {
        if (op.acknowledged) return
        op.acknowledged = true
        clearAckJob(op)
    }

    private fun clearPendingOps() {
        pendingOps.forEach { clearAckJob(it) }
        pendingOps.clear()
    }

    private fun discardPendingOpsExcept(keep: (PendingOp) -> Boolean) {
        pendingOps.filterNot(keep).forEach { clearAckJob(it) }
        pendingOps.removeAll { !keep(it) }
    }

    /**
     * Wait a bounded window for the listener to confirm a committed rev; on
     * expiry the op stops contributing (superseded/reset or badly lagging
     * listener). A later snapshot that includes the write still updates counts.
     */
    private fun scheduleAckGrace(op: PendingOp) {
        if (op.acknowledged || op.ackJob != null) return
        op.ackJob = viewModelScope.launch {
            delay(COUNTER_ACK_GRACE_MS)
            op.ackJob = null
            if (op.acknowledged || pendingOps.none { it === op }) return@launch
            op.acknowledged = true
            purgeAcknowledgedOrCanceledOps()
            publishCounterOverlay()
        }
    }

    private fun settleCounterOp(op: PendingOp, committedRev: Int?) {
        op.committedRev = committedRev
        op.settled = true
        if (committedRev != null) {
            if (latestServerRev >= committedRev || op.resetObserved) {
                acknowledgeOp(op)
            } else {
                scheduleAckGrace(op)
            }
        }
        purgeAcknowledgedOrCanceledOps()
        publishCounterOverlay()
    }

    /**
     * Resolve the tracking date AT MUTATION TIME (AUD-011). `_trackingDay` is
     * refreshed by a 30s loop, so near the configured day boundary it can be up
     * to one tick stale; a write must not be misfiled onto the previous day.
     * Assigning the flow here also re-subscribes to the correct day doc
     * immediately instead of waiting for the next tick.
     */
    private fun resolveTrackingDate(): String {
        val dayStartHour = userProfile.value?.dayStartHour ?: SmokingCalculator.DEFAULT_DAY_START_HOUR
        val fresh = SmokingCalculator.getTrackingDate(Clock.System.now(), dayStartHour)
        if (fresh != _trackingDay.value) _trackingDay.value = fresh
        return fresh
    }

    private fun publishCounterOverlay() {
        val server = latestServerCounts
        val currentDay = trackingDay.value
        val pendingByTracker = mutableMapOf<String, Double>()

        for (op in pendingOps) {
            if (op.trackingDate == currentDay && !op.acknowledged) {
                pendingByTracker[op.trackerId] = (pendingByTracker[op.trackerId] ?: 0.0) + op.delta
            }
        }

        val keys = server.keys + pendingByTracker.keys
        if (keys.isEmpty()) {
            _activeCounts.value = emptyMap()
            return
        }
        _activeCounts.value = keys.associateWith { id ->
            maxOf(0.0, (server[id] ?: 0.0) + (pendingByTracker[id] ?: 0.0))
        }
    }

    private fun purgeAcknowledgedOrCanceledOps() {
        val byTracker = pendingOps.groupBy { it.trackerId }
        val remaining = mutableListOf<PendingOp>()

        for ((trackerId, list) in byTracker) {
            val server = latestServerCounts[trackerId] ?: 0.0
            // Versioned ops are reconciled ONLY by the rev contract (snapshot
            // ack, reset handling, or the bounded grace timer) — never by the
            // legacy target-count heuristic (web parity; keeps L-01 sound).
            val versionedSettled = list.filter { it.settled && it.committedRev != null && !it.acknowledged }
            val settledIncrements = list.filter { it.settled && it.committedRev == null && it.delta > 0 && !it.acknowledged }.toMutableList()
            val settledDecrements = list.filter { it.settled && it.committedRev == null && it.delta < 0 && !it.acknowledged }.toMutableList()
            val unacknowledgedInFlight = list.filter { !it.settled && !it.acknowledged }

            // Cancel matching pairs of settled increments and decrements (net delta = 0)
            while (settledIncrements.isNotEmpty() && settledDecrements.isNotEmpty()) {
                settledIncrements.removeAt(settledIncrements.lastIndex)
                settledDecrements.removeAt(settledDecrements.lastIndex)
            }

            for (op in settledIncrements) {
                if (server >= op.targetCount) {
                    acknowledgeOp(op)
                } else {
                    remaining.add(op)
                }
            }
            for (op in settledDecrements) {
                if (server <= op.targetCount) {
                    acknowledgeOp(op)
                } else {
                    remaining.add(op)
                }
            }
            remaining.addAll(unacknowledgedInFlight)
            remaining.addAll(versionedSettled)
        }

        pendingOps.filter { op -> remaining.none { it === op } }.forEach { clearAckJob(it) }
        pendingOps.clear()
        pendingOps.addAll(remaining)
    }

    // Serialize settings writes and chain off the last submitted snapshot so
    // rapid accent/size/name edits cannot overwrite each other mid-flight.
    private val profileWriteMutex = Mutex()
    private var lastSubmittedProfile: UserProfile? = null

    private val _trackingDay = MutableStateFlow(currentTrackingDate())
    val trackingDay = _trackingDay.asStateFlow()

    /**
     * The tracking date derived from the clock RIGHT NOW with the freshest
     * known day-start hour. This — not the cached [_trackingDay] — is what
     * decides which `days/{date}` document a mutation targets. The cached
     * state is only a UI reflection (live-listener key, metrics "today").
     */
    private fun resolvedTimeZone(): TimeZone =
        userProfile.value?.timeZone?.let { runCatching { TimeZone.of(it) }.getOrNull() } ?: timeZoneProvider()

    private fun currentTrackingDate(): String =
        SmokingCalculator.getTrackingDate(
            now = clock.now(),
            dayStartHour = userProfile.value?.dayStartHour ?: SmokingCalculator.DEFAULT_DAY_START_HOUR,
            timeZone = resolvedTimeZone()
        )

    /**
     * Derive the authoritative date for a mutation and, if the cached UI day
     * has fallen behind (midnight/custom-boundary/DST rollover while the app
     * is open or resumed from a throttled background), advance it first.
     *
     * Advancing [_trackingDay] re-keys the live `days/{date}` listener and
     * metrics, so the UI transitions to the new day in the same frame the tap
     * lands. The optimistic ledger is also reset: ops dated the previous day
     * belong to that day's document (in-flight writes still settle there via
     * their own transaction) and must not overlay — nor let their targetCounts
     * (computed from the old day's server counts) poison acknowledgement of
     * new-day ops.
     */
    private fun trackingDateForMutation(): String {
        val fresh = currentTrackingDate()
        if (fresh != _trackingDay.value) {
            _trackingDay.value = fresh
            latestServerCounts = emptyMap()
            latestServerRev = 0
            discardPendingOpsExcept { it.trackingDate == fresh }
            publishCounterOverlay()
        }
        return fresh
    }

    // Local accent color for fast startup
    private val _localAccent = MutableStateFlow(
        localSettings.getString("tabak_accent_last", "#FF5F5F")
    )
    val localAccent = _localAccent.asStateFlow()

    init {
        viewModelScope.launch {
            userUid.distinctUntilChanged().collect {
                historyGeneration++
                olderLogs.value = emptyList(); olderDays.value = emptyList()
                logCursor = null; dayCursor = null
                logsExhausted = false; daysExhausted = false
                _hasOlderHistory.value = true; _loadingOlderHistory.value = false
            }
        }
        viewModelScope.launch {
            userUid.distinctUntilChanged().collectLatest {
                var previous = emptyList<DayDocument>()
                var first = true
                dayDocs.collect { head ->
                    if (first) { first = false; return@collect }
                    val oldest = head.lastOrNull()?.date
                    if (head.size.toLong() >= LIVE_DAYS_QUERY_LIMIT && oldest != null) {
                        val evicted = previous.filter { it.date < oldest }
                        if (evicted.isNotEmpty()) olderDays.value = (evicted + olderDays.value).associateBy { it.date }.values.toList()
                    }
                    previous = head
                }
            }
        }
        viewModelScope.launch {
            userUid.distinctUntilChanged().collectLatest {
                var previous = emptyList<LogEntry>()
                var first = true
                logs.collect { head ->
                    if (first) { first = false; return@collect }
                    val oldest = head.lastOrNull()
                    if (head.size.toLong() >= LIVE_LOG_QUERY_LIMIT && oldest != null) {
                        val evicted = previous.filter { it.logDate < oldest.logDate || (it.logDate == oldest.logDate && it.id < oldest.id) }
                        if (evicted.isNotEmpty()) olderLogs.value = (evicted + olderLogs.value).associateBy { it.id }.values.toList()
                    }
                    previous = head
                }
            }
        }
        // Refresh tracking day periodically (UI refresher only — mutations
        // derive their date independently via [trackingDateForMutation], so a
        // throttled poll can never mis-date a count).
        viewModelScope.launch {
            while (true) {
                _trackingDay.value = currentTrackingDate()
                delay(30000) // 30 seconds
            }
        }

        // Recompute the tracking day IMMEDIATELY whenever the profile changes —
        // the 30s poll above can leave the default dayStartHour applied for up
        // to half a minute after sign-in/profile load. Mutations additionally
        // re-derive the date at tap time (see [trackingDateForMutation]); this
        // collector keeps the UI in sync without any user action.
        viewModelScope.launch {
            userProfile.collect { _trackingDay.value = currentTrackingDate() }
        }

        // The profile listener is enough to render the main screen. Keep account
        // preparation scoped to this session, but let it finish in the background.
        viewModelScope.launch {
            authUser.collectLatest { user ->
                if (user == null) {
                    lastSubmittedProfile = null
                    clearPendingOps()
                    latestServerCounts = emptyMap()
                    publishCounterOverlay()
                    _loading.value = false
                    return@collectLatest
                }
                lastSubmittedProfile = null
                _loading.value = true
                coroutineScope {
                    launch {
                        try {
                            registryRepository.ensureUserDocument(user.uid, user.displayName)
                            // A tombstoned profile is mid-wipe (or a wiped
                            // account awaiting deletion retry): the rules allow
                            // only pure `deleting` updates, so skip migrations
                            // here instead of surfacing a denied write as
                            // "Could not prepare your profile".
                            val tombstoned = userProfile.value?.deleting == true
                            if (!financialLocked(user.uid) && !tombstoned) {
                                registryRepository.migrateSmokingUnitsIfNeeded(user.uid)
                                registryRepository.migrateLegacyActiveCounts(user.uid)
                            }
                            if (!tombstoned) registryRepository.migrateAvatarToProfileMeta(user.uid)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            setError(e, "Could not prepare your profile. Try again.")
                        }
                    }
                    val profile = withTimeoutOrNull(12_000L) {
                        sessionProfile.filterNotNull().first { it.first == user.uid }
                    }
                    if (profile == null) {
                        _error.value = _error.value
                            ?: "Profile sync timed out. Check your connection and try again."
                    }
                    _loading.value = false
                }
            }
        }

        // Sync local accent with profile
        viewModelScope.launch {
            userProfile.collect { profile ->
                profile?.accent?.let { accent ->
                    if (accent != _localAccent.value) {
                        _localAccent.value = accent
                        localSettings.putString("tabak_accent_last", accent)
                        authUser.value?.uid?.let { uid ->
                            localSettings.putString("tabak_accent_$uid", accent)
                        }
                    }
                }
            }
        }

        // Live "today" bucket (item 1's actual fix): re-subscribe to
        // `days/{trackingDay}` whenever the tracking date changes (computed
        // above from wall-clock time), and opportunistically fold any day
        // the date has already moved past — a convenience rollup, never what
        // decides which date a count belongs to (that already happened, at
        // write time, in increment/decrement below).
        viewModelScope.launch {
            combine(userUid, _trackingDay) { uid, day -> uid to day }
                .distinctUntilChanged()
                .flatMapLatest { (uid, day) ->
                    latestServerCounts = emptyMap()
                    latestServerRev = 0
                    publishCounterOverlay()
                    if (uid == null) flowOf(DaySnapshot(day = null))
                    else registryRepository.subscribeToDaySnapshots(uid, day).catch { e ->
                        setError(e, "Could not sync today's counts. Check your connection and try again.")
                        emit(DaySnapshot(day = null))
                    }
                }
                .catch { e ->
                    setError(e, "Could not sync today's counts. Check your connection and try again.")
                }
                .collect { snapshot ->
                    // IR-01: order revisions and set the overlay baseline ONLY
                    // from server-confirmed snapshots. Cached snapshots can
                    // predate a commit; local pending snapshots can include an
                    // unsynced write. The metadata-only server confirmation
                    // (`hasPendingWrites: true -> false`) arrives because
                    // subscribeToDaySnapshots requests metadata changes.
                    if (!snapshot.isServerConfirmed) return@collect
                    val day = snapshot.day
                    val newCounts = day?.counts ?: emptyMap()
                    latestServerCounts = newCounts
                    val snapshotRev = day?.rev ?: 0
                    val currentDay = trackingDay.value
                    // Revision went backwards: a legacy full-replace client
                    // (Android v1.0.6/v1.0.7) removed or reset `rev`. Mark
                    // in-flight ops so settlement drops their delta instead of
                    // waiting out the grace window.
                    if (snapshotRev < latestServerRev) {
                        pendingOps
                            .filter { it.trackingDate == currentDay && !it.acknowledged && !it.settled }
                            .forEach { it.resetObserved = true }
                    }
                    latestServerRev = snapshotRev

                    for (op in pendingOps) {
                        if (op.trackingDate != currentDay || op.acknowledged) continue
                        val committedRev = op.committedRev
                        if (committedRev != null) {
                            // Versioned op (web parity): a snapshot at or after
                            // the committed rev already contains the write. A
                            // snapshot after settlement whose rev is lower
                            // cannot contain it (reset/stale): drop the delta;
                            // later snapshots remain authoritative.
                            if (snapshotRev >= committedRev || op.settled) acknowledgeOp(op)
                            continue
                        }
                        // Unversioned (in flight, or the OPTION_B callable
                        // route): best-effort target-count heuristic only.
                        val currentServer = newCounts[op.trackerId] ?: 0.0
                        if (op.delta > 0) {
                            if (currentServer == op.targetCount) {
                                acknowledgeOp(op)
                            } else if (currentServer > op.targetCount) {
                                op.targetCount = currentServer + op.delta
                            }
                        } else if (op.delta < 0) {
                            if (currentServer == op.targetCount) {
                                acknowledgeOp(op)
                            } else if (currentServer < op.targetCount) {
                                op.targetCount = maxOf(0.0, currentServer + op.delta)
                            }
                        }
                    }

                    purgeAcknowledgedOrCanceledOps()
                    publishCounterOverlay()
                }
        }
        viewModelScope.launch {
            combine(userUid, _trackingDay) { uid, day -> uid to day }.collect { (uid, day) ->
                if (uid != null) {
                    try {
                        if (optionBActive(uid)) {
                            // OPTION_B: each stale day closes through the trusted
                            // DAY_CLOSE (same deterministic id as endDay/web, so a
                            // concurrent close from another device is idempotent).
                            for (date in registryRepository.listStaleOpenDays(uid, day)) {
                                runCatching {
                                    gateway().execute("DAY_CLOSE", mapOf("operationId" to "close_$date", "date" to date))
                                }
                            }
                        } else {
                            registryRepository.reconcileStaleDays(uid, day)
                        }
                    } catch (_: Exception) {
                        // Best-effort — self-heals on the next tick/app start.
                    }
                }
            }
        }

        // Release the settings write-chain baseline as soon as the server echoes
        // back exactly what we last submitted.
        viewModelScope.launch {
            userProfile.collect { profile ->
                val submitted = lastSubmittedProfile
                if (profile != null && submitted != null && sameSettings(profile, submitted)) {
                    lastSubmittedProfile = null
                }
            }
        }
    }

    private data class MetricsInputs(
        val logs: List<LogEntry>,
        val configs: List<TrackerConfig>,
        val activeCounts: Map<String, Double>,
        val profile: UserProfile?,
        val trackingDay: String
    )

    /**
     * Server-side financial mode — drives the read projection. A failed read is
     * [UNKNOWN_FINANCIAL_MODE], never a silent "LEGACY": an OPTION_B account must
     * not display legacy-derived money (A-1). The catch sits inside
     * flatMapLatest so signing in again re-reads the mode.
     */
    val financialMode: StateFlow<String> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf("LEGACY")
        else flow {
            emit(registryRepository.getFinancialMode(uid))
            emitAll(registryRepository.subscribeToFinancialMode(uid))
        }.catch { e -> setError(e, "Could not read the account financial mode."); emit(UNKNOWN_FINANCIAL_MODE) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), "LEGACY")

    /** Canonical OPTION B daily ledgers (bounded recent window; the trusted callable writes them). */
    val ledgers: StateFlow<List<DailyFinancialRecord>> = userUid.flatMapLatest { uid ->
        if (uid == null) flowOf(emptyList())
        else registryRepository.subscribeToLedgers(uid)
    }.catch { e -> setError(e, "Could not sync the financial ledger. Check your connection."); emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    data class CanonicalFinancials(
        val mode: String,
        val today: DateFinancial,
        val totals: FinancialTotals,
        val windowTruncated: Boolean
    )

    private data class CanonicalInputs(val mode: String, val ledgers: List<DailyFinancialRecord>)
    private data class ActivityInputs(val trackingDay: String, val days: List<DayDocument>, val logs: List<LogEntry>)

    /**
     * Mode-aware canonical financial projection (Kotlin parity with the Web read
     * contract). Null for LEGACY (legacy behaviour preserved). Consumes the
     * persisted server-calculated values — never recomputes Option-B credit.
     */
    val canonical: StateFlow<CanonicalFinancials?> = combine(
        combine(financialMode, ledgers, ::CanonicalInputs),
        combine(trackingDay, dayDocs, logs, ::ActivityInputs),
    ) { fin, act ->
        if (fin.mode == "LEGACY") null
        else if (fin.mode == UNKNOWN_FINANCIAL_MODE) {
            // Unknown owner: today's money is UNAVAILABLE, never legacy-derived.
            val unavailable = DateFinancial(
                FinancialSource.MISSING_CANONICAL_LEDGER, available = false, canonical = null,
                unresolved = null, ambiguous = true, eligible = true
            )
            CanonicalFinancials(
                mode = fin.mode,
                today = unavailable,
                totals = FinancialReadModel.aggregateFinancials(listOf(unavailable)),
                windowTruncated = false,
            )
        } else {
            val byDate = fin.ledgers.associateBy { it.date }
            val dayDates = act.days.map { it.date }.toSet()
            val logDates = act.logs.map { it.logDate }.toSet()
            fun resolve(date: String): DateFinancial = FinancialReadModel.resolveDateFinancial(
                fin.mode, byDate[date], dayDates.contains(date) || logDates.contains(date)
            )
            val dates = (byDate.keys + dayDates + logDates).sorted()
            CanonicalFinancials(
                mode = fin.mode,
                today = resolve(act.trackingDay),
                totals = FinancialReadModel.aggregateFinancials(dates.map { resolve(it) }),
                windowTruncated = fin.ledgers.size >= 400,
            )
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val metrics: StateFlow<SmokingCalculator.GlobalMetrics?> = combine(
        combine(logs, configs, _activeCounts, userProfile, trackingDay, ::MetricsInputs),
        dayDocs,
        canonical,
    ) { inputs, dd, canon ->
        val p = inputs.profile
        if (p == null || inputs.trackingDay.isEmpty()) null
        else {
            val base = SmokingCalculator.getGlobalMetrics(
                logs = inputs.logs,
                configs = inputs.configs,
                activeCounts = inputs.activeCounts,
                trackingDay = inputs.trackingDay,
                userPrice = p.unitPrice,
                lifetimeAggregates = p.lifetimeAggregates,
                dayDocs = dd
            )
            if (canon == null) base
            else when (canon.today.source) {
                FinancialSource.OPTION_B_CANONICAL -> {
                    val c = canon.today.canonical!!
                    val foldedToday = ledgers.value.firstOrNull { it.date == inputs.trackingDay }?.foldedIntoLifetime == true
                    val openCredit = canon.today.eligible && !foldedToday
                    base.copy(
                        spentToday = c.spent,
                        saved = c.saved,
                        budgetLeftToday = c.saved,
                        baselineSavedToday = c.baselineSaved,
                        savedLifetime = p.lifetimeAggregates.saved + (if (openCredit) c.saved else 0.0),
                        baselineSavedLifetime = p.lifetimeAggregates.baselineSaved + (if (openCredit) c.baselineSaved else 0.0),
                        todayAvailable = true,
                        todayUnresolved = canon.today.unresolved,
                    )
                }
                FinancialSource.MISSING_CANONICAL_LEDGER -> base.copy(
                    // Source activity exists but the authoritative ledger is gone —
                    // UNAVAILABLE, never a legacy fallback or a fabricated zero.
                    spentToday = 0.0,
                    saved = 0.0,
                    budgetLeftToday = 0.0,
                    baselineSavedToday = 0.0,
                    // Closed-day totals only: legacy-derived open-day credit must
                    // not leak into lifetime while today's owner is unknown.
                    savedLifetime = p.lifetimeAggregates.saved,
                    baselineSavedLifetime = p.lifetimeAggregates.baselineSaved,
                    todayAvailable = false,
                    todayUnresolved = null,
                )
                FinancialSource.NO_ACTIVITY -> base.copy(
                    spentToday = 0.0,
                    saved = 0.0,
                    budgetLeftToday = 0.0,
                    baselineSavedToday = 0.0,
                    savedLifetime = p.lifetimeAggregates.saved,
                    baselineSavedLifetime = p.lifetimeAggregates.baselineSaved,
                )
                else -> base
            }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    /**
     * OPTION B routing switch. When true AND the account's server-side
     * `financialMode == 'OPTION_B'`, every financial mutation routes through
     * [optionBGateway]. Production (Koin) enables it together with the real
     * gateway — routing is effectively per account, by server mode. The default
     * false only keeps unit tests that build a bare view model on the legacy path.
     */
    var optionBLedgerEnabled: Boolean = false

    /** Trusted write gateway (OPTION_B). Injected; never a direct Firestore write. */
    var optionBGateway: TrustedFinancial? = null

    private suspend fun optionBActive(uid: String): Boolean =
        optionBLedgerEnabled && currentFinancialMode(uid) == "OPTION_B"

    /**
     * MIGRATING/OPTION_B: the trusted function owns all financial state and the
     * rules deny direct client financial writes (parity with the web
     * `financialWritesLocked`). Independent of [optionBLedgerEnabled].
     */
    private suspend fun financialLocked(uid: String): Boolean =
        currentFinancialMode(uid).let { it == "MIGRATING" || it == "OPTION_B" }

    /**
     * The injected gateway, with every call stamped with the device's CURRENT
     * tracking date (parity with the web `trustedExecute`). The server has no
     * timezone for the user and accepts this, bounds-checked, as the user's
     * "today" instead of evaluating it in UTC.
     */
    private fun gateway(): TrustedFinancial {
        val inner = optionBGateway ?: error("OPTION_B requires the trusted financial gateway")
        return object : TrustedFinancial {
            override suspend fun execute(type: String, payload: Map<String, Any?>) =
                inner.execute(
                    type,
                    payload + mapOf(
                        "currentTrackingDate" to currentTrackingDateNow(),
                        "timeZone" to resolvedTimeZone().id
                    )
                )
        }
    }

    /** Same rule as [resolveTrackingDate], without its flow side effect. */
    private fun currentTrackingDateNow(): String = SmokingCalculator.getTrackingDate(
        clock.now(),
        userProfile.value?.dayStartHour ?: SmokingCalculator.DEFAULT_DAY_START_HOUR,
        timeZone = resolvedTimeZone()
    )

    private fun mutationBlocked(): Boolean {
        val profile = userProfile.value ?: return false
        val lease = profile.smokingMigrationLeaseUntil
        val leased = lease != null && lease.seconds * 1000 + lease.nanoseconds / 1_000_000 > clock.now().toEpochMilliseconds()
        if (!profile.deleting && !leased) return false
        setError(Exception(if (profile.deleting) "ACCOUNT_DELETING" else "MIGRATION_IN_PROGRESS"),
            if (profile.deleting) "Account deletion is in progress. Retry deletion from Settings." else "History migration is in progress. Try again shortly.")
        return true
    }


    /**
     * [onSuccess] receives the tracking date the increment was written to, so
     * Undo can reverse exactly that date (see [undoIncrement]).
     */
    fun increment(trackerId: String, onSuccess: (trackingDate: String) -> Unit = {}) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to update this count.")
            return
        }
        // Block writes until the profile sync resolves (or times out): before
        // the user's dayStartHour is known, a tap near a custom day boundary
        // would be dated with the default hour and land on the wrong
        // days/{date} document. Once loading clears (profile loaded OR 12s
        // timeout), taps proceed with the best-known hour.
        if (_loading.value && userProfile.value == null) {
            _error.value = "Still syncing your profile — try again in a moment."
            return
        }
        // The date is derived from the clock at THIS moment, never from the
        // (possibly stale) cached tracking day.
        val trackingDate = trackingDateForMutation()
        val price = userProfile.value?.unitPrice ?: 0.5
        val currentServer = latestServerCounts[trackerId] ?: 0.0

        var expectedBase = currentServer
        for (o in pendingOps) {
            if (o.trackingDate == trackingDate && o.trackerId == trackerId && !o.acknowledged) {
                expectedBase += o.delta
            }
        }

        val op = PendingOp(
            id = nextOpId(),
            trackerId = trackerId,
            delta = 1.0,
            trackingDate = trackingDate,
            targetCount = maxOf(0.0, expectedBase + 1.0)
        )
        pendingOps.add(op)
        publishCounterOverlay()

        viewModelScope.launch {
            counterWriteMutex.withLock {
                try {
                    // LEGACY writes return the day's committed rev; the op is
                    // acknowledged once a snapshot at/after it arrives. The
                    // parked OPTION_B route returns no rev -> target heuristic.
                    val committedRev: Int? = if (optionBActive(uid)) {
                        gateway().execute("COUNTER_INCREMENT", mapOf("operationId" to op.id, "date" to trackingDate, "trackerId" to trackerId, "delta" to 1.0, "defaultUnitPrice" to price))
                        null
                    } else {
                        registryRepository.updateLiveCounter(uid, trackerId, 1.0, trackingDate, price)
                    }
                    settleCounterOp(op, committedRev)
                    onSuccess(trackingDate)
                } catch (e: Exception) {
                    clearAckJob(op)
                    pendingOps.removeAll { it.id == op.id }
                    publishCounterOverlay()
                    setError(e, "Could not save that change. Your count was restored.")
                }
            }
        }
    }

    /**
     * Reverse one increment ON THE DATE IT WAS WRITTEN TO (F-01, web parity).
     *
     * Undo used to call [decrement], which re-derives the tracking date at tap
     * time: an increment at 05:59:58 (06:00 day start) undone at 06:00:02 hit
     * the NEW day - a silent no-op if it was still empty (the 0-count guard),
     * otherwise a decrement of the wrong day. Same date -> ordinary optimistic
     * decrement. Earlier date -> a direct write to that date; the repository's
     * late-write path reconciles a day that has meanwhile been closed/folded,
     * and the trusted backend accepts the previous date within its grace window.
     */
    fun undoIncrement(trackerId: String, originalTrackingDate: String? = null) {
        if (originalTrackingDate == null) return decrement(trackerId)
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to update this count.")
            return
        }
        if (_loading.value && userProfile.value == null) {
            _error.value = "Still syncing your profile — try again in a moment."
            return
        }
        if (trackingDateForMutation() == originalTrackingDate) return decrement(trackerId)
        val price = userProfile.value?.unitPrice ?: 0.5
        viewModelScope.launch {
            counterWriteMutex.withLock {
                try {
                    if (optionBActive(uid)) {
                        gateway().execute("COUNTER_DECREMENT", mapOf("operationId" to nextOpId(), "date" to originalTrackingDate, "trackerId" to trackerId, "delta" to -1.0, "defaultUnitPrice" to price))
                    } else {
                        registryRepository.updateLiveCounter(uid, trackerId, -1.0, originalTrackingDate, price)
                    }
                } catch (e: Exception) {
                    setError(e, "Could not undo that change. Edit the day in History instead.")
                }
            }
        }
    }

    fun decrement(trackerId: String) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if ((_activeCounts.value[trackerId] ?: 0.0) <= 0.0) return // Prevent negative counts
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to update this count.")
            return
        }
        if (_loading.value && userProfile.value == null) {
            _error.value = "Still syncing your profile — try again in a moment."
            return
        }
        val trackingDate = trackingDateForMutation()
        val price = userProfile.value?.unitPrice ?: 0.5
        val currentServer = latestServerCounts[trackerId] ?: 0.0

        var expectedBase = currentServer
        for (o in pendingOps) {
            if (o.trackingDate == trackingDate && o.trackerId == trackerId && !o.acknowledged) {
                expectedBase += o.delta
            }
        }

        val op = PendingOp(
            id = nextOpId(),
            trackerId = trackerId,
            delta = -1.0,
            trackingDate = trackingDate,
            targetCount = maxOf(0.0, expectedBase - 1.0)
        )
        pendingOps.add(op)
        publishCounterOverlay()

        viewModelScope.launch {
            counterWriteMutex.withLock {
                try {
                    val committedRev: Int? = if (optionBActive(uid)) {
                        gateway().execute("COUNTER_DECREMENT", mapOf("operationId" to op.id, "date" to trackingDate, "trackerId" to trackerId, "delta" to -1.0, "defaultUnitPrice" to price))
                        null
                    } else {
                        registryRepository.updateLiveCounter(uid, trackerId, -1.0, trackingDate, price)
                    }
                    settleCounterOp(op, committedRev)
                } catch (e: Exception) {
                    clearAckJob(op)
                    pendingOps.removeAll { it.id == op.id }
                    publishCounterOverlay()
                    setError(e, "Could not save that change. Your count was restored.")
                }
            }
        }
    }

    /**
     * Close the tracking day — a UX affordance only (see
     * RegistryRepository.closeDay). It never decides which date a count
     * belongs to; that already happened, at write time, in
     * increment/decrement above.
     */
    fun endDay() {
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to end the tracking day.")
            viewModelScope.launch { _endDayResult.emit(false) }
            return
        }
        // Same protection as increment/decrement: closing with an unknown
        // dayStartHour would archive the wrong day.
        if (_loading.value && userProfile.value == null) {
            _error.value = "Still syncing your profile — try again in a moment."
            viewModelScope.launch { _endDayResult.emit(false) }
            return
        }
        // Fresh derivation: closing must archive the day the clock says is
        // current, even if the cached tracking day has not caught up yet.
        val td = trackingDateForMutation()
        viewModelScope.launch {
            _endingDay.value = true
            try {
                // Wait for any in-flight counter writes to settle so the
                // server-side day document reflects all local increments
                // before closeDay evaluates hasOpenSession(day.counts).
                // Without this, a pending increment causes closeDay to
                // read stale server counts (still 0) and throw NOTHING_TO_ARCHIVE.
                counterWriteMutex.withLock {
                    if (optionBActive(uid)) {
                        // Deterministic id for "close this date": a retried request
                        // after a lost response stays idempotent (web parity).
                        gateway().execute("DAY_CLOSE", mapOf("operationId" to "close_$td", "date" to td))
                    } else {
                        registryRepository.closeDay(uid, td)
                    }
                }
                _endDayResult.emit(true)
            } catch (e: Exception) {
                setError(e, "Could not close the tracking day. Try again.")
                _endDayResult.emit(false)
            } finally {
                _endingDay.value = false
            }
        }
    }

    fun createManualEntry(date: String, counts: Map<String, Double>) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to save this entry.")
            return
        }
        // Backfill cannot run forward. Firestore rules only check the YYYY-MM-DD
        // pattern, so this is the last enforcement point before the write (the
        // web guards in RegistryService.createManualEntry for the same reason).
        // Compare against the freshly derived day, not the cached one.
        if (!SmokingCalculator.isBackfillDateAllowed(date, trackingDateForMutation())) {
            _error.value = "Pick today or an earlier date."
            return
        }
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    val opId = nextOpId()
                    val logId = "${date}-M-$opId"
                    gateway().execute("MANUAL_CREATE", mapOf(
                        "operationId" to opId, "date" to date, "logId" to logId, "counts" to counts,
                        "defaultUnitPrice" to (userProfile.value?.unitPrice ?: 0.5)
                    ))
                } else {
                    registryRepository.createManualEntry(uid, date, counts)
                }
            } catch (e: Exception) {
                setError(e, "Could not create the history entry. Try again.")
            }
        }
    }

    fun deleteLog(log: LogEntry, onSuccess: () -> Unit = {}) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to delete this entry.")
            return
        }
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    gateway().execute("MANUAL_DELETE", mapOf("operationId" to nextOpId(), "date" to log.logDate, "logId" to log.id, "defaultUnitPrice" to (userProfile.value?.unitPrice ?: 0.5)))
                } else {
                    registryRepository.deleteLog(uid, log.id)
                }
                if (authUser.value?.uid == uid) olderLogs.value = olderLogs.value.filterNot { it.id == log.id }
                onSuccess()
            } catch (e: Exception) {
                setError(e, "Could not delete the history entry. Try again.")
            }
        }
    }

    fun restoreLog(log: LogEntry) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to restore this entry.")
            return
        }
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    gateway().execute("MANUAL_RESTORE", mapOf("operationId" to nextOpId(), "date" to log.logDate, "logId" to log.id, "counts" to log.counts, "defaultUnitPrice" to (userProfile.value?.unitPrice ?: 0.5)))
                } else {
                    registryRepository.restoreLog(uid, log)
                }
                if (authUser.value?.uid == uid) olderLogs.value = (olderLogs.value + log).distinctBy { it.id }
            } catch (e: Exception) {
                setError(e, "Could not restore the history entry. Try again.")
            }
        }
    }

    /**
     * Returns false when the tracker was rejected up-front (cap, blocked,
     * offline, signed out, blank name) so the caller keeps its form open (F-09) - the
     * sheet used to close as if the tracker had been saved. True means the
     * write was started; a later failure still surfaces via [error].
     */
    fun addTracker(config: TrackerConfig): Boolean {
        if (mutationBlocked()) return false
        val uid = authUser.value?.uid ?: return false
        // The Firestore cache is memory-only (SEC-01): a write queued offline is
        // lost, without any error, if the process dies before reconnecting.
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to add a tracker.")
            return false
        }
        val currentConfigs = configs.value
        // Client-side cap matching firestore.rules' trackerSnapshots bound
        // (AUD-005) so a 9th tracker is rejected up-front instead of failing a
        // later day write with permission-denied.
        if (currentConfigs.size >= MAX_TRACKERS) {
            _error.value = "You can track up to $MAX_TRACKERS counters at once."
            return false
        }
        val nextOrder = if (currentConfigs.isEmpty()) 0 else currentConfigs.maxOf { it.order } + 1
        val sanitized = config.copy(
            name = InputSanitizer.trackerName(config.name),
            limit = config.limit.coerceIn(0, 10_000),
            pricePerUnit = config.pricePerUnit?.takeIf { it.isFinite() }?.coerceIn(0.0, 1_000.0),
            baseline = config.baseline?.coerceIn(0, 10_000)
        )
        if (sanitized.name.isBlank()) return false

        viewModelScope.launch {
            try {
                registryRepository.addConfig(uid, sanitized.copy(order = nextOrder))
            } catch (e: Exception) {
                setError(e, "Could not add the tracker. Try again.")
            }
        }
        return true
    }

    fun updateTracker(config: TrackerConfig) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to update this tracker.")
            return
        }
        val sanitized = config.copy(
            name = InputSanitizer.trackerName(config.name),
            limit = config.limit.coerceIn(0, 10_000),
            pricePerUnit = config.pricePerUnit?.takeIf { it.isFinite() }?.coerceIn(0.0, 1_000.0),
            baseline = config.baseline?.coerceIn(0, 10_000)
        )
        if (sanitized.name.isBlank()) return
        viewModelScope.launch {
            try {
                // Restamp today's open-day snapshot with the edited config
                // (DOM-02). MIGRATING/OPTION_B accounts cannot write `days`
                // directly (rules lock financial state): skip the restamp so
                // the config edit itself succeeds (Phase 2 D4, dormant parity).
                val trackingDate = if (financialLocked(uid)) null else trackingDateForMutation()
                val price = userProfile.value?.unitPrice ?: 0.5
                registryRepository.updateConfig(uid, sanitized, trackingDate, price)
            } catch (e: Exception) {
                setError(e, "Could not update the tracker. Try again.")
            }
        }
    }

    fun deleteTracker(configId: String) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to delete this tracker.")
            return
        }
        // Fresh derivation: hasOpenSession must evaluate the day the clock
        // says is current, not a possibly stale cached tracking day.
        val trackingDate = trackingDateForMutation()
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    // The backend deletes the config and drops the tracker from the
                    // current open day + ledger (historical days keep frozen state).
                    gateway().execute("TRACKER_DELETE", mapOf(
                        "operationId" to "del_${configId}_$trackingDate", "date" to trackingDate, "trackerId" to configId,
                    ))
                } else {
                    registryRepository.deleteConfig(uid, configId, trackingDate)
                }
            } catch (e: Exception) {
                setError(e, "Could not delete the tracker. Try again.")
            }
        }
    }

    fun reorderTracker(index: Int, up: Boolean) {
        if (mutationBlocked()) return
        val list = configs.value.toMutableList()
        if (up && index > 0) {
            val c1 = list[index]
            val c2 = list[index - 1]
            reorderTracker(c1.id, index - 1, c2.id, index)
        } else if (!up && index < list.size - 1) {
            val c1 = list[index]
            val c2 = list[index + 1]
            reorderTracker(c1.id, index + 1, c2.id, index)
        }
    }

    private fun reorderTracker(configId1: String, order1: Int, configId2: String, order2: Int) {
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to reorder trackers.")
            return
        }
        viewModelScope.launch {
            try {
                registryRepository.reorderConfigs(uid, configId1, order1, configId2, order2)
            } catch (e: Exception) {
                setError(e, "Could not reorder trackers. Try again.")
            }
        }
    }

    fun updateLog(logId: String, counts: Map<String, Double>) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to save this change.")
            return
        }
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    val date = logs.value.firstOrNull { it.id == logId }?.logDate
                        ?: registryRepository.getLogDate(uid, logId)
                        ?: throw IllegalStateException("LOG_NOT_FOUND")
                    gateway().execute("MANUAL_UPDATE", mapOf(
                        "operationId" to nextOpId(), "date" to date, "logId" to logId, "counts" to counts,
                    ))
                } else {
                    registryRepository.updateHistoricalLog(uid, logId, counts)
                }
                if (olderLogs.value.any { it.id == logId }) {
                    val updated = registryRepository.getHistoricalLog(uid, logId)
                    if (authUser.value?.uid == uid && updated != null) {
                        olderLogs.value = olderLogs.value.map { if (it.id == logId) updated else it }
                    }
                }
            } catch (e: Exception) {
                setError(e, "Could not update the history entry. Try again.")
            }
        }
    }

    /** Edit a closed `days/{date}` record — the dated-model equivalent of [updateLog]. */
    fun updateDayRecord(date: String, counts: Map<String, Double>) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to save this change.")
            return
        }
        viewModelScope.launch {
            try {
                if (optionBActive(uid)) {
                    gateway().execute("HISTORICAL_DAY_UPDATE", mapOf(
                        "operationId" to nextOpId(), "date" to date, "counts" to counts,
                    ))
                } else {
                    registryRepository.updateHistoricalDay(uid, date, counts)
                }
                if (olderDays.value.any { it.date == date }) {
                    val updated = registryRepository.getHistoricalDay(uid, date)
                    if (authUser.value?.uid == uid && updated != null) {
                        olderDays.value = olderDays.value.map { if (it.date == date) updated else it }
                    }
                }
            } catch (e: Exception) {
                setError(e, "Could not update the history entry. Try again.")
            }
        }
    }

    fun updateAvatar(avatar: String?) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to change your photo.")
            return
        }
        viewModelScope.launch {
            try {
                registryRepository.updateAvatar(uid, avatar)
            } catch (e: Exception) {
                setError(e, "Could not update your avatar. Try again.")
            }
        }
    }

    fun updateProfile(updater: (UserProfile) -> UserProfile) {
        if (mutationBlocked()) return
        val uid = authUser.value?.uid ?: return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to change your settings.")
            return
        }
        viewModelScope.launch {
            profileWriteMutex.withLock {
                val current = lastSubmittedProfile ?: userProfile.value ?: return@withLock
                val updated = updater(current)
                try {
                    registryRepository.updateProfileSettings(uid, updated)
                    lastSubmittedProfile = updated
                } catch (e: Exception) {
                    lastSubmittedProfile = userProfile.value
                    setError(e, "Could not update settings. Try again.")
                }
            }
        }
    }

    /** Compares only the fields [RegistryRepository.updateProfileSettings] writes. */
    private fun sameSettings(a: UserProfile, b: UserProfile): Boolean =
        a.name == b.name &&
            a.accent == b.accent &&
            a.widgetSize == b.widgetSize &&
            a.purchaseType == b.purchaseType &&
            a.unitPrice == b.unitPrice &&
            a.pouchPrice == b.pouchPrice &&
            a.estimatedYield == b.estimatedYield &&
            a.dayStartHour == b.dayStartHour &&
            a.timeZone == b.timeZone

    fun updateDisplayName(name: String) {
        if (mutationBlocked()) return
        if (!networkObserver.isOnline.value) {
            setError(Exception("offline"), "Connect to the internet to change your settings.")
            return
        }
        viewModelScope.launch {
            authRepository.updateDisplayName(name)
                .onFailure { setError(it, "Could not update your display name. Try again.") }
        }
    }

    private fun setError(throwable: Throwable, fallback: String) {
        _error.value = RegistryErrorMapper.map(throwable, fallback)
    }

    fun clearError() {
        _error.value = null
    }

    /**
     * Export state for the UI — idle by default, Exporting while the complete
     * snapshot is being read, Ready with the built artifact.
     */
    private val _exportState = MutableStateFlow<ExportState>(ExportState.Idle)
    val exportState: StateFlow<ExportState> = _exportState.asStateFlow()

    /**
     * Reads a complete, unbounded export snapshot from the repository (NOT
     * the bounded live-query collections), then builds the requested format.
     * Strictly read-only — does not close days, reconcile, migrate, or write.
     */
    fun exportData(format: ExportFormat) {
        val uid = authUser.value?.uid
        if (uid == null) {
            _exportState.value = ExportState.Error("Sign in to export your data.")
            return
        }
        viewModelScope.launch {
            _exportState.value = ExportState.Exporting
            try {
                val snapshot = registryRepository.readCompleteExportSnapshot(uid)
                val unitPrice = userProfile.value?.unitPrice ?: 0.5
                val result = when (format) {
                    ExportFormat.JSON -> ExportBuilder.buildJson(
                        snapshot.profile, snapshot.profileMeta, snapshot.configs,
                        snapshot.days, snapshot.logs,
                        financialMode = snapshot.sourceFinancialMode, ledgers = snapshot.ledgers,
                    )
                    ExportFormat.CSV -> ExportBuilder.buildCsv(
                        snapshot.profile, snapshot.configs, snapshot.days, snapshot.logs, unitPrice,
                        financialMode = snapshot.sourceFinancialMode, ledgers = snapshot.ledgers,
                    )
                }
                _exportState.value = ExportState.Ready(
                    result, format, stable = snapshot.consistency?.stable != false,
                )
            } catch (e: Exception) {
                _exportState.value = ExportState.Error(
                    e.message ?: "Could not export your data. Try again."
                )
            }
        }
    }

    fun clearExportState() {
        _exportState.value = ExportState.Idle
    }

    fun setExportError(message: String) {
        _exportState.value = ExportState.Error(message)
    }
}
