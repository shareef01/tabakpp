package com.tabakpp.app.data

import com.tabakpp.app.domain.CompleteExportSnapshot
import com.tabakpp.app.domain.ProfileMetaExport
import com.tabakpp.app.domain.exportFingerprint
import com.tabakpp.app.domain.readConsistentExport
import com.tabakpp.app.domain.RegistryMutations
import com.tabakpp.app.domain.SmokingCalculator
import com.tabakpp.app.domain.HistoryCursor
import com.tabakpp.app.domain.HistoryPage
import dev.gitlive.firebase.firestore.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlin.time.Clock
import kotlinx.serialization.Serializable

/** Minimal projection used to read `users/{uid}.financialMode` without touching UserProfile. */
@Serializable
private data class FinancialModeDoc(val financialMode: String = "LEGACY", val deleting: Boolean = false)

@Serializable
private data class DayStatusBackfill(val afterDate: String = "", val complete: Boolean = false)

/** Schema version marking the dated-daily-document migration. */
private const val CURRENT_SCHEMA_VERSION = 2

/** Every subcollection under `users/{uid}` (firestore.rules match blocks). */
internal val USER_SUBCOLLECTIONS = listOf(
    "configs", "logs", "days", "meta", "dailyFinancials", "financialOperations",
)

private fun nowTimestamp(): Timestamp {
    val ms = Clock.System.now().toEpochMilliseconds()
    return Timestamp(ms / 1000, ((ms % 1000) * 1_000_000).toInt())
}

/**
 * ## Data model
 *
 * `users/{uid}/days/{YYYY-MM-DD}` is the dated daily-document model (item 1):
 * every count always belongs to an explicit tracking date decided AT WRITE
 * TIME by the caller, never to a mutable "current session" bucket that can
 * outlive the day it started on. "Close day" only marks a day complete and
 * folds its stamped credit into `lifetimeAggregates`; it is never what
 * decides which date a count belongs to.
 *
 * `users/{uid}/logs/{logId}` is the pre-existing ledger, kept for backward
 * compatibility: legacy day archives (`{date}_DAY`, no longer created by
 * updated clients) and manual backfill entries (still created here).
 *
 * `users/{uid}` no longer carries `activeCounts` for updated clients (item
 * 12) — see [migrateLegacyActiveCounts]. `avatar` moved to
 * `users/{uid}/meta/profile` — see [migrateAvatarToProfileMeta]/[updateAvatar].
 */
class FirebaseRegistryRepository(
    private val firestore: FirebaseFirestore,
    /** Trusted server-side wipe for locked accounts; injectable for tests. */
    private val deleteAccountDataRemotely: suspend () -> Unit = ::callDeleteAccountData,
) : RegistryRepository {

    private val BATCH_LIMIT = 400

    override suspend fun getHistoricalDay(uid: String, date: String): DayDocument? =
        decodeDayDocument(firestore.collection("users").document(uid).collection("days").document(date).get())

    override suspend fun getHistoricalLog(uid: String, id: String): LogEntry? =
        decodeLogEntry(firestore.collection("users").document(uid).collection("logs").document(id).get())

    override suspend fun fetchOlderDays(uid: String, cursor: HistoryCursor?, pageSize: Int): HistoryPage<DayDocument> {
        require(pageSize in 1..400)
        val ref = firestore.collection("users").document(uid).collection("days")
        var query = ref.orderBy("date", Direction.DESCENDING).limit(pageSize.toLong())
        if (cursor != null) query = query.startAfter(cursor.date)
        val docs = query.get().documents
        val items = docs.mapNotNull { decodeDayDocument(it) }
        return HistoryPage(items, docs.lastOrNull()?.let { HistoryCursor(it.id, it.id) }, docs.size == pageSize)
    }

    override suspend fun fetchOlderLogs(uid: String, cursor: HistoryCursor?, pageSize: Int): HistoryPage<LogEntry> {
        require(pageSize in 1..400)
        val ref = firestore.collection("users").document(uid).collection("logs")
        var query = ref.orderBy("logDate", Direction.DESCENDING).orderBy("__name__", Direction.DESCENDING).limit(pageSize.toLong())
        if (cursor != null) query = query.startAfter(cursor.date, cursor.id)
        val docs = query.get().documents
        val items = docs.mapNotNull { decodeLogEntry(it) }
        val last = docs.lastOrNull()
        return HistoryPage(items, last?.let { HistoryCursor(it.get<String>("logDate"), it.id) }, docs.size == pageSize)
    }

    override fun subscribeToUserProfile(uid: String): Flow<UserProfile?> {
        return firestore.collection("users").document(uid).snapshots().map {
            if (it.exists) it.data<UserProfile>() else null
        }
    }

    /** Same document as [subscribeToUserProfile] — the SDK shares one watch target. */
    override fun subscribeToFinancialMode(uid: String): Flow<String> {
        return firestore.collection("users").document(uid).snapshots().map {
            if (it.exists) it.data<FinancialModeDoc>().financialMode else "LEGACY"
        }
    }

    override fun subscribeToConfigs(uid: String): Flow<List<TrackerConfig>> {
        return firestore.collection("users").document(uid).collection("configs")
            .orderBy("order")
            .snapshots()
            .map { it.documents.map { doc -> doc.data<TrackerConfig>().copy(id = doc.id) } }
    }

    override fun subscribeToLogs(uid: String): Flow<List<LogEntry>> {
        return firestore.collection("users").document(uid).collection("logs")
            .orderBy("logDate", Direction.DESCENDING)
            .limit(LIVE_LOG_QUERY_LIMIT)
            .snapshots()
            .map { snap -> snap.documents.mapNotNull { doc -> decodeLogEntry(doc) } }
    }

    override fun subscribeToDay(uid: String, date: String): Flow<DayDocument?> {
        return firestore.collection("users").document(uid).collection("days").document(date)
            .snapshots()
            .map { if (it.exists) decodeDayDocument(it) else null }
    }

    /**
     * IR-01: request metadata-only updates (`snapshots(true)` = include
     * metadata changes). Without it the SDK does not emit the transition
     * `hasPendingWrites: true -> false` (or `fromCache: true -> false` when the
     * data is unchanged), so the ViewModel could not order `rev` strictly on
     * server-confirmed snapshots. Android's cache is in-memory
     * (`persistenceEnabled = false`), but the same `fromCache`/pending metadata
     * contract applies.
     */
    override fun subscribeToDaySnapshots(uid: String, date: String): Flow<DaySnapshot> {
        return firestore.collection("users").document(uid).collection("days").document(date)
            .snapshots(true) // includeMetadataChanges
            .map { snap ->
                DaySnapshot(
                    day = if (snap.exists) decodeDayDocument(snap) else null,
                    fromCache = snap.metadata.isFromCache,
                    hasPendingWrites = snap.metadata.hasPendingWrites,
                )
            }
    }

    override fun subscribeToDays(uid: String): Flow<List<DayDocument>> {
        return firestore.collection("users").document(uid).collection("days")
            .orderBy("date", Direction.DESCENDING)
            .limit(LIVE_DAYS_QUERY_LIMIT)
            .snapshots()
            .map { snap -> snap.documents.mapNotNull { doc -> decodeDayDocument(doc) } }
    }

    /**
     * Canonical OPTION B daily ledgers (bounded recent window — the Web
     * equivalent uses 400 docs). The trusted callable is the only writer.
     */
    override fun subscribeToLedgers(uid: String): Flow<List<DailyFinancialRecord>> {
        return firestore.collection("users").document(uid).collection("dailyFinancials")
            .orderBy("date", Direction.DESCENDING)
            .limit(LIVE_DAYS_QUERY_LIMIT)
            .snapshots()
            .map { snap -> snap.documents.mapNotNull { doc -> decodeLedger(doc) } }
    }

    private fun decodeLedger(doc: DocumentSnapshot): DailyFinancialRecord? {
        return try {
            if (doc.exists) doc.data<DailyFinancialRecord>().copy(date = doc.id) else null
        } catch (e: Exception) {
            null
        }
    }

    override fun subscribeToProfileExtra(uid: String): Flow<ProfileExtra?> {
        return firestore.collection("users").document(uid).collection("meta").document("profile")
            .snapshots()
            .map { if (it.exists) it.data<ProfileExtra>() else null }
    }

    private suspend fun listConfigIds(uid: String): List<String> {
        return firestore.collection("users").document(uid).collection("configs")
            .get()
            .documents.map { it.id }
    }

    private suspend fun getConfigsOnce(uid: String): List<TrackerConfig> {
        return firestore.collection("users").document(uid).collection("configs")
            .orderBy("order")
            .get()
            .documents.map { doc -> doc.data<TrackerConfig>().copy(id = doc.id) }
    }

    /**
     * Paginated full-history read for logs — NOT the bounded live
     * listener (which uses limit(LIVE_LOG_QUERY_LIMIT)). Paginates to stay
     * under Firestore's 1MB response cap on heavy accounts.
     */
    private suspend fun getAllLogsOnce(uid: String): List<LogEntry> {
        val out = mutableListOf<LogEntry>()
        var lastDoc: DocumentSnapshot? = null
        while (true) {
            val query = firestore.collection("users").document(uid).collection("logs")
                .orderBy("logDate", Direction.DESCENDING)
                .limit(BATCH_LIMIT.toLong())
            val snap = if (lastDoc != null) query.startAfter(lastDoc).get() else query.get()
            val docs = snap.documents
            if (docs.isEmpty()) break
            docs.mapNotNull { doc -> decodeLogEntry(doc) }.let { out.addAll(it) }
            if (docs.size < BATCH_LIMIT) break
            lastDoc = docs.last()
        }
        return out
    }

    private fun decodeLogEntry(doc: DocumentSnapshot): LogEntry? {
        return try {
            doc.data<LogEntry>().copy(id = doc.id)
        } catch (_: Exception) {
            // Legacy/partial docs must not crash the signed-in shell.
            null
        }
    }

    private fun decodeDayDocument(doc: DocumentSnapshot): DayDocument? {
        return try {
            doc.data<DayDocument>().copy(date = doc.id)
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Decode a day snapshot that is about to be written back. A document that
     * EXISTS but cannot be decoded must fail the write: treating it as missing
     * would make the caller `set()` a fresh day over it and drop every other
     * tracker's counts and snapshots (audit F-03).
     */
    private fun decodeExistingDay(snap: DocumentSnapshot): DayDocument? {
        if (!snap.exists) return null
        return decodeDayDocument(snap) ?: throw IllegalStateException("DAY_DECODE_FAILED")
    }

    /**
     * Counter tap on a CLOSED day. The day's snapshots decide the money; when
     * the day was already folded, lifetimeAggregates moves by exactly the
     * credit delta (as in [updateHistoricalDay]). All reads happen before any
     * write.
     *
     * Existing stamps stay frozen. A tracker not yet stamped on the day is
     * stamped now from its live config, exactly as its first tap on an open day
     * would have (TABAK-001, web parity); firestore.rules allow only that one
     * added stamp. A minus tap on an unstamped tracker is a no-op. A tracker
     * that already has a count but no stamp (pre-stamp legacy data) is still
     * refused with DAY_CLOSED_NO_SNAPSHOT.
     */
    private suspend fun Transaction.applyLateCounterWrite(
        uid: String,
        dayRef: DocumentReference,
        day: DayDocument,
        trackerId: String,
        delta: Double,
        config: TrackerConfig,
        defaultUnitPrice: Double
    ): Int {
        val isNewStamp = trackerId !in day.trackerSnapshots
        // A count without a stamp is pre-stamp legacy data: stamping it now
        // would price those earlier units at today's config. Keep refusing.
        if (isNewStamp && (day.counts[trackerId] ?: 0.0) > 0.0) throw IllegalStateException("DAY_CLOSED_NO_SNAPSHOT")
        // No write for these no-ops; report the current revision so the
        // optimistic op can settle against the snapshot that already shows it.
        if (isNewStamp && delta <= 0.0) return normalizeDayRev(day.rev)
        if (isNewStamp && day.trackerSnapshots.size >= 8) throw IllegalStateException("TRACKER_LIMIT")
        val snapshots = if (isNewStamp) {
            day.trackerSnapshots + (trackerId to SmokingCalculator.buildTrackerSnapshot(config, defaultUnitPrice))
        } else day.trackerSnapshots
        val counts = day.counts + (trackerId to maxOf(0.0, (day.counts[trackerId] ?: 0.0) + delta))
        if (SmokingCalculator.countsEqual(counts, day.counts)) return normalizeDayRev(day.rev)
        SmokingCalculator.requireHistoricalPrices(counts, snapshots)
        val newCredit = SmokingCalculator.computeDayCredit(counts, snapshots)
        val rev = nextDayRev(day.rev)

        if (day.foldedIntoLifetime) {
            val userRef = firestore.collection("users").document(uid)
            val userSnap = get(userRef)
            if (userSnap.exists) {
                val current = userSnap.data<UserProfile>().lifetimeAggregates
                val oldCredit = day.aggregateCredit ?: LifetimeAggregates()
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to SmokingCalculator.roundMoney(current.saved - oldCredit.saved + newCredit.saved)
                    "lifetimeAggregates.wasted" to SmokingCalculator.roundMoney(current.wasted - oldCredit.wasted + newCredit.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(current.smokingUnits, oldCredit.smokingUnits, newCredit.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to SmokingCalculator.roundMoney(current.baselineSaved - oldCredit.baselineSaved + newCredit.baselineSaved)
                }
            }
        }
        updateFields(dayRef) {
            "counts" to counts
            "aggregateCredit" to newCredit
            "updatedTrackerId" to trackerId
            "updatedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
            "rev" to rev
            if (isNewStamp) "trackerSnapshots" to snapshots
        }
        return rev
    }

    /** Re-read configs by id inside a transaction (client SDK cannot query in a tx). */
    private suspend fun Transaction.loadConfigs(
        configsRef: CollectionReference,
        configIds: List<String>
    ): List<TrackerConfig> {
        return configIds.mapNotNull { id ->
            val snap = get(configsRef.document(id))
            if (snap.exists) snap.data<TrackerConfig>().copy(id = id) else null
        }
    }

    /**
     * Paginated full-history read for day documents — NOT the bounded live
     * listener (which uses limit(LIVE_DAYS_QUERY_LIMIT)). Paginates to stay
     * under Firestore's 1MB response cap.
     */
    private suspend fun getAllDaysOnce(uid: String): List<DayDocument> {
        val out = mutableListOf<DayDocument>()
        var lastDoc: DocumentSnapshot? = null
        while (true) {
            val query = firestore.collection("users").document(uid).collection("days")
                .orderBy("date", Direction.DESCENDING)
                .limit(BATCH_LIMIT.toLong())
            val snap = if (lastDoc != null) query.startAfter(lastDoc).get() else query.get()
            val docs = snap.documents
            if (docs.isEmpty()) break
            docs.mapNotNull { doc -> decodeDayDocument(doc) }.let { out.addAll(it) }
            if (docs.size < BATCH_LIMIT) break
            lastDoc = docs.last()
        }
        return out
    }

    /**
     * Profile and financial mode from ONE read of `users/{uid}`, so an export
     * never pairs a profile with a mode that was switched in between.
     */
    private suspend fun getExportProfileOnce(uid: String): Pair<UserProfile?, String> {
        val snap = firestore.collection("users").document(uid).get()
        if (!snap.exists) return null to "LEGACY"
        val profile = try {
            snap.data<UserProfile>()
        } catch (_: Exception) {
            null
        }
        return profile to snap.data<FinancialModeDoc>().financialMode
    }

    private suspend fun getProfileExtraOnce(uid: String): ProfileExtra? {
        val snap = firestore.collection("users").document(uid).collection("meta").document("profile").get()
        return if (snap.exists) {
            try {
                snap.data<ProfileExtra>()
            } catch (_: Exception) {
                null
            }
        } else null
    }

    /**
     * Read-only complete snapshot of all user data for export.
     *
     * Uses unbounded, paginated reads — NOT the bounded live-query collections
     * (limit(1200) for logs, limit(400) for days). Safe to call from ViewModel
     * without triggering migrations, day-close, or any writes.
     *
     * Retried when another device changes the account mid-export; see
     * [readConsistentExport].
     */
    override suspend fun readCompleteExportSnapshot(uid: String): CompleteExportSnapshot =
        readConsistentExport(
            readOnce = { readExportSnapshotOnce(uid) },
            readFingerprint = {
                val (profile, mode) = getExportProfileOnce(uid)
                exportFingerprint(profile, mode)
            },
        )

    /** One sequential, unbounded, read-only pass over every exported collection. */
    private suspend fun readExportSnapshotOnce(uid: String): CompleteExportSnapshot {
        val (profile, mode) = getExportProfileOnce(uid)
        val profileExtra = getProfileExtraOnce(uid)
        val configs = getConfigsOnce(uid)
        val days = getAllDaysOnce(uid)
        val logs = getAllLogsOnce(uid)
        // Canonical ledgers: full paginated history (the live listener is
        // bounded), read only for accounts that have them (web parity).
        val ledgers = if (mode == "LEGACY") emptyList() else getAllLedgersOnce(uid)
        return CompleteExportSnapshot(
            generatedAt = kotlin.time.Clock.System.now().toString(),
            profile = profile,
            profileMeta = profileExtra?.let { ProfileMetaExport(it.avatar) },
            configs = configs,
            days = days,
            logs = logs,
            ledgers = ledgers,
            sourceFinancialMode = mode,
        )
    }

    private suspend fun getAllLedgersOnce(uid: String): List<DailyFinancialRecord> {
        val out = mutableListOf<DailyFinancialRecord>()
        var lastDoc: DocumentSnapshot? = null
        while (true) {
            val query = firestore.collection("users").document(uid).collection("dailyFinancials")
                .orderBy("date", Direction.DESCENDING)
                .limit(BATCH_LIMIT.toLong())
            val snap = if (lastDoc != null) query.startAfter(lastDoc).get() else query.get()
            val docs = snap.documents
            if (docs.isEmpty()) break
            docs.mapNotNull { doc -> decodeLedger(doc) }.let { out.addAll(it) }
            if (docs.size < BATCH_LIMIT) break
            lastDoc = docs.last()
        }
        return out
    }

    override suspend fun updateLiveCounter(
        uid: String,
        trackerId: String,
        delta: Double,
        trackingDate: String,
        defaultUnitPrice: Double
    ): Int {
        val configRef = firestore.collection("users").document(uid).collection("configs").document(trackerId)
        val dayRef = firestore.collection("users").document(uid).collection("days").document(trackingDate)

        return firestore.runTransaction {
            val configSnap = get(configRef)
            if (!configSnap.exists) throw Exception("CONFIG_NOT_FOUND")
            val config = configSnap.data<TrackerConfig>().copy(id = trackerId)

            val daySnap = get(dayRef)
            val existing = decodeExistingDay(daySnap)
            if (existing?.status == "closed") {
                // Late write: closing a day (manually, or by another device whose
                // clock is ahead) must not stop the user logging it. Web parity:
                // RegistryService.adjustCounter → applyLateCounterWrite.
                return@runTransaction applyLateCounterWrite(uid, dayRef, existing, trackerId, delta, config, defaultUnitPrice)
            }
            if (trackerId !in (existing?.trackerSnapshots ?: emptyMap()) && (existing?.trackerSnapshots?.size ?: 0) >= 8) throw Exception("TRACKER_LIMIT")

            val counts = (existing?.counts ?: emptyMap()).toMutableMap()
            counts[trackerId] = maxOf(0.0, (counts[trackerId] ?: 0.0) + delta)
            val trackerSnapshots = (existing?.trackerSnapshots ?: emptyMap()) +
                (trackerId to SmokingCalculator.buildTrackerSnapshot(config, defaultUnitPrice))
            val credit = SmokingCalculator.computeDayCredit(counts, trackerSnapshots, defaultUnitPrice)
            // Monotonic write revision (web parity): returned to the caller so
            // the optimistic-op ledger can acknowledge on snapshot rev >= this.
            val rev = nextDayRev(existing?.rev)

            // Match the web RegistryService.adjustCounter: use update() for
            // existing docs (field-level patch only) and set() for new docs.
            //
            // CRITICAL (item 4): Timestamp.ServerTimestamp cannot survive
            // @Serializable data class round-tripping through
            // BaseTimestampOrLongSerializer — it is serialized as null (see
            // GitLive issue #666). So new-day creation uses set() with concrete
            // now() timestamps, then updateFields to overwrite createdAt/updatedAt
            // with server sentinels in the same transaction. This matches the
            // web code's `transaction.set(dayRef, { ...payload, createdAt:
            // serverTimestamp() })` pattern where serverTimestamp() is a native
            // Firestore sentinel that stays intact through the JS SDK's
            // serialization path.
            val serverTs = Timestamp.ServerTimestamp as BaseTimestamp
            val now = nowTimestamp()
            if (existing == null) {
                // New day: use set() to create the document.
                //
                // CRITICAL (item 4): Timestamp.ServerTimestamp cannot survive
                // @Serializable data class round-tripping through
                // BaseTimestampOrLongSerializer — it is serialized as null (see
                // GitLive issue #666). So we create the doc with a concrete
                // client-side now() for createdAt, then immediately overwrite
                // BOTH createdAt and updatedAt with server sentinels via
                // updateFields in the same transaction. This matches the web
                // code's `transaction.set(dayRef, { ...payload, createdAt:
                // serverTimestamp() })` pattern, where serverTimestamp() is a
                // native Firestore sentinel that survives the JS SDK's
                // serialization path intact.
                set(dayRef, DayDocument(
                    date = trackingDate,
                    updatedTrackerId = trackerId,
                    counts = counts,
                    trackerSnapshots = trackerSnapshots,
                    aggregateCredit = credit,
                    status = "open",
                    foldedIntoLifetime = false,
                    legacyMigrationApplied = false,
                    createdAt = now,
                    updatedAt = now,
                    closedAt = null,
                    rev = rev
                ))
                // Overwrite createdAt + updatedAt with real server sentinels.
                // updateFields passes them through the native FieldValue path,
                // not through @Serializable, so the sentinel is preserved.
                updateFields(dayRef) {
                    "createdAt" to serverTs
                    "updatedAt" to serverTs
                }
            } else {
                updateFields(dayRef) {
                    "counts" to counts
                    "updatedTrackerId" to trackerId
                    "trackerSnapshots" to trackerSnapshots
                    "aggregateCredit" to credit
                    "updatedAt" to serverTs
                    "rev" to rev
                }
            }
            rev
        }
    }

    override suspend fun closeDay(uid: String, date: String) {
        closeDay(uid, date, false)
    }

    private suspend fun closeDay(uid: String, date: String, allowEmpty: Boolean) {
        val userRef = firestore.collection("users").document(uid)
        val dayRef = userRef.collection("days").document(date)

        firestore.runTransaction {
            val daySnap = get(dayRef)
            if (!daySnap.exists) throw Exception("NOTHING_TO_ARCHIVE")
            val day = decodeDayDocument(daySnap) ?: throw Exception("NOTHING_TO_ARCHIVE")
            // A day doc that exists IS a recorded day, even with all-zero counts
            // (increment-then-decrement, or the last tracker removed after
            // activity). Closing it must fold its stamped credit, which a
            // zero-count day still carries as target-based `saved` (AUD-006).
            // Reconcile passes allowEmpty=true so such days close; an explicit
            // user "End day" with nothing open still throws NOTHING_TO_ARCHIVE.
            if (!allowEmpty && !SmokingCalculator.hasOpenSession(day.counts)) throw Exception("NOTHING_TO_ARCHIVE")

            if (day.foldedIntoLifetime) {
                if (day.status != "closed") {
                    updateFields(dayRef) {
                        "status" to "closed"
                        "closedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                        "rev" to nextDayRev(day.rev)
                    }
                }
                return@runTransaction
            }

            val userSnap = get(userRef)
            val profile = if (userSnap.exists) userSnap.data<UserProfile>() else UserProfile()
            val credit = day.aggregateCredit ?: LifetimeAggregates()

            updateFields(dayRef) {
                "status" to "closed"
                "foldedIntoLifetime" to true
                "closedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                "rev" to nextDayRev(day.rev)
            }
            updateFields(userRef) {
                "lifetimeAggregates.saved" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.saved + credit.saved)
                "lifetimeAggregates.wasted" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.wasted + credit.wasted)
                "lifetimeAggregates.smokingUnits" to (profile.lifetimeAggregates.smokingUnits + credit.smokingUnits)
                "lifetimeAggregates.baselineSaved" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.baselineSaved + credit.baselineSaved)
            }
        }
    }

    /**
     * Batched stale-day reconciliation (AUD-010). After the one-time status
     * backfill, queries only `status == "open"`
     * day documents (single-field equality, auto-indexed — web parity with
     * RegistryService.reconcileStaleDays), so the read cost is the number of open
     * days, not the length of the account's history (audit 2026-11-12 TABAK-003:
     * the previous full ascending scan billed every day doc on each start and,
     * past its 2000-doc cap, never reached recent stale days). Bounded by a page
     * size and a hard page cap; best-effort per day so one failure does not
     * abort the rest.
     */
    override suspend fun reconcileStaleDays(uid: String, currentTrackingDate: String) {
        var canReconcile = true
        try {
            canReconcile = backfillDayStatus(uid)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Retry from the last completed page on the next reconciliation.
        }
        // A tombstoned account (mid-wipe, or a wiped account whose login removal
        // failed) rejects every write these paths make; stop before issuing
        // denials. The trusted delete path owns cleanup for locked accounts.
        if (!canReconcile) return
        for (date in listStaleOpenDays(uid, currentTrackingDate)) {
            try {
                closeDay(uid, date, true)
            } catch (_: Exception) {
                // Best-effort — one failure must not block the rest.
            }
        }
    }

    /** Returns false when the profile is tombstoned (nothing may write); true otherwise. */
    private suspend fun backfillDayStatus(uid: String): Boolean {
        val user = firestore.collection("users").document(uid)
        val marker = user.collection("meta").document("dayStatusBackfill")
        val days = user.collection("days")
        val pageSize = 200
        repeat(10) {
            val progress = marker.get().let { if (it.exists) it.data<DayStatusBackfill>() else DayStatusBackfill() }
            if (progress.complete) return true
            if (it == 0) {
                val profileSnap = user.get()
                val info = if (profileSnap.exists) profileSnap.data<FinancialModeDoc>() else FinancialModeDoc()
                if (info.deleting) return false
                // Locked accounts skip the marker write (the trusted route owns
                // their financial state) but still reconcile stale days.
                if (info.financialMode in setOf("MIGRATING", "OPTION_B")) return true
            }
            var query = days.orderBy("date", Direction.ASCENDING).limit(pageSize.toLong())
            if (progress.afterDate.isNotEmpty()) query = query.startAfterFieldValues { add(progress.afterDate) }
            val docs = query.get(Source.SERVER).documents
            for (day in docs) {
                if (day.contains("status")) continue
                firestore.runTransaction {
                    val latest = get(day.reference)
                    if (latest.exists && !latest.contains("status")) {
                        val decoded = runCatching { latest.data<DayDocument>() }.getOrNull()
                        if (decoded != null) {
                            updateFields(day.reference) {
                                "status" to "open"
                                "rev" to nextDayRev(decoded.rev)
                            }
                        } else {
                            updateFields(day.reference) { "status" to "open" }
                        }
                    }
                }
            }
            val next = DayStatusBackfill(
                afterDate = docs.lastOrNull()?.get<String>("date") ?: progress.afterDate,
                complete = docs.size < pageSize,
            )
            val advanced = firestore.runTransaction {
                val current = get(marker).let { if (it.exists) it.data<DayStatusBackfill>() else DayStatusBackfill() }
                if (current != progress) return@runTransaction false
                set(marker, next)
                true
            }
            if (!advanced || next.complete) return true
        }
        return true
    }

    override suspend fun listStaleOpenDays(uid: String, currentTrackingDate: String): List<String> {
        val daysCollection = firestore.collection("users").document(uid).collection("days")
        val pageSize = 200L
        val maxPages = 10 // ≤2000 open days per call — bounded, resumable on the next call
        val stale = mutableListOf<String>()
        var lastDoc: DocumentSnapshot? = null
        var page = 0
        while (page < maxPages) {
            page++
            // No explicit orderBy: an equality-only query is ordered by document
            // id, and a day doc's id IS its date (rules: d.date == dateParam), so
            // results arrive in ascending date order — which the early return
            // below relies on. Adding orderBy("date") would need a composite index.
            var query: Query = daysCollection
                .where { "status" equalTo "open" }
                .limit(pageSize)
            if (lastDoc != null) query = query.startAfter(lastDoc!!)
            val snap = try {
                query.get()
            } catch (_: Exception) {
                return stale
            }
            val docs = snap.documents
            if (docs.isEmpty()) return stale
            for (doc in docs) {
                val day = decodeDayDocument(doc) ?: continue
                if (day.status != "open") continue
                // Ascending (document-id = date) order: no later document can be stale.
                if (day.date >= currentTrackingDate) return stale
                stale.add(day.date)
            }
            lastDoc = docs.lastOrNull() ?: return stale
            if (docs.size < pageSize) return stale
        }
        return stale
    }

    override suspend fun updateHistoricalDay(uid: String, date: String, counts: Map<String, Double>) {
        val userRef = firestore.collection("users").document(uid)
        val dayRef = userRef.collection("days").document(date)
        val normalized = InputSanitizer.validateCounts(counts) // rejects, never filters (TABAK-005)

        firestore.runTransaction {
            val daySnap = get(dayRef)
            if (!daySnap.exists) throw Exception("DAY_NOT_FOUND")
            val day = decodeDayDocument(daySnap) ?: throw Exception("DAY_NOT_FOUND")

            val filteredNormalized = normalized.filter { (id, v) ->
                v > 0.0 || id in day.counts || id in day.trackerSnapshots
            }
            val mergedCounts = day.counts + filteredNormalized
            if (SmokingCalculator.countsEqual(mergedCounts, day.counts)) return@runTransaction
            SmokingCalculator.requireHistoricalPrices(mergedCounts, day.trackerSnapshots)
            val newCredit = SmokingCalculator.computeDayCredit(mergedCounts, day.trackerSnapshots)

            if (day.foldedIntoLifetime) {
                val oldCredit = day.aggregateCredit ?: LifetimeAggregates()
                val userSnap = get(userRef)
                if (userSnap.exists) {
                    val profile = userSnap.data<UserProfile>()
                    updateFields(userRef) {
                        "lifetimeAggregates.saved" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.saved - oldCredit.saved + newCredit.saved)
                        "lifetimeAggregates.wasted" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.wasted - oldCredit.wasted + newCredit.wasted)
                        "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(profile.lifetimeAggregates.smokingUnits, oldCredit.smokingUnits, newCredit.smokingUnits)
                        "lifetimeAggregates.baselineSaved" to SmokingCalculator.roundMoney(profile.lifetimeAggregates.baselineSaved - oldCredit.baselineSaved + newCredit.baselineSaved)
                    }
                }
            }

            updateFields(dayRef) {
                "counts" to mergedCounts
                "aggregateCredit" to newCredit
                "updatedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                "rev" to nextDayRev(day.rev)
            }
        }
    }

    /** Apply a fenced claim in resumable per-tracker transactions.
     * Closed or full targets become recovery logs whose historical money is unknown. */
    private suspend fun applyLegacyClaim(
        uid: String, date: String, claimed: Map<String, Double>, price: Double, claimId: String,
        configs: Map<String, TrackerConfig>
    ) {
        val userRef = firestore.collection("users").document(uid)
        val dayRef = userRef.collection("days").document(date)
        claimed.keys.sorted().forEachIndexed { index, id ->
            val marker = userRef.collection("meta").document("legacy_${date}_${claimId}_$index")
            val logRef = userRef.collection("logs").document("${date}_LEGACY_${claimId}_$index")
            firestore.runTransaction {
                if (get(marker).exists) return@runTransaction
                val daySnap = get(dayRef)
                val day = decodeExistingDay(daySnap)
                val previous = day?.trackerSnapshots ?: emptyMap()
                val config = configs[id] ?: TrackerConfig(id, "Removed tracker", 0, 0,
                    type = TrackerType.SIMPLE, isFinanciallyTracked = false)
                if (day?.status != "closed" && (day?.counts?.get(id) ?: 0.0) + claimed.getValue(id) <= 10000
                    && (id in previous || previous.size < 8)) {
                    val counts = (day?.counts ?: emptyMap()) + (id to ((day?.counts?.get(id) ?: 0.0) + claimed.getValue(id)))
                    val snapshots = previous + (id to (previous[id] ?: SmokingCalculator.buildTrackerSnapshot(config, price)))
                    val credit = SmokingCalculator.computeDayCredit(counts, snapshots)
                    if (day == null) {
                        // status is explicit (not the model default) so the
                        // `status == "open"` reconcile query always matches it.
                        set(dayRef, DayDocument(date = date, counts = counts, trackerSnapshots = snapshots,
                            aggregateCredit = credit, status = "open", updatedTrackerId = id,
                            createdAt = nowTimestamp(), updatedAt = nowTimestamp(), rev = 1))
                    } else {
                        updateFields(dayRef) {
                            "counts" to counts
                            "trackerSnapshots" to snapshots
                            "aggregateCredit" to credit
                            "updatedTrackerId" to id
                            "updatedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                            "rev" to nextDayRev(day.rev)
                        }
                    }
                    set(marker, LegacyMigrationMarker(date))
                } else {
                    val existing = get(logRef)
                    val user = get(userRef)
                    if (existing.exists) throw IllegalStateException("LEGACY_RECOVERY_CONFLICT")
                    val counts = mapOf(id to claimed.getValue(id))
                    val snapshots = mapOf(id to SmokingCalculator.buildTrackerSnapshot(
                        config.copy(limit = 0, baseline = null, pricePerUnit = 0.0, isFinanciallyTracked = false), 0.0))
                    val credit = SmokingCalculator.computeDayCredit(counts, snapshots)
                    set(logRef, LogEntry(id = logRef.id, logDate = date, counts = counts, trackerSnapshots = snapshots,
                        aggregateCredit = credit, origin = "LEGACY_RECOVERY", economicStatus = "UNKNOWN", clientTimestamp = nowTimestamp()))
                    set(marker, LegacyMigrationMarker(date))
                    updateFields(userRef) {
                        "lifetimeAggregates.smokingUnits" to (user.data<UserProfile>().lifetimeAggregates.smokingUnits + credit.smokingUnits)
                    }
                }
            }
        }
    }
    override suspend fun migrateLegacyActiveCounts(uid: String) {
        val userRef = firestore.collection("users").document(uid)
        data class Claim(val counts: Map<String, Double>, val date: String, val id: String, val price: Double)
        fun newId() = kotlin.random.Random.nextBytes(16).joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }
        var claim: Claim? = null
        firestore.runTransaction {
            claim = null // A retry may observe a claim already completed by another client.
            val snap = get(userRef)
            if (!snap.exists) return@runTransaction
            val profile = snap.data<UserProfile>()
            // Tombstoned profile: mid-wipe, or a wiped account whose login
            // removal failed and is being retried. The rules allow only a pure
            // `deleting` update on it, so any migration write would be denied
            // and surface as a misleading "Could not prepare your profile".
            if (profile.deleting) return@runTransaction
            val pending = InputSanitizer.counts(profile.migratingLegacyCounts)
            if (profile.migratingLegacyDate != null && SmokingCalculator.hasOpenSession(pending)) {
                if (profile.migratingLegacyId == null) {
                    val day = get(userRef.collection("days").document(profile.migratingLegacyDate))
                    if (day.exists && decodeDayDocument(day)?.legacyMigrationApplied == true) {
                        updateFields(userRef) {
                            "migratingLegacyCounts" to FieldValue.delete
                            "migratingLegacyDate" to FieldValue.delete
                            "migratingLegacyId" to FieldValue.delete
                            "migratingLegacyVersion" to FieldValue.delete
                            "migratingLegacyUnitPrice" to FieldValue.delete
                        }
                        return@runTransaction
                    }
                }
                val id = profile.migratingLegacyId ?: newId()
                val price = profile.migratingLegacyUnitPrice ?: profile.unitPrice
                updateFields(userRef) {
                    "migratingLegacyId" to id
                    "migratingLegacyVersion" to 3
                    "migratingLegacyUnitPrice" to price
                }
                claim = Claim(pending, profile.migratingLegacyDate, id, price)
                return@runTransaction
            }
            val legacy = InputSanitizer.counts(profile.activeCounts)
            if (!SmokingCalculator.hasOpenSession(legacy)) {
                if (profile.schemaVersion < CURRENT_SCHEMA_VERSION || profile.migratingLegacyVersion != null) {
                    updateFields(userRef) {
                        "schemaVersion" to CURRENT_SCHEMA_VERSION
                        "activeCounts" to FieldValue.delete
                        "migratingLegacyCounts" to FieldValue.delete
                        "migratingLegacyDate" to FieldValue.delete
                        "migratingLegacyId" to FieldValue.delete
                        "migratingLegacyVersion" to FieldValue.delete
                        "migratingLegacyUnitPrice" to FieldValue.delete
                    }
                }
                return@runTransaction
            }
            val date = SmokingCalculator.getTrackingDate(Clock.System.now(), profile.dayStartHour)
            val id = newId()
            updateFields(userRef) {
                "schemaVersion" to CURRENT_SCHEMA_VERSION
                "activeCounts" to FieldValue.delete
                "migratingLegacyCounts" to legacy
                "migratingLegacyDate" to date
                "migratingLegacyId" to id
                "migratingLegacyVersion" to 3
                "migratingLegacyUnitPrice" to profile.unitPrice
            }
            claim = Claim(legacy, date, id, profile.unitPrice)
        }
        val resolved = claim ?: return
        val configs = getConfigsOnce(uid).associateBy { it.id }
        applyLegacyClaim(uid, resolved.date, resolved.counts, resolved.price, resolved.id, configs)
        firestore.runTransaction {
            val user = get(userRef)
            val dayRef = userRef.collection("days").document(resolved.date)
            val day = get(dayRef)
            if (!user.exists || user.data<UserProfile>().migratingLegacyId != resolved.id) return@runTransaction
            updateFields(userRef) {
                "migratingLegacyCounts" to FieldValue.delete
                "migratingLegacyDate" to FieldValue.delete
                "migratingLegacyId" to FieldValue.delete
                "migratingLegacyVersion" to FieldValue.delete
                "migratingLegacyUnitPrice" to FieldValue.delete
            }
            val decodedDay = if (day.exists) decodeDayDocument(day) else null
            if (decodedDay != null && decodedDay.status != "closed") {
                updateFields(dayRef) {
                    "legacyMigrationApplied" to true
                    "rev" to nextDayRev(decodedDay.rev)
                }
            }
        }
    }

    override suspend fun migrateAvatarToProfileMeta(uid: String) {
        val userRef = firestore.collection("users").document(uid)
        val snap = userRef.get()
        if (!snap.exists) return
        val profile = snap.data<UserProfile>()
        if (profile.deleting) return
        val avatar = profile.avatar ?: return

        val metaRef = userRef.collection("meta").document("profile")
        try {
            val metaSnap = metaRef.get()
            if (!metaSnap.exists || metaSnap.data<ProfileExtra>().avatar == null) {
                metaRef.set(ProfileExtra(avatar = avatar), merge = true)
            }
            userRef.updateFields { "avatar" to FieldValue.delete }
        } catch (_: Exception) {
            // Decorative metadata migration — safe to catch and ignore
        }
    }

    override suspend fun updateAvatar(uid: String, avatar: String?) {
        val userRef = firestore.collection("users").document(uid)
        userRef.collection("meta").document("profile").set(ProfileExtra(avatar = avatar), merge = true)
        try {
            userRef.updateFields { "avatar" to FieldValue.delete }
        } catch (_: Exception) {
            // Already gone.
        }
    }

    override suspend fun createManualEntry(uid: String, date: String, counts: Map<String, Double>) {
        if (!SmokingCalculator.isValidDate(date)) {
            throw Exception("INVALID_DATE")
        }
        val userRef = firestore.collection("users").document(uid)
        val configsRef = userRef.collection("configs")
        val logsRef = userRef.collection("logs")
        val configIds = listConfigIds(uid)
        val normalized = InputSanitizer.validateCounts(counts) // rejects, never filters (TABAK-005)
        if (configIds.size > 8) throw IllegalStateException("TRACKER_LIMIT")
        if (normalized.any { (id, value) -> value > 0 && id !in configIds }) throw IllegalStateException("INVALID_TRACKER")

        firestore.runTransaction {
            val userSnap = get(userRef)
            val profile = userSnap.data<UserProfile>()
            val configs = loadConfigs(configsRef, configIds)

            val trackerSnapshots = configs.associate { it.id to SmokingCalculator.buildTrackerSnapshot(it, profile.unitPrice) }
            val credit = SmokingCalculator.computeDayCredit(normalized, trackerSnapshots)
            val agg = RegistryMutations.applyCredit(profile.lifetimeAggregates, credit)
            val now = Clock.System.now().toEpochMilliseconds()
            val entropy = kotlin.random.Random.nextBytes(4).joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }
            val logId = "${date}_M${now}_$entropy"

            val logEntry = LogEntry(
                id = logId,
                logDate = date,
                counts = normalized,
                isManual = true,
                origin = "MANUAL_ENTRY",
                aggregateCredit = credit,
                trackerSnapshots = trackerSnapshots,
                clientTimestamp = Timestamp(now / 1000, ((now % 1000) * 1_000_000).toInt())
            )

            set(logsRef.document(logId), logEntry)
            updateFields(userRef) {
                "lifetimeAggregates.saved" to agg.saved
                "lifetimeAggregates.wasted" to agg.wasted
                "lifetimeAggregates.smokingUnits" to agg.smokingUnits
                "lifetimeAggregates.baselineSaved" to agg.baselineSaved
            }
        }
    }

    /**
     * OPTION B atomic ledger write (parity with web `DailyLedger.createManualLog`).
     * Source log + canonical ledger + (when folded) lifetime + idempotency receipt
     * commit together or not at all. `operationId` makes the logical action
     * request-idempotent. Local only — not called by production flows.
     */
    override suspend fun createManualLogAtomic(
        uid: String,
        logId: String,
        date: String,
        counts: Map<String, Double>,
        snapshots: Map<String, TrackerSnapshot>,
        defaultUnitPrice: Double,
        operationId: String
    ) {
        if (!SmokingCalculator.isValidDate(date)) throw Exception("INVALID_DATE")
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        val logRef = userRef.collection("logs").document(logId)
        val receiptRef = userRef.collection("financialOperations").document(operationId)
        val normalized = InputSanitizer.validateCounts(counts) // rejects, never filters (TABAK-005)
        val fingerprint = "createManualLog|$date|$logId|" +
            normalized.entries.sortedBy { it.key }.joinToString(",") { "${it.key}=${it.value}" }

        firestore.runTransaction {
            val receiptSnap = get(receiptRef)
            val ledgerSnap = get(ledgerRef)
            val userSnap = get(userRef)
            val logSnap = get(logRef)

            if (receiptSnap.exists) {
                val stored = receiptSnap.data<FinancialOperationReceipt>().payloadFingerprint
                if (stored != fingerprint) throw Exception("OPERATION_CONFLICT")
                return@runTransaction
            }
            if (logSnap.exists) throw Exception("LOG_EXISTS")

            val existing = if (ledgerSnap.exists) ledgerSnap.data<DailyFinancialRecord>() else null
            val oldCounts = existing?.countsByTracker ?: emptyMap()
            val newCounts = addCounts(oldCounts, normalized)
            val mergedSnapshots = (existing?.snapshots ?: emptyMap()) + snapshots
            val oldCredit = existing?.canonicalCredit ?: LifetimeAggregates()
            val newCredit = SmokingCalculator.computeDayCredit(newCounts, mergedSnapshots, defaultUnitPrice)
            val logOwnCredit = SmokingCalculator.computeDayCredit(normalized, snapshots, defaultUnitPrice)
            val folded = existing?.foldedIntoLifetime == true

            set(logRef, LogEntry(
                id = logId,
                logDate = date,
                counts = normalized,
                isManual = true,
                origin = "MANUAL_ENTRY",
                // Per-log stamp is consumption-only; the day-level `saved` lives on the ledger.
                aggregateCredit = LifetimeAggregates(
                    saved = 0.0,
                    wasted = logOwnCredit.wasted,
                    smokingUnits = logOwnCredit.smokingUnits,
                    baselineSaved = 0.0
                )
            ))
            set(ledgerRef, DailyFinancialRecord(
                date = date,
                countsByTracker = newCounts,
                snapshots = mergedSnapshots,
                canonicalCredit = newCredit,
                ledgerSchemaVersion = 2,
                ambiguous = existing?.ambiguous ?: false,
                missingConfig = existing?.missingConfig ?: emptyList(),
                foldedIntoLifetime = folded,
                migratedFromLegacy = existing?.migratedFromLegacy ?: false
            ))
            if (folded && userSnap.exists) {
                val profile = userSnap.data<UserProfile>()
                val cur = profile.lifetimeAggregates
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to (cur.saved - oldCredit.saved + newCredit.saved)
                    "lifetimeAggregates.wasted" to (cur.wasted - oldCredit.wasted + newCredit.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(cur.smokingUnits, oldCredit.smokingUnits, newCredit.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to (cur.baselineSaved - oldCredit.baselineSaved + newCredit.baselineSaved)
                }
            }
            set(receiptRef, FinancialOperationReceipt(
                operationId = operationId,
                operationType = "createManualLog",
                sourceDocumentPath = logRef.path,
                trackingDate = date,
                payloadFingerprint = fingerprint,
                resultStatus = "OK"
            ))
        }
    }

    /** Element-wise count addition (Kotlin's `Map + Map` replaces duplicate keys). */
    private fun addCounts(a: Map<String, Double>, b: Map<String, Double>): Map<String, Double> =
        (a.keys + b.keys)
            .associateWith { maxOf(0.0, (a[it] ?: 0.0) + (b[it] ?: 0.0)) }
            .filterValues { it > 0.0 }

    /** Recompute a date's canonical ledger from an (optional) prior record + a delta. */
    private fun deriveLedgerRecord(
        date: String,
        existing: DailyFinancialRecord?,
        deltaCounts: Map<String, Double>,
        extraSnapshots: Map<String, TrackerSnapshot>,
        defaultUnitPrice: Double
    ): Pair<DailyFinancialRecord, LifetimeAggregates> {
        val oldCounts = existing?.countsByTracker ?: emptyMap()
        val newCounts = addCounts(oldCounts, deltaCounts)
        val snapshots = (existing?.snapshots ?: emptyMap()) + extraSnapshots
        val oldCredit = existing?.canonicalCredit ?: LifetimeAggregates()
        val newCredit = SmokingCalculator.computeDayCredit(newCounts, snapshots, defaultUnitPrice)
        val rec = DailyFinancialRecord(
            date = date,
            countsByTracker = newCounts,
            snapshots = snapshots,
            canonicalCredit = newCredit,
            ledgerSchemaVersion = 2,
            ambiguous = existing?.ambiguous ?: false,
            missingConfig = existing?.missingConfig ?: emptyList(),
            foldedIntoLifetime = existing?.foldedIntoLifetime == true,
            migratedFromLegacy = existing?.migratedFromLegacy ?: false
        )
        return rec to oldCredit
    }

    private fun ledgerFingerprint(type: String, vararg parts: String): String =
        type + "|" + parts.joinToString("|")

    override suspend fun updateManualLogAtomic(
        uid: String,
        logId: String,
        date: String,
        counts: Map<String, Double>,
        snapshots: Map<String, TrackerSnapshot>,
        defaultUnitPrice: Double,
        operationId: String
    ) {
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        val logRef = userRef.collection("logs").document(logId)
        val receiptRef = userRef.collection("financialOperations").document(operationId)
        val normalized = InputSanitizer.validateCounts(counts) // rejects, never filters (TABAK-005)
        val fingerprint = ledgerFingerprint("updateManualLog", date, logId,
            normalized.entries.sortedBy { it.key }.joinToString(",") { "${it.key}=${it.value}" })

        firestore.runTransaction {
            val receiptSnap = get(receiptRef)
            val ledgerSnap = get(ledgerRef)
            val userSnap = get(userRef)
            val logSnap = get(logRef)
            if (receiptSnap.exists) {
                if (receiptSnap.data<FinancialOperationReceipt>().payloadFingerprint != fingerprint) throw Exception("OPERATION_CONFLICT")
                return@runTransaction
            }
            if (!logSnap.exists) throw Exception("LOG_NOT_FOUND")
            val oldLogCounts = logSnap.data<LogEntry>().counts
            val delta = (oldLogCounts.keys + normalized.keys).associateWith {
                (normalized[it] ?: 0.0) - (oldLogCounts[it] ?: 0.0)
            }
            val existing = if (ledgerSnap.exists) ledgerSnap.data<DailyFinancialRecord>() else null
            val (rec, oldCredit) = deriveLedgerRecord(date, existing, delta, snapshots, defaultUnitPrice)
            val logOwn = SmokingCalculator.computeDayCredit(normalized, snapshots, defaultUnitPrice)

            updateFields(logRef) {
                "counts" to normalized
                "aggregateCredit.saved" to 0.0
                "aggregateCredit.wasted" to logOwn.wasted
                "aggregateCredit.smokingUnits" to logOwn.smokingUnits
                "aggregateCredit.baselineSaved" to 0.0
            }
            set(ledgerRef, rec)
            if (rec.foldedIntoLifetime && userSnap.exists) {
                val cur = userSnap.data<UserProfile>().lifetimeAggregates
                val n = rec.canonicalCredit
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to (cur.saved - oldCredit.saved + n.saved)
                    "lifetimeAggregates.wasted" to (cur.wasted - oldCredit.wasted + n.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(cur.smokingUnits, oldCredit.smokingUnits, n.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to (cur.baselineSaved - oldCredit.baselineSaved + n.baselineSaved)
                }
            }
            set(receiptRef, FinancialOperationReceipt(
                operationId = operationId, operationType = "updateManualLog",
                sourceDocumentPath = logRef.path, trackingDate = date,
                payloadFingerprint = fingerprint, resultStatus = "OK"
            ))
        }
    }

    override suspend fun deleteManualLogAtomic(uid: String, logId: String, date: String, defaultUnitPrice: Double, operationId: String) {
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        val logRef = userRef.collection("logs").document(logId)
        val receiptRef = userRef.collection("financialOperations").document(operationId)
        val fingerprint = ledgerFingerprint("deleteManualLog", date, logId)

        firestore.runTransaction {
            val receiptSnap = get(receiptRef)
            val ledgerSnap = get(ledgerRef)
            val userSnap = get(userRef)
            val logSnap = get(logRef)
            if (receiptSnap.exists) {
                if (receiptSnap.data<FinancialOperationReceipt>().payloadFingerprint != fingerprint) throw Exception("OPERATION_CONFLICT")
                return@runTransaction
            }
            if (!logSnap.exists) return@runTransaction
            val oldLogCounts = logSnap.data<LogEntry>().counts
            val delta = oldLogCounts.mapValues { -it.value }
            val existing = if (ledgerSnap.exists) ledgerSnap.data<DailyFinancialRecord>() else null
            val (rec, oldCredit) = deriveLedgerRecord(date, existing, delta, emptyMap(), defaultUnitPrice)

            delete(logRef)
            set(ledgerRef, rec)
            if (rec.foldedIntoLifetime && userSnap.exists) {
                val cur = userSnap.data<UserProfile>().lifetimeAggregates
                val n = rec.canonicalCredit
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to (cur.saved - oldCredit.saved + n.saved)
                    "lifetimeAggregates.wasted" to (cur.wasted - oldCredit.wasted + n.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(cur.smokingUnits, oldCredit.smokingUnits, n.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to (cur.baselineSaved - oldCredit.baselineSaved + n.baselineSaved)
                }
            }
            set(receiptRef, FinancialOperationReceipt(
                operationId = operationId, operationType = "deleteManualLog",
                sourceDocumentPath = logRef.path, trackingDate = date,
                payloadFingerprint = fingerprint, resultStatus = "OK"
            ))
        }
    }

    override suspend fun restoreManualLogAtomic(uid: String, log: LogEntry, defaultUnitPrice: Double, operationId: String) {
        val date = log.logDate
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        val logRef = userRef.collection("logs").document(log.id)
        val receiptRef = userRef.collection("financialOperations").document(operationId)
        val counts = InputSanitizer.counts(log.counts)
        val fingerprint = ledgerFingerprint("restoreManualLog", date, log.id,
            counts.entries.sortedBy { it.key }.joinToString(",") { "${it.key}=${it.value}" })

        firestore.runTransaction {
            val receiptSnap = get(receiptRef)
            val ledgerSnap = get(ledgerRef)
            val userSnap = get(userRef)
            val logSnap = get(logRef)
            if (receiptSnap.exists) {
                if (receiptSnap.data<FinancialOperationReceipt>().payloadFingerprint != fingerprint) throw Exception("OPERATION_CONFLICT")
                return@runTransaction
            }
            if (logSnap.exists) return@runTransaction
            val existing = if (ledgerSnap.exists) ledgerSnap.data<DailyFinancialRecord>() else null
            val (rec, oldCredit) = deriveLedgerRecord(date, existing, counts, emptyMap(), defaultUnitPrice)
            val logOwn = SmokingCalculator.computeDayCredit(counts, existing?.snapshots ?: emptyMap(), defaultUnitPrice)

            set(logRef, LogEntry(
                id = log.id, logDate = date, counts = counts, isManual = true, origin = "MANUAL_ENTRY",
                aggregateCredit = LifetimeAggregates(saved = 0.0, wasted = logOwn.wasted, smokingUnits = logOwn.smokingUnits, baselineSaved = 0.0)
            ))
            set(ledgerRef, rec)
            if (rec.foldedIntoLifetime && userSnap.exists) {
                val cur = userSnap.data<UserProfile>().lifetimeAggregates
                val n = rec.canonicalCredit
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to (cur.saved - oldCredit.saved + n.saved)
                    "lifetimeAggregates.wasted" to (cur.wasted - oldCredit.wasted + n.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(cur.smokingUnits, oldCredit.smokingUnits, n.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to (cur.baselineSaved - oldCredit.baselineSaved + n.baselineSaved)
                }
            }
            set(receiptRef, FinancialOperationReceipt(
                operationId = operationId, operationType = "restoreManualLog",
                sourceDocumentPath = logRef.path, trackingDate = date,
                payloadFingerprint = fingerprint, resultStatus = "OK"
            ))
        }
    }

    override suspend fun adjustCounterAtomic(
        uid: String,
        date: String,
        trackerId: String,
        delta: Double,
        snapshots: Map<String, TrackerSnapshot>,
        defaultUnitPrice: Double,
        operationId: String
    ) {
        if (!SmokingCalculator.isValidDate(date)) throw Exception("INVALID_TRACKING_DATE")
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        val dayRef = userRef.collection("days").document(date)
        val receiptRef = userRef.collection("financialOperations").document(operationId)
        val fingerprint = ledgerFingerprint("adjustCounter", date, trackerId, delta.toString())

        firestore.runTransaction {
            val receiptSnap = get(receiptRef)
            val ledgerSnap = get(ledgerRef)
            val userSnap = get(userRef)
            val daySnap = get(dayRef)
            if (receiptSnap.exists) {
                if (receiptSnap.data<FinancialOperationReceipt>().payloadFingerprint != fingerprint) throw Exception("OPERATION_CONFLICT")
                return@runTransaction
            }
            val day = if (daySnap.exists) daySnap.data<DayDocument>() else null
            if (day?.status == "closed") throw Exception("DAY_CLOSED")

            val dayCounts = (day?.counts ?: emptyMap()).toMutableMap()
            val next = maxOf(0.0, (dayCounts[trackerId] ?: 0.0) + delta)
            if (next > 0.0) dayCounts[trackerId] = next else dayCounts.remove(trackerId)
            val daySnapshots = (day?.trackerSnapshots ?: emptyMap()) + snapshots

            val existing = if (ledgerSnap.exists) ledgerSnap.data<DailyFinancialRecord>() else null
            val (rec, oldCredit) = deriveLedgerRecord(date, existing, mapOf(trackerId to delta), snapshots, defaultUnitPrice)

            val now = nowTimestamp()
            val serverTs = Timestamp.ServerTimestamp as BaseTimestamp
            val rev = nextDayRev(day?.rev)
            if (daySnap.exists) {
                updateFields(dayRef) {
                    "counts" to dayCounts
                    "trackerSnapshots" to daySnapshots
                    "status" to "open"
                    "updatedAt" to serverTs
                    "rev" to rev
                }
            } else {
                set(dayRef, DayDocument(
                    date = date,
                    counts = dayCounts,
                    trackerSnapshots = daySnapshots,
                    aggregateCredit = rec.canonicalCredit,
                    status = "open",
                    legacyMigrationApplied = false,
                    foldedIntoLifetime = false,
                    createdAt = now,
                    updatedAt = now,
                    closedAt = null,
                    rev = rev
                ))
                updateFields(dayRef) {
                    "createdAt" to serverTs
                    "updatedAt" to serverTs
                }
            }
            set(ledgerRef, rec)
            if (rec.foldedIntoLifetime && userSnap.exists) {
                val cur = userSnap.data<UserProfile>().lifetimeAggregates
                val n = rec.canonicalCredit
                updateFields(userRef) {
                    "lifetimeAggregates.saved" to (cur.saved - oldCredit.saved + n.saved)
                    "lifetimeAggregates.wasted" to (cur.wasted - oldCredit.wasted + n.wasted)
                    "lifetimeAggregates.smokingUnits" to SmokingCalculator.nextLifetimeSmokingUnits(cur.smokingUnits, oldCredit.smokingUnits, n.smokingUnits)
                    "lifetimeAggregates.baselineSaved" to (cur.baselineSaved - oldCredit.baselineSaved + n.baselineSaved)
                }
            }
            set(receiptRef, FinancialOperationReceipt(
                operationId = operationId, operationType = "adjustCounter",
                sourceDocumentPath = dayRef.path, trackingDate = date,
                payloadFingerprint = fingerprint, resultStatus = "OK"
            ))
        }
    }

    override suspend fun foldLedgerIntoLifetime(uid: String, date: String) {
        val userRef = firestore.collection("users").document(uid)
        val ledgerRef = userRef.collection("dailyFinancials").document(date)
        firestore.runTransaction {
            val ledgerSnap = get(ledgerRef)
            if (!ledgerSnap.exists) throw Exception("NOTHING_TO_ARCHIVE")
            val ledger = ledgerSnap.data<DailyFinancialRecord>()
            if (ledger.foldedIntoLifetime) return@runTransaction
            val userSnap = get(userRef)
            if (!userSnap.exists) return@runTransaction
            val cur = userSnap.data<UserProfile>().lifetimeAggregates
            val c = ledger.canonicalCredit
            updateFields(ledgerRef) { "foldedIntoLifetime" to true }
            updateFields(userRef) {
                "lifetimeAggregates.saved" to (cur.saved + c.saved)
                "lifetimeAggregates.wasted" to (cur.wasted + c.wasted)
                "lifetimeAggregates.smokingUnits" to (cur.smokingUnits + c.smokingUnits)
                "lifetimeAggregates.baselineSaved" to (cur.baselineSaved + c.baselineSaved)
            }
        }
    }

    override suspend fun getLogDate(uid: String, logId: String): String? {
        val snap = firestore.collection("users").document(uid).collection("logs").document(logId).get()
        return if (snap.exists) snap.get<String?>("logDate") else null
    }

    override suspend fun getFinancialMode(uid: String): String {
        val snap = firestore.collection("users").document(uid).get()
        if (!snap.exists) return "LEGACY"
        return snap.data<FinancialModeDoc>().financialMode
    }

    override suspend fun deleteLog(uid: String, logId: String) {
        val userRef = firestore.collection("users").document(uid)
        val configsRef = userRef.collection("configs")
        val logRef = userRef.collection("logs").document(logId)
        val configIds = listConfigIds(uid)

        firestore.runTransaction {
            val logSnap = get(logRef)
            if (!logSnap.exists) return@runTransaction
            val logEntry = decodeLogEntry(logSnap) ?: throw Exception("LOG_NOT_FOUND")

            val userSnap = get(userRef)
            val profile = userSnap.data<UserProfile>()
            val configs = loadConfigs(configsRef, configIds)

            val credit = RegistryMutations.resolveContribution(
                logEntry.aggregateCredit,
                logEntry.counts,
                configs,
                profile.unitPrice
            )
            val agg = RegistryMutations.applyDebit(profile.lifetimeAggregates, credit)

            delete(logRef)
            updateFields(userRef) {
                "lifetimeAggregates.saved" to agg.saved
                "lifetimeAggregates.wasted" to agg.wasted
                "lifetimeAggregates.smokingUnits" to agg.smokingUnits
                "lifetimeAggregates.baselineSaved" to agg.baselineSaved
            }
        }
    }

    override suspend fun restoreLog(uid: String, log: LogEntry) {
        val userRef = firestore.collection("users").document(uid)
        val configsRef = userRef.collection("configs")
        val logRef = userRef.collection("logs").document(log.id)
        val configIds = listConfigIds(uid)
        // Web parity: reject a malformed stored count map instead of silently
        // filtering it while still crediting the full stored stamp (DOM-07).
        val normalized = log.copy(counts = InputSanitizer.validateCounts(log.counts))

        firestore.runTransaction {
            val existing = get(logRef)
            if (existing.exists) return@runTransaction

            val userSnap = get(userRef)
            val profile = userSnap.data<UserProfile>()
            val configs = loadConfigs(configsRef, configIds)

            val credit = RegistryMutations.resolveContribution(
                normalized.aggregateCredit,
                normalized.counts,
                configs,
                profile.unitPrice
            )
            val stamped = normalized.copy(aggregateCredit = credit)
            val agg = RegistryMutations.applyCredit(profile.lifetimeAggregates, credit)

            set(logRef, stamped)
            updateFields(userRef) {
                "lifetimeAggregates.saved" to agg.saved
                "lifetimeAggregates.wasted" to agg.wasted
                "lifetimeAggregates.smokingUnits" to agg.smokingUnits
                "lifetimeAggregates.baselineSaved" to agg.baselineSaved
            }
        }
    }

    override suspend fun updateHistoricalLog(uid: String, logId: String, counts: Map<String, Double>) {
        val userRef = firestore.collection("users").document(uid)
        val configsRef = userRef.collection("configs")
        val logRef = userRef.collection("logs").document(logId)
        val configIds = listConfigIds(uid)
        val normalized = InputSanitizer.validateCounts(counts) // rejects, never filters (TABAK-005)

        firestore.runTransaction {
            val oldLogSnap = get(logRef)
            if (!oldLogSnap.exists) throw Exception("LOG_NOT_FOUND")
            val oldLogEntry = decodeLogEntry(oldLogSnap) ?: throw Exception("LOG_NOT_FOUND")

            val userSnap = get(userRef)
            val profile = userSnap.data<UserProfile>()
            val configs = loadConfigs(configsRef, configIds)

            val configIdSet = configIds.toSet()
            val mergedCounts = RegistryMutations.mergeHistoricalEditCounts(
                normalized,
                oldLogEntry.counts,
                configIdSet,
                oldLogEntry.trackerSnapshots.keys
            )
            if (SmokingCalculator.countsEqual(mergedCounts, oldLogEntry.counts)) return@runTransaction
            SmokingCalculator.requireHistoricalPrices(mergedCounts, oldLogEntry.trackerSnapshots)
            val oldCredit = oldLogEntry.aggregateCredit ?: SmokingCalculator.computeDayCredit(oldLogEntry.counts, oldLogEntry.trackerSnapshots)
            val newCredit = SmokingCalculator.computeDayCredit(mergedCounts, oldLogEntry.trackerSnapshots)
            val agg = RegistryMutations.applyReplace(profile.lifetimeAggregates, oldCredit, newCredit)

            updateFields(logRef) {
                "counts" to mergedCounts
                "aggregateCredit.saved" to newCredit.saved
                "aggregateCredit.wasted" to newCredit.wasted
                "aggregateCredit.smokingUnits" to newCredit.smokingUnits
                "aggregateCredit.baselineSaved" to newCredit.baselineSaved
            }
            updateFields(userRef) {
                "lifetimeAggregates.saved" to agg.saved
                "lifetimeAggregates.wasted" to agg.wasted
                "lifetimeAggregates.smokingUnits" to agg.smokingUnits
                "lifetimeAggregates.baselineSaved" to agg.baselineSaved
            }
        }
    }

    override suspend fun addConfig(uid: String, config: TrackerConfig) {
        if (getConfigsOnce(uid).size >= 8) throw Exception("TRACKER_LIMIT")
        val collection = firestore.collection("users").document(uid).collection("configs")
        val nowMillis = Clock.System.now().toEpochMilliseconds()
        val finalId = if (config.id.isBlank()) {
            val entropy = (0..999).random().toString().padStart(3, '0')
            "cfg_${nowMillis}$entropy"
        } else {
            config.id
        }
        val finalConfig = config.copy(
            id = finalId,
            createdAt = config.createdAt ?: Timestamp(nowMillis / 1000, ((nowMillis % 1000) * 1_000_000).toInt())
        )
        collection.document(finalId).set(finalConfig)
    }

    override suspend fun updateConfig(
        uid: String,
        config: TrackerConfig,
        trackingDate: String?,
        defaultUnitPrice: Double
    ) {
        val userRef = firestore.collection("users").document(uid)
        val configRef = userRef.collection("configs").document(config.id)
        if (trackingDate == null) {
            configRef.set(config, merge = true)
            return
        }
        val dayRef = userRef.collection("days").document(trackingDate)
        firestore.runTransaction {
            val cfgSnap = get(configRef)
            if (!cfgSnap.exists) throw Exception("CONFIG_NOT_FOUND")
            val daySnap = get(dayRef)
            // All reads must precede all writes in a Firestore transaction.
            set(configRef, config, merge = true)
            val day = decodeExistingDay(daySnap) ?: return@runTransaction
            if (day.status == "closed") return@runTransaction
            // Only trackers the open day already stamped are restamped; a
            // tracker never touched that day keeps "no stamp" semantics.
            if (config.id !in day.trackerSnapshots) return@runTransaction
            val snapshots = day.trackerSnapshots + (config.id to SmokingCalculator.buildTrackerSnapshot(config, defaultUnitPrice))
            val credit = SmokingCalculator.computeDayCredit(day.counts, snapshots, defaultUnitPrice)
            updateFields(dayRef) {
                "trackerSnapshots" to snapshots
                "aggregateCredit.saved" to credit.saved
                "aggregateCredit.wasted" to credit.wasted
                "aggregateCredit.smokingUnits" to credit.smokingUnits
                "aggregateCredit.baselineSaved" to credit.baselineSaved
                "updatedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                "rev" to nextDayRev(day.rev)
            }
        }
    }

    override suspend fun deleteConfig(uid: String, configId: String, trackingDate: String?) {
        val userRef = firestore.collection("users").document(uid)
        val configRef = userRef.collection("configs").document(configId)
        val dayRef = trackingDate?.let { userRef.collection("days").document(it) }
        firestore.runTransaction {
            // Legacy cleanup for an out-of-date client still on the pre-days-model
            // path — harmless no-op once activeCounts is gone.
            val userSnap = get(userRef)
            if (userSnap.exists) {
                val profile = userSnap.data<UserProfile>()
                if (profile.activeCounts.containsKey(configId)) {
                    val next = profile.activeCounts.toMutableMap()
                    next.remove(configId)
                    updateFields(userRef) {
                        "activeCounts" to next
                    }
                }
            }
            if (dayRef != null) {
                val daySnap = get(dayRef)
                if (daySnap.exists) {
                    val day = decodeDayDocument(daySnap)
                    if (day != null && day.status != "closed" && day.counts.containsKey(configId)) {
                        val counts = day.counts - configId
                        val trackerSnapshots = day.trackerSnapshots - configId
                        val credit = SmokingCalculator.computeDayCredit(counts, trackerSnapshots)
                        updateFields(dayRef) {
                            "counts" to counts
                            "trackerSnapshots" to trackerSnapshots
                            "aggregateCredit" to credit
                            "updatedAt" to (Timestamp.ServerTimestamp as BaseTimestamp)
                            "rev" to nextDayRev(day.rev)
                        }
                    }
                }
            }
            delete(configRef)
        }
    }

    override suspend fun reorderConfigs(uid: String, configId1: String, order1: Int, configId2: String, order2: Int) {
        val configsRef = firestore.collection("users").document(uid).collection("configs")
        firestore.runTransaction {
            val doc1 = configsRef.document(configId1)
            val doc2 = configsRef.document(configId2)
            val snap1 = get(doc1)
            val snap2 = get(doc2)
            if (!snap1.exists || !snap2.exists) return@runTransaction
            val o1 = snap1.data<TrackerConfig>().order
            val o2 = snap2.data<TrackerConfig>().order
            updateFields(doc1) {
                "order" to o2
            }
            updateFields(doc2) {
                "order" to o1
            }
        }
    }

    // Settings-only write path: never touches activeCounts, lifetimeAggregates,
    // or avatar (item 12 — avatar lives in users/{uid}/meta/profile), which are
    // owned by their own dedicated write paths. Writing the full profile here
    // would race live increments and silently revert them.
    // Also strip legacy web eco keys so rules stay satisfied on older documents.
    override suspend fun updateProfileSettings(uid: String, profile: UserProfile) {
        firestore.collection("users").document(uid).updateFields {
            "name" to profile.name
            "accent" to profile.accent
            "widgetSize" to profile.widgetSize.name
            "purchaseType" to profile.purchaseType
            "unitPrice" to profile.unitPrice
            "unitsPerPack" to profile.unitsPerPack
            "pouchPrice" to profile.pouchPrice
            "estimatedYield" to profile.estimatedYield
            "dayStartHour" to profile.dayStartHour
            "timeZone" to profile.timeZone
            "ecoMode" to FieldValue.delete
            "retailPrice" to FieldValue.delete
            "retailQty" to FieldValue.delete
            "ryoPrice" to FieldValue.delete
            "ryoYield" to FieldValue.delete
        }
    }

    override suspend fun ensureUserDocument(uid: String, displayName: String?) {
        val ref = firestore.collection("users").document(uid)
        firestore.runTransaction {
            val snap = get(ref)
            if (snap.exists) return@runTransaction
            set(
                ref,
                UserProfile(
                    name = displayName.orEmpty(),
                    accent = "#FF5F5F",
                    widgetSize = WidgetSize.MEDIUM,
                    purchaseType = "PACK",
                    unitPrice = 0.5,
                    pouchPrice = 0.0,
                    estimatedYield = 0,
                    dayStartHour = 6,
                    lifetimeAggregates = LifetimeAggregates(),
                    smokingUnitsMigrated = true,
                    schemaVersion = CURRENT_SCHEMA_VERSION
                )
            )
        }
    }

    override suspend fun migrateSmokingUnitsIfNeeded(uid: String) {
        val userRef = firestore.collection("users").document(uid)
        val leaseId = kotlin.random.Random.nextBytes(16).joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }
        val untilMillis = Clock.System.now().toEpochMilliseconds() + 120000
        val until = Timestamp(untilMillis / 1000, ((untilMillis % 1000) * 1_000_000).toInt())
        val acquired = firestore.runTransaction {
            val snapshot = get(userRef)
            if (!snapshot.exists) return@runTransaction false
            val profile = snapshot.data<UserProfile>()
            if (profile.smokingUnitsMigrated || profile.deleting) return@runTransaction false
            val currentLease = profile.smokingMigrationLeaseUntil
            if (currentLease != null && currentLease.seconds * 1000 + currentLease.nanoseconds / 1_000_000 > Clock.System.now().toEpochMilliseconds()) return@runTransaction false
            updateFields(userRef) {
                "smokingMigrationLeaseId" to leaseId
                "smokingMigrationLeaseUntil" to until
            }
            true
        }
        if (!acquired) return
        val configs = getConfigsOnce(uid)
        val logs = getAllLogsOnce(uid)
        val days = getAllDaysOnce(uid)
        val units = SmokingCalculator.sumSmokingUnitsFromLogs(logs, configs) + days.filter { it.foldedIntoLifetime }.sumOf {
            it.aggregateCredit?.smokingUnits ?: SmokingCalculator.sumSmokingUnits(it.counts, configs)
        }
        firestore.runTransaction {
            val snapshot = get(userRef)
            if (!snapshot.exists) return@runTransaction
            val profile = snapshot.data<UserProfile>()
            if (profile.deleting || profile.smokingMigrationLeaseId != leaseId) return@runTransaction
            if (Clock.System.now().toEpochMilliseconds() >= untilMillis) throw IllegalStateException("MIGRATION_LEASE_EXPIRED")
            updateFields(userRef) {
                "lifetimeAggregates.smokingUnits" to units
                "smokingUnitsMigrated" to true
                "smokingMigrationLeaseId" to FieldValue.delete
                "smokingMigrationLeaseUntil" to FieldValue.delete
            }
        }
    }

    /**
     * Firestore does not cascade deletes, so every subcollection under
     * `users/{uid}` must be listed here (parity with the web
     * `USER_SUBCOLLECTIONS`). The profile goes LAST: the rules'
     * `financialLocked()` reads it to authorize the subcollection deletes.
     */
    override suspend fun deleteAllUserData(uid: String) {
        // MIGRATING/OPTION_B: the rules deny the client its financial deletes
        // and the profile delete, so the trusted function wipes the whole tree
        // (parity with the web deleteAllUserData).
        val mode = getFinancialMode(uid)
        if (mode == "MIGRATING" || mode == "OPTION_B") {
            deleteAccountDataRemotely()
            return
        }
        val userRef = firestore.collection("users").document(uid)
        // Fence first (#83): tombstone the profile so a stale token (old
        // session, in-flight retry) cannot recreate data mid-wipe — the rules
        // reject every non-deleting write once the marker is set.
        firestore.runTransaction {
            if (get(userRef).exists) updateFields(userRef) { "deleting" to true }
            else set(userRef, mapOf("deleting" to true))
        }
        for (sub in USER_SUBCOLLECTIONS) {
            deleteCollectionPaged(userRef.collection(sub))
        }
        // Retain a minimal UID-keyed tombstone: old Auth tokens cannot recreate
        // data. An Auth failure can retry the same fenced deletion safely.
        userRef.set(mapOf("deleting" to true))
    }

    private suspend fun deleteCollectionPaged(collection: CollectionReference) {
        while (true) {
            val docs = collection.limit(BATCH_LIMIT.toLong()).get().documents
            if (docs.isEmpty()) break
            var batch = firestore.batch()
            for (doc in docs) {
                batch = batch.delete(doc.reference)
            }
            batch.commit()
            if (docs.size < BATCH_LIMIT) break
        }
    }

    override suspend fun clearLocalCache() {
        // Best-effort only: production disables Firestore persistence in Koin
        // (in-memory cache — SEC-01), and clearPersistence() fails while the
        // client is running, so this cannot be relied on for erasure.
        runCatching {
            firestore.clearPersistence()
        }
    }
}
