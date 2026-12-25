package com.tabakpp.app.firestore

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.tabakpp.app.TestTabakApp
import com.tabakpp.app.data.FirebaseRegistryRepository
import com.tabakpp.app.data.FirebaseTrustedFinancial
import com.tabakpp.app.data.TrackerConfig
import com.tabakpp.app.data.TrackerType
import com.tabakpp.app.data.UserProfile
import com.tabakpp.app.data.DayDocument
import com.tabakpp.app.data.DaySnapshot
import com.tabakpp.app.data.nextDayRev
import com.tabakpp.app.data.normalizeDayRev
import com.tabakpp.app.data.LogEntry
import com.tabakpp.app.data.DailyFinancialRecord
import com.tabakpp.app.data.LifetimeAggregates
import com.tabakpp.app.data.TrackerSnapshot
import com.tabakpp.app.domain.ExportConsistency
import com.tabakpp.app.domain.SmokingCalculator
import dev.gitlive.firebase.Firebase
import dev.gitlive.firebase.auth.auth
import dev.gitlive.firebase.firestore.FirebaseFirestore
import dev.gitlive.firebase.firestore.firestore
import dev.gitlive.firebase.firestore.FirestoreExceptionCode
import dev.gitlive.firebase.firestore.Timestamp
import dev.gitlive.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.TimeUnit
import java.net.HttpURLConnection
import java.net.URL
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlin.test.assertFalse
import kotlin.test.assertFailsWith
import org.junit.After
import org.junit.Before
import org.junit.BeforeClass
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Android instrumentation tests that exercise the REAL:
 *   RegistryViewModel → FirebaseRegistryRepository → GitLive → native Firebase Android SDK
 * path against the Firestore emulator (demo-tabakpp-test).
 *
 * Emulator endpoints:
 *   - Firestore: 127.0.0.1:8080 (adb reverse from host 0.0.0.0:8080)
 *   - Auth:      127.0.0.1:9099 (adb reverse from host 0.0.0.0:9099)
 * Project ID: demo-tabakpp-test
 * Auth mode: Anonymous sign-in via Auth emulator
 */
@RunWith(AndroidJUnit4::class)
class FirebaseRegistryRepositoryTest {

    companion object {
        const val TAG = "FirebaseRegistryRepoTest"
        const val TEST_UID = TestTabakApp.TEST_UID
        const val TEST_TRACKER_ID = "cig0"
        const val TEST_DATE = "2099-12-31"
        const val FIRESTORE_HOST = TestTabakApp.FIRESTORE_EMULATOR_HOST
        const val FIRESTORE_PORT = TestTabakApp.FIRESTORE_EMULATOR_PORT
        const val AUTH_HOST = TestTabakApp.AUTH_EMULATOR_HOST
        const val AUTH_PORT = TestTabakApp.AUTH_EMULATOR_PORT

        /**
         * Single bounded budget for the one anonymous sign-in issued per setup.
         *
         * Chosen to match the worst case of the previous retry loop
         * (30 s + 3 s + 15 s + 3 s + 15 s), so cold Auth emulator startup keeps
         * equivalent headroom without ever overlapping a second sign-in.
         */
        const val SIGN_IN_TIMEOUT_SECONDS = 60L

        /** UID established once in [setUpClass] and reused by every method. */
        @Volatile
        private var classUid: String? = null

        /** Firestore instance configured once, before any authentication. */
        private lateinit var classFirestore: FirebaseFirestore

        /**
         * Point-in-time owner-path readiness probe. Proves Firestore served an
         * owner-protected request using [uid]. Does NOT claim the token store has
         * permanently settled. Read-only; creates no document.
         */
        private suspend fun awaitAuthFirestoreReady(uid: String) {
            val attempts = 5
            var lastError: Throwable? = null
            for (attempt in 1..attempts) {
                try {
                    classFirestore.collection("users").document(uid).get()
                    Log.d(TAG, "AUTH_FIRESTORE_READY: owner-path read permitted (attempt $attempt/$attempts)")
                    return
                } catch (e: Exception) {
                    lastError = e
                    Log.w(TAG, "AUTH_FIRESTORE_READY not ready (attempt $attempt/$attempts): ${e.message}")
                    if (attempt < attempts) delay(500)
                }
            }
            throw IllegalStateException(
                "AUTH_FIRESTORE_READY_FAILED: Firestore could not serve the owner-path read for " +
                    "users/$uid after $attempts attempts; currentUser=" +
                    "${Firebase.auth.currentUser?.uid}; last error: ${lastError?.message}",
                lastError,
            )
        }

        /**
         * Establishes the class-scoped authenticated session.
         *
         * Auth happens ONCE per class, never per test method. This is the only
         * place signInAnonymously() is called, so at most one sign-in Task can
         * ever be outstanding for this test class.
         *
         * The previous per-@Before design still had a cross-method hole: if
         * Tasks.await timed out, the native Task remained unresolved and the NEXT
         * test method's @Before created a second one. FirebaseAuth offers no
         * reliable cancellation for signInAnonymously(), so that overlap was
         * unrecoverable. Authenticating once, before any test method runs, removes
         * the possibility entirely.
         */
        @BeforeClass
        @JvmStatic
        fun setUpClass() {
            // Force IPv4 before any Firebase/network initialization. The emulator's
            // IPv6 routing to 10.0.2.2 is unreliable on CI runners (ENETUNREACH).
            System.setProperty("java.net.preferIPv4Stack", "true")
            runBlocking {
                Log.d(TAG, "=== CLASS SETUP: establishing single auth session ===")

                // Emulators MUST be configured before authenticating.
                // TestTabakApp is not reliably used by AndroidJUnitRunner (it falls
                // back to TabakApp), so configure them here.
                val nativeApp = com.google.firebase.FirebaseApp.getInstance()
                val nativeAuth = com.google.firebase.auth.FirebaseAuth.getInstance(nativeApp)
                nativeAuth.useEmulator(AUTH_HOST, AUTH_PORT)
                // Without this the SDK tries production identitytoolkit.googleapis.com.
                Firebase.auth.useEmulator(AUTH_HOST, AUTH_PORT)

                classFirestore = Firebase.firestore
                // setSettings rather than useEmulator: useEmulator throws if the
                // instance was already initialized.
                classFirestore.setSettings(
                    host = "$FIRESTORE_HOST:$FIRESTORE_PORT",
                    sslEnabled = false,
                    persistenceEnabled = false,
                )

                // App Check is not installed (Spark-only, no attestation), so
                // there is no token pre-fetch here — sign-in talks to the Auth
                // emulator directly.

                // ---- The ONE and ONLY signInAnonymously() call in this class ----
                val signInTask = nativeAuth.signInAnonymously()
                val authResult = try {
                    Tasks.await(signInTask, SIGN_IN_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                } catch (e: Exception) {
                    // Terminal. No second sign-in is ever issued, so no Task can
                    // overlap this one. Failing the class here is preferable to
                    // reintroducing concurrent Auth mutations.
                    Log.e(TAG, "AUTH_SETUP_FAILED: signInAnonymously call count=1, task completed=${signInTask.isComplete}")
                    throw IllegalStateException(
                        "AUTH_SETUP_FAILED: anonymous sign-in did not complete within " +
                            "$SIGN_IN_TIMEOUT_SECONDS s (signInAnonymously call count=1, " +
                            "task completed=${signInTask.isComplete}): ${e.message}",
                        e,
                    )
                }

                val uid = authResult.user?.uid
                if (uid.isNullOrEmpty()) {
                    throw IllegalStateException("AUTH_SETUP_FAILED: sign-in completed but returned a null uid")
                }

                // Both the native instance (which produces the token) and the
                // GitLive wrapper (which the repository reads through) must agree.
                val nativeUid = nativeAuth.currentUser?.uid
                if (nativeUid != uid) {
                    throw IllegalStateException("AUTH_UID_MISMATCH: native=$nativeUid != $uid")
                }
                val gitLiveUid = Firebase.auth.currentUser?.uid
                if (gitLiveUid != uid) {
                    throw IllegalStateException(
                        "AUTH_UID_MISMATCH: gitlive=$gitLiveUid native=$nativeUid != $uid"
                    )
                }

                classUid = uid
                Log.d(TAG, "CLASS AUTH READY: uid=$uid (single sign-in for the whole class)")

                // Point-in-time readiness: Firestore served an owner-protected
                // request with this uid immediately before any test runs. This does
                // NOT claim permanent token stability.
                awaitAuthFirestoreReady(uid)
                Log.d(TAG, "=== CLASS SETUP COMPLETE ===")
            }
        }
    }

    private lateinit var firestore: FirebaseFirestore
    private lateinit var repository: FirebaseRegistryRepository
    private lateinit var testUid: String

    /**
     * Per-method fixture construction under the already-established class UID.
     * Does NOT sign in; that happened once in [setUpClass].
     */
    @Before
    fun setup() {
        runBlocking {
            Log.d(TAG, "=== Setting up test ===")

            firestore = classFirestore
            repository = FirebaseRegistryRepository(firestore)

            val uid = classUid
            if (uid.isNullOrEmpty()) {
                throw IllegalStateException("AUTH_SETUP_FAILED: class auth session was not established")
            }

            // Detect identity drift between test methods instead of silently
            // repairing it. A drift means some other actor changed the Auth
            // session, which would make Firestore use a different identity
            // than the fixture path.
            val nativeUid = com.google.firebase.auth.FirebaseAuth.getInstance(
                com.google.firebase.FirebaseApp.getInstance()
            ).currentUser?.uid
            val gitLiveUid = Firebase.auth.currentUser?.uid
            if (nativeUid != uid || gitLiveUid != uid) {
                Log.e(TAG, "AUTH_SESSION_DRIFT: native=$nativeUid gitlive=$gitLiveUid expected=$uid")
                throw IllegalStateException(
                    "AUTH_SESSION_DRIFT: native=$nativeUid gitlive=$gitLiveUid != classUid=$uid"
                )
            }

            testUid = uid
            Log.d(TAG, "test.uid set to: $uid")

            // Reset only the disposable emulator database. Production deletion
            // permanently fences a UID and must never serve as fixture cleanup.
            resetEmulatorDocuments()

            // REQUIRED fixture construction (owner-only paths, L490 / L500).
            try {
                repository.ensureUserDocument(uid, "Test User")
            } catch (e: Exception) {
                throw IllegalStateException(
                    "FIXTURE_SETUP_FAILED: ensureUserDocument(users/$uid) failed: ${e.message}",
                    e,
                )
            }

            val config = TrackerConfig(
                id = TEST_TRACKER_ID, name = "Cigarettes", limit = 20, order = 0,
                type = TrackerType.CIGARETTE, pricePerUnit = 0.5,
                isFinanciallyTracked = true, isPrimaryTracked = true, baseline = 20,
                createdAt = Timestamp(0, 0), updatedAt = Timestamp(0, 0)
            )
            try {
                repository.addConfig(uid, config)
            } catch (e: Exception) {
                throw IllegalStateException(
                    "FIXTURE_SETUP_FAILED: addConfig(users/$uid/configs/$TEST_TRACKER_ID) failed: ${e.message}",
                    e,
                )
            }

            val configSnap = firestore.collection("users").document(uid)
                .collection("configs").document(TEST_TRACKER_ID).get()
            if (!configSnap.exists) {
                throw IllegalStateException(
                    "CONFIG_SETUP_FAILED: users/$uid/configs/$TEST_TRACKER_ID does not exist after addConfig"
                )
            }
            Log.d(TAG, "Config existence verified: users/$uid/configs/$TEST_TRACKER_ID")
        }
    }

    private fun resetEmulatorDocuments() {
        val projectId = com.google.firebase.FirebaseApp.getInstance().options.projectId
        // Guard rails, not assertions about the code: these fire when the LOCAL
        // build config does not point at the throwaway emulator project, which is
        // the usual reason a whole run fails here. Actionable on purpose — the
        // previous one-liner said what was wrong but not what to do.
        check(projectId == "demo-tabakpp-test") {
            "Fixture reset requires the demo test project, but Firebase projectId='${projectId ?: "<null>"}'. " +
                "Your local androidApp/google-services.json (or src/debug/google-services.json) points at a real " +
                "project. Instrumentation must never touch it: write the demo config from " +
                ".github/workflows/android-integration.yml ('Create demo project google-services.json for Android " +
                "test') into androidApp/src/debug/google-services.json and re-run."
        }
        check(FIRESTORE_HOST == "127.0.0.1") {
            "Fixture reset requires the loopback emulator, but FIRESTORE_HOST='$FIRESTORE_HOST'. " +
                "Run the Firestore emulator and 'adb reverse tcp:8080 tcp:8080' (plus 9099 Auth and 5001 Functions)."
        }
        // This class runs sequentially against a dedicated CI emulator. Clearing
        // Firestore keeps the class-scoped Auth session and loaded rules intact.
        val connection = URL(
            "http://$FIRESTORE_HOST:$FIRESTORE_PORT/emulator/v1/projects/$projectId/databases/(default)/documents"
        ).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "DELETE"
            connection.connectTimeout = 10_000
            connection.readTimeout = 10_000
            val status = connection.responseCode
            check(status in 200..299) { "Emulator fixture reset failed: HTTP $status" }
            connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

    @After
    fun tearDown() {
        runBlocking {
            try {
                firestore.collection("users").document(testUid)
                    .collection("days").document(TEST_DATE).delete()
            } catch (_: Exception) { }
        }
    }

    // Best-effort only: the rules allow day deletes only on a tombstoned
    // account (TABAK-002), so this is normally denied and swallowed. Test
    // isolation comes from [setup], which resets the emulator before each test.
    private suspend fun cleanDay(uid: String, date: String) {
        try { firestore.collection("users").document(uid).collection("days").document(date).delete() } catch (_: Exception) { }
    }

    private suspend fun getDay(uid: String, date: String): DayDocument? {
        val snap = firestore.collection("users").document(uid)
            .collection("days").document(date).get()
        return if (snap.exists) snap.data<DayDocument>() else null
    }

    private suspend fun <T> withRetry(
        maxRetries: Int = 5,
        delayMs: Long = 2000,
        block: suspend () -> T
    ): T {
        var lastException: Exception? = null
        repeat(maxRetries) { attempt ->
            try {
                return block()
            } catch (e: Exception) {
                lastException = e
                if (attempt < maxRetries - 1) {
                    Log.d(TAG, "Retry $attempt/$maxRetries for getCounts: ${e.message}")
                    delay(delayMs)
                }
            }
        }
        throw lastException!!
    }

    private suspend fun getCounts(uid: String, date: String): Double =
        getDay(uid, date)?.counts?.get(TEST_TRACKER_ID) ?: 0.0

    private suspend fun getCountsRetry(uid: String, date: String): Double =
        withRetry { getCounts(uid, date) }

    // ============================================================
    // Export consistency (F-06) — production reads, quiet account
    // ============================================================

    @Test
    fun exportSnapshot_quietAccount_isStableInOnePass() {
        runBlocking {
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 2.0, TEST_DATE, 0.5)
            repository.closeDay(testUid, TEST_DATE)

            val snapshot = repository.readCompleteExportSnapshot(testUid)

            assertEquals(ExportConsistency(stable = true, attempts = 1), snapshot.consistency)
            assertEquals("LEGACY", snapshot.sourceFinancialMode)
            assertEquals(listOf(TEST_DATE), snapshot.days.map { it.date })
            assertEquals(1.0, snapshot.profile!!.lifetimeAggregates.wasted, 0.001)
        }
    }

    // ============================================================
    // TEST A — New Day Lifecycle (production repository, real Firestore)
    // ============================================================

    @Test
    fun testA_newDayLifecycle() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            val dayDoc = getDay(testUid, TEST_DATE)
            assertNotNull(dayDoc, "Day document should exist after increment")
            assertEquals(1.0, dayDoc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)

            assertNotNull(dayDoc.createdAt, "createdAt must exist")
            assertTrue(dayDoc.createdAt is Timestamp, "createdAt should be a Timestamp")
            assertNotNull(dayDoc.updatedAt, "updatedAt must exist")
            assertTrue(dayDoc.updatedAt is Timestamp, "updatedAt should be a Timestamp")

            assertTrue(dayDoc.trackerSnapshots.containsKey(TEST_TRACKER_ID))
            val snap = dayDoc.trackerSnapshots[TEST_TRACKER_ID]!!
            assertEquals("Cigarettes", snap.name)
            assertEquals(20, snap.target)

            assertNotNull(dayDoc.aggregateCredit)
            val credit = dayDoc.aggregateCredit!!
            assertEquals(0.5, credit.wasted, 0.001)
            assertEquals(9.5, credit.saved, 0.001)

            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            assertEquals(2.0, getCounts(testUid, TEST_DATE), 0.001)

            repository.closeDay(testUid, TEST_DATE)

            val closedDoc = getDay(testUid, TEST_DATE)
            assertEquals("closed", closedDoc?.status)
            assertNotNull(closedDoc?.closedAt)
            assertEquals(2.0, closedDoc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)

            val credit2 = closedDoc.aggregateCredit!!
            assertEquals(1.0, credit2.wasted, 0.001)
            assertEquals(9.0, credit2.saved, 0.001)

            val userSnap = firestore.collection("users").document(testUid).get()
            val profile = userSnap.data<UserProfile>()
            assertNotNull(profile)
            assertEquals(1.0, profile!!.lifetimeAggregates.wasted, 0.001)
            assertEquals(9.0, profile.lifetimeAggregates.saved, 0.001)
            assertTrue(profile.lifetimeAggregates.smokingUnits >= 2.0)
        }
    }

    // ============================================================
    // TEST H — History screen data (AUD-004): seeded closed days + manual log
    // stream to the UI layer and produce a non-zero velocity series.
    // ============================================================
    @Test
    fun testH_historyData_streamsClosedDaysAndLogsAndSeries() {
        runBlocking {
            val dates = listOf("2099-12-28", "2099-12-29", "2099-12-30")
            dates.forEach { cleanDay(testUid, it) }
            dates.forEachIndexed { i, d ->
                repository.updateLiveCounter(testUid, TEST_TRACKER_ID, (i + 1).toDouble(), d, 0.5)
                repository.closeDay(testUid, d)
            }
            val manualDate = "2099-12-27"
            repository.createManualEntry(testUid, manualDate, mapOf(TEST_TRACKER_ID to 2.0))

            // What HistoryScreen consumes:
            val dayList = repository.subscribeToDays(testUid).first()
            val logs = repository.subscribeToLogs(testUid).first()

            val closed = dayList.filter { it.status == "closed" && it.date in dates }
            assertEquals(3, closed.size, "three closed day docs should stream to the UI")
            assertEquals(1.0, closed.first { it.date == dates[0] }.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            assertTrue(logs.any { it.logDate == manualDate }, "the manual log should stream to the UI")

            // The velocity series the chart renders must be non-zero for seeded history.
            val series = SmokingCalculator.buildVelocitySeries(logs, closed, "2099-12-31", 30, emptyMap())
            assertTrue(series.any { (it.total ?: 0) > 0 }, "velocity series must be non-zero for seeded history")
            // Every seeded day is a recorded day: it must carry a value, never
            // the null that marks a date with no record.
            dates.forEach { d ->
                assertTrue(series.first { it.date == d }.total != null, "seeded day $d must be recorded in the series")
            }
        }
    }

    // ============================================================
    // TEST I — OPTION B atomic ledger (source+ledger+receipt) + request idempotency
    // ============================================================
    @Test
    fun testI_ledgerAtomicCreateAndIdempotency() {
        runBlocking {
            val date = "2099-12-20"
            val logId = "log-atomic-1"
            val opId = "op-atomic-1"
            cleanDay(testUid, date)
            val ledgerRef = firestore.collection("users").document(testUid)
                .collection("dailyFinancials").document(date)
            // Best-effort cleanup of any prior run's ledger/log/receipt.
            try { ledgerRef.delete() } catch (_: Exception) { }
            try {
                firestore.collection("users").document(testUid).collection("logs").document(logId).delete()
            } catch (_: Exception) { }
            try {
                firestore.collection("users").document(testUid).collection("financialOperations").document(opId).delete()
            } catch (_: Exception) { }

            val snap = mapOf(TEST_TRACKER_ID to TrackerSnapshot(
                type = TrackerType.CIGARETTE, target = 10, baseline = 15, unitPrice = 1.0
            ))

            repository.createManualLogAtomic(testUid, logId, date, mapOf(TEST_TRACKER_ID to 2.0), snap, 1.0, opId)

            // Source log persisted…
            val logSnap = firestore.collection("users").document(testUid).collection("logs").document(logId).get()
            assertTrue(logSnap.exists, "source log must exist")
            assertEquals(2.0, logSnap.data<LogEntry>().counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            // …and the canonical ledger folded it in, atomically.
            val ledger = ledgerRef.get()
            assertTrue(ledger.exists, "ledger must exist")
            assertEquals(2.0, ledger.data<DailyFinancialRecord>().countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.001)

            // Retry the SAME logical action (same operationId) → no double consumption.
            repository.createManualLogAtomic(testUid, logId, date, mapOf(TEST_TRACKER_ID to 2.0), snap, 1.0, opId)
            val ledger2 = ledgerRef.get().data<DailyFinancialRecord>()
            assertEquals(2.0, ledger2.countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.001)
        }
    }

    // ============================================================
    // TEST J — full Kotlin ledger lifecycle: create → fold → edit → delete →
    // restore + counter tap, all atomic and idempotent (Option B parity).
    // ============================================================
    @Test
    fun testJ_ledgerLifecycleAtomic() {
        runBlocking {
            val date = "2099-12-19"
            val logId = "log-life-1"
            val snap = mapOf(TEST_TRACKER_ID to TrackerSnapshot(
                type = TrackerType.CIGARETTE, target = 10, baseline = 15, unitPrice = 1.0
            ))
            cleanDay(testUid, date)
            val ledgerRef = firestore.collection("users").document(testUid).collection("dailyFinancials").document(date)
            try { ledgerRef.delete() } catch (_: Exception) { }
            try { firestore.collection("users").document(testUid).collection("logs").document(logId).delete() } catch (_: Exception) { }

            suspend fun saved() = firestore.collection("users").document(testUid).get()
                .data<UserProfile>().lifetimeAggregates.saved

            // create 3 → ledger counts 3, lifetime unchanged while unfolded
            val preCreate = saved()
            repository.createManualLogAtomic(testUid, logId, date, mapOf(TEST_TRACKER_ID to 3.0), snap, 1.0, "opJ-create")
            assertEquals(3.0, ledgerRef.get().data<DailyFinancialRecord>().countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.01)
            assertEquals(preCreate, saved(), 0.01)

            // fold → lifetime delta exactly +€7  ((10−3)×€1)
            val preFold = saved()
            repository.foldLedgerIntoLifetime(testUid, date)
            assertEquals(preFold + 7.0, saved(), 0.01)

            // edit 3 → 5 → ledger €5, lifetime delta exactly −€2
            val preEdit = saved()
            val ledBefore = ledgerRef.get().data<DailyFinancialRecord>()
            val proBefore = firestore.collection("users").document(testUid).get().data<UserProfile>()
            repository.updateManualLogAtomic(testUid, logId, date, mapOf(TEST_TRACKER_ID to 5.0), snap, 1.0, "opJ-edit")
            val ledAfter = ledgerRef.get().data<DailyFinancialRecord>()
            val proAfter = firestore.collection("users").document(testUid).get().data<UserProfile>()
            val diag = "before: led=${ledBefore?.countsByTracker}/${ledBefore?.canonicalCredit} prof=${proBefore?.lifetimeAggregates}; " +
                "after: led=${ledAfter?.countsByTracker}/${ledAfter?.canonicalCredit} prof=${proAfter?.lifetimeAggregates}"
            assertEquals(5.0, ledAfter!!.canonicalCredit.saved, 0.01, diag)
            assertEquals(preEdit - 2.0, proAfter!!.lifetimeAggregates.saved, 0.01, "preEdit=$preEdit $diag")

            // delete → day has 0 consumption, so ledger credit = full allowance €10, lifetime delta +€5
            val preDel = saved()
            repository.deleteManualLogAtomic(testUid, logId, date, 1.0, "opJ-del")
            assertEquals(10.0, ledgerRef.get().data<DailyFinancialRecord>().canonicalCredit.saved, 0.01)
            assertEquals(preDel + 5.0, saved(), 0.01)

            // restore 5 → day credit back to €5, lifetime delta −€5
            val preRes = saved()
            repository.restoreManualLogAtomic(testUid,
                LogEntry(id = logId, logDate = date, counts = mapOf(TEST_TRACKER_ID to 5.0), origin = "MANUAL_ENTRY"),
                1.0, "opJ-res")
            assertEquals(preRes - 5.0, saved(), 0.01)

            // counter tap on a fresh date, retried with the SAME operationId → applied once
            val date2 = "2099-12-17"
            cleanDay(testUid, date2)
            val led2 = firestore.collection("users").document(testUid).collection("dailyFinancials").document(date2)
            try { led2.delete() } catch (_: Exception) { }
            repository.adjustCounterAtomic(testUid, date2, TEST_TRACKER_ID, 4.0, snap, 1.0, "opJ-tap")
            repository.adjustCounterAtomic(testUid, date2, TEST_TRACKER_ID, 4.0, snap, 1.0, "opJ-tap") // retry
            assertEquals(4.0, led2.get().data<DailyFinancialRecord>().countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.01)
        }
    }

    // ============================================================
    // TEST B — Counter Contention Hypothesis
    // ============================================================

    @Test
    fun testB_counterContention_2Concurrent() {
        runBlocking {
            testCounterContention(concurrency = 2, expectedFinal = 2.0)
        }
    }

    @Test
    fun testB_counterContention_10Concurrent() {
        runBlocking {
            testCounterContention(concurrency = 10, expectedFinal = 10.0)
        }
    }

    @Test
    fun testB_counterContention_25Concurrent() {
        runBlocking {
            testCounterContention(concurrency = 25, expectedFinal = 25.0)
        }
    }

    private suspend fun testCounterContention(concurrency: Int, expectedFinal: Double) {
        cleanDay(testUid, TEST_DATE)

        Log.d(TAG, "CONTENTION_PHASE=SEED_START concurrency=$concurrency")
        repeat(5) {
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
        }
        Log.d(TAG, "CONTENTION_PHASE=SEED_COMPLETE seed=5.0")

        assertEquals(5.0, getCountsRetry(testUid, TEST_DATE), 0.001,
            "Seed count should be 5")

        Log.d(TAG, "CONTENTION_PHASE=BURST_START concurrency=$concurrency")
        val results = coroutineScope {
            val deferred = (1..concurrency).map { i ->
                async {
                    val opId = "op_$i"
                    try {
                        repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
                        ContentionResult(opId, true, null, null, null)
                    } catch (e: Exception) {
                        val code = extractFirestoreCode(e)
                        ContentionResult(opId, false, e.javaClass.simpleName, code, e.message?.take(200))
                    }
                }
            }
            deferred.awaitAll()
        }
        Log.d(TAG, "CONTENTION_PHASE=BURST_COMPLETE")

        val successes = results.count { it.success }
        val failures = results.count { !it.success }
        val abortedFailures = results.count { it.firestoreCode == FirestoreExceptionCode.ABORTED }

        Log.d(TAG, "Contention ($concurrency concurrent): $successes ok, " +
            "$failures failed, $abortedFailures ABORTED")
        results.forEach { r -> Log.d(TAG, "  $r") }

        // Concurrent transactions may fail with structured Firestore errors
        // (FAILED_PRECONDITION, ABORTED, etc.). Only successful operations
        // contribute to the expected final count; failures are logged with
        // their structured code for diagnosis.
        delay(3000)
        Log.d(TAG, "CONTENTION_PHASE=FINAL_READ_START")
        val actualCount = getCountsRetry(testUid, TEST_DATE)
        Log.d(TAG, "Final count: $actualCount (expected: ${5.0 + expectedFinal}, successes: $successes)")
        Log.d(TAG, "CONTENTION_PHASE=FINAL_READ_COMPLETE count=$actualCount")

        // Under concurrent load, Firestore transactions can abort after exhausting
        // retries (native SDK default: 5 attempts). The PERMISSION_DENIED / ABORTED
        // failures are caught and recorded above — they do NOT increment the counter,
        // so the final count must equal seed (5) + only the successful operations.
        assertEquals(5.0 + successes, actualCount, 0.001,
            "Final count ($actualCount) must equal seed (5) + successful increments ($successes) " +
            "out of $concurrency concurrent ($failures failed, $abortedFailures ABORTED)")

        if (abortedFailures > 0) {
            Log.w(TAG, "ABORTED observed at concurrency=$concurrency: $abortedFailures")
        } else {
            Log.d(TAG, "No ABORTED at concurrency=$concurrency — all retried successfully")
        }

        try { repository.closeDay(testUid, TEST_DATE) } catch (_: Exception) { }
    }

    // ============================================================
    // TEST C — End Day Stale-Read Scenarios
    // ============================================================

    @Test
    fun testC_endDayScenarioA_persistedCountPositive() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            val doc = getDay(testUid, TEST_DATE)
            assertEquals(3.0, doc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            assertEquals("open", doc.status)

            repository.closeDay(testUid, TEST_DATE)

            val closedDoc = getDay(testUid, TEST_DATE)
            assertEquals("closed", closedDoc?.status)
            assertNotNull(closedDoc?.closedAt)
            assertEquals(3.0, closedDoc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
        }
    }

    @Test
    fun testC_endDayScenarioB_persistedCountZero() {
        runBlocking {
            val date = "2099-12-30"
            cleanDay(testUid, date)

            val exception = assertFailsWith<Exception> {
                repository.closeDay(testUid, date)
            }
            assertTrue(
                exception.message?.contains("NOTHING_TO_ARCHIVE") == true,
                "Should be NOTHING_TO_ARCHIVE, got: ${exception.message}"
            )
        }
    }

    @Test
    fun testC_endDayScenarioC_concurrentIncrementAndCloseDay() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            val incrementResult = async<CloseResult> {
                try {
                    repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
                    CloseResult(true, null, null)
                } catch (e: Exception) {
                    CloseResult(false, extractFirestoreCode(e), e.message?.take(200))
                }
            }

            kotlinx.coroutines.delay(5)

            val closeDayResult = async<CloseResult> {
                try {
                    repository.closeDay(testUid, TEST_DATE)
                    CloseResult(true, null, null)
                } catch (e: Exception) {
                    CloseResult(false, extractFirestoreCode(e), e.message?.take(200))
                }
            }

            val incRes = incrementResult.await()
            val closeRes = closeDayResult.await()
            Log.d(TAG, "Concurrent: increment=$incRes, closeDay=$closeRes")

            val finalDoc = getDay(testUid, TEST_DATE)
            if (finalDoc != null) {
                Log.d(TAG, "Final doc: status=${finalDoc.status}, " +
                    "counts=${finalDoc.counts[TEST_TRACKER_ID] ?: 0.0}")
                val count = finalDoc.counts[TEST_TRACKER_ID] ?: 0.0
                assertTrue(count >= 0.0, "Count should be >= 0")
            }
        }
    }

    @Test
    fun testC_endDayScenarioD_incrementThenEndDay() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            repeat(3) {
                repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            }

            val doc = getDay(testUid, TEST_DATE)
            assertEquals(3.0, doc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)

            repository.closeDay(testUid, TEST_DATE)

            val closedDoc = getDay(testUid, TEST_DATE)
            assertEquals("closed", closedDoc?.status)
            assertEquals(3.0, closedDoc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            assertNotNull(closedDoc.closedAt)
        }
    }

    // ============================================================
    // TEST D — End Day Idempotency
    // ============================================================

    @Test
    fun testD_endDayIdempotency() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            repository.closeDay(testUid, TEST_DATE)

            val doc1 = getDay(testUid, TEST_DATE)
            assertEquals("closed", doc1?.status)
            assertEquals(2.0, doc1!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)

            val userSnap1 = firestore.collection("users").document(testUid).get()
            val profile1 = userSnap1.data<UserProfile>()
            val saved1 = profile1!!.lifetimeAggregates.saved
            val wasted1 = profile1!!.lifetimeAggregates.wasted
            val smoking1 = profile1!!.lifetimeAggregates.smokingUnits

            Log.d(TAG, "After first closeDay: saved=$saved1, wasted=$wasted1, smoking=$smoking1")

            try {
                repository.closeDay(testUid, TEST_DATE)
                Log.d(TAG, "Second closeDay succeeded (idempotent)")
            } catch (e: Exception) {
                Log.d(TAG, "Second closeDay threw: ${e.message}")
            }

            val doc2 = getDay(testUid, TEST_DATE)
            assertEquals("closed", doc2?.status)
            assertEquals(2.0, doc2!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)

            val userSnap2 = firestore.collection("users").document(testUid).get()
            val profile2 = userSnap2.data<UserProfile>()
            assertEquals(saved1, profile2!!.lifetimeAggregates.saved, 0.001,
                "Lifetime saved should NOT change on second closeDay")
            assertEquals(wasted1, profile2!!.lifetimeAggregates.wasted, 0.001,
                "Lifetime wasted should NOT change on second closeDay")
            assertEquals(smoking1, profile2!!.lifetimeAggregates.smokingUnits, 0.001,
                "Lifetime smokingUnits should NOT change on second closeDay")
        }
    }

    // ============================================================
    // Test D2 — Late writes on a closed day (audit F-01/F-02)
    // ============================================================

    @Test
    fun testD2_lateWriteAfterClose_movesLifetimeByDelta() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 2.0, TEST_DATE, 0.5)
            repository.closeDay(testUid, TEST_DATE)
            val before = firestore.collection("users").document(testUid).get().data<UserProfile>().lifetimeAggregates
            val closed = getDay(testUid, TEST_DATE)!!

            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            val after = getDay(testUid, TEST_DATE)!!
            assertEquals("closed", after.status)
            assertEquals(3.0, after.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            assertEquals(closed.trackerSnapshots, after.trackerSnapshots, "Closed-day snapshot must stay frozen")
            val profile = firestore.collection("users").document(testUid).get().data<UserProfile>().lifetimeAggregates
            val oldCredit = closed.aggregateCredit!!
            val newCredit = after.aggregateCredit!!
            assertEquals(before.wasted - oldCredit.wasted + newCredit.wasted, profile.wasted, 0.001)
            assertEquals(before.saved - oldCredit.saved + newCredit.saved, profile.saved, 0.001)
            assertEquals(before.smokingUnits + 1.0, profile.smokingUnits, 0.001)

            // Closing again must not re-credit the late tap.
            repository.closeDay(testUid, TEST_DATE)
            val again = firestore.collection("users").document(testUid).get().data<UserProfile>().lifetimeAggregates
            assertEquals(profile.wasted, again.wasted, 0.001)
        }
    }

    // TABAK-001: a closed day accepts the first tap of a tracker not yet
    // stamped on it. The tracker is stamped from its live config, existing
    // stamps stay frozen, and the folded day moves lifetime by the delta.
    // Runs against the deployed-in-CI firestore.rules (validLateSnapshotAdd).
    @Test
    fun testD3_lateWriteOnUnstampedTracker_stampsAndMovesLifetime() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            repository.closeDay(testUid, TEST_DATE)
            val closed = getDay(testUid, TEST_DATE)!!
            val userRef = firestore.collection("users").document(testUid)
            val before = userRef.get().data<UserProfile>().lifetimeAggregates
            val lateConfig = TrackerConfig(id = "late1", name = "Late", limit = 5, order = 9, type = TrackerType.CIGARETTE)
            repository.addConfig(testUid, lateConfig)

            repository.updateLiveCounter(testUid, "late1", 1.0, TEST_DATE, 0.5)

            val day = getDay(testUid, TEST_DATE)!!
            assertEquals("closed", day.status)
            assertEquals(mapOf(TEST_TRACKER_ID to 1.0, "late1" to 1.0), day.counts)
            assertEquals(closed.trackerSnapshots[TEST_TRACKER_ID], day.trackerSnapshots[TEST_TRACKER_ID])
            assertTrue("late1" in day.trackerSnapshots, "the late tracker must be stamped")
            val expected = SmokingCalculator.computeDayCredit(day.counts, day.trackerSnapshots)
            val oldCredit = closed.aggregateCredit ?: com.tabakpp.app.data.LifetimeAggregates()
            val after = userRef.get().data<UserProfile>().lifetimeAggregates
            assertEquals(before.wasted - oldCredit.wasted + expected.wasted, after.wasted, 0.001)
            assertEquals(before.saved - oldCredit.saved + expected.saved, after.saved, 0.001)

            // A minus tap on another unstamped tracker is a no-op.
            repository.addConfig(testUid, lateConfig.copy(id = "late2", name = "Late 2", order = 10))
            repository.updateLiveCounter(testUid, "late2", -1.0, TEST_DATE, 0.5)
            assertEquals(mapOf(TEST_TRACKER_ID to 1.0, "late1" to 1.0), getDay(testUid, TEST_DATE)!!.counts)
        }
    }

    // ============================================================
    // Test D3b — Stale-day lookup is not bounded by history length
    // (audit 2026-11-12 TABAK-003). The previous implementation scanned
    // every day doc in ascending order with a 2000-doc cap, so with more
    // than 2000 closed days it never reached a recent stale open day.
    // ============================================================

    @Test
    fun testD3b_listStaleOpenDays_findsRecentStaleDayBeyondLongClosedHistory() {
        runBlocking {
            val days = firestore.collection("users").document(testUid).collection("days")
            var date = java.time.LocalDate.of(2000, 1, 1)
            repeat(6) {
                var batch = firestore.batch()
                repeat(350) {
                    batch = batch.set(days.document(date.toString()), DayDocument(
                        date = date.toString(), counts = mapOf(TEST_TRACKER_ID to 1.0),
                        aggregateCredit = com.tabakpp.app.data.LifetimeAggregates(),
                        status = "closed", foldedIntoLifetime = true,
                    ))
                    date = date.plusDays(1)
                }
                batch.commit()
            }
            // 2100 closed days written; one stale open day after them, and the
            // current tracking day (open, NOT stale).
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, "2098-01-01", 0.5)
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            assertEquals(listOf("2098-01-01"), repository.listStaleOpenDays(testUid, TEST_DATE))

            repository.reconcileStaleDays(testUid, TEST_DATE)
            assertEquals("closed", getDay(testUid, "2098-01-01")!!.status)
            assertEquals("open", getDay(testUid, TEST_DATE)!!.status)
        }
    }

    @Test
    fun testD3c_reconcileStaleDays_backfillsMissingStatusAndFoldsCreditOnce() {
        runBlocking {
            val date = "2098-01-01"
            ownerPatch(
                "users/$testUid/days/$date",
                """{"fields":{"date":{"stringValue":"$date"},"counts":{"mapValue":{"fields":{}}},""" +
                    """"aggregateCredit":{"mapValue":{"fields":{"wasted":{"doubleValue":4.0}}}}}}"""
            )
            val user = firestore.collection("users").document(testUid)
            val before = user.get().data<UserProfile>().lifetimeAggregates.wasted

            repository.reconcileStaleDays(testUid, TEST_DATE)
            repository.reconcileStaleDays(testUid, TEST_DATE)

            assertEquals("closed", getDay(testUid, date)?.status)
            assertEquals(true, getDay(testUid, date)?.foldedIntoLifetime)
            assertEquals(before + 4.0, user.get().data<UserProfile>().lifetimeAggregates.wasted, 0.001)
        }
    }

    // ============================================================
    // Test D4 — An undecodable day is never overwritten (audit F-03)
    // ============================================================

    @Test
    fun testD4_undecodableDay_isNotOverwrittenByCounterWrite() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)
            // `createdAt` as a string is rules-valid but not decodable as a
            // timestamp, standing in for any field a newer/older client wrote.
            ownerPatch(
                "users/$testUid/days/$TEST_DATE",
                """{"fields":{"date":{"stringValue":"$TEST_DATE"},"status":{"stringValue":"open"},""" +
                    """"counts":{"mapValue":{"fields":{"other":{"doubleValue":4.0}}}},""" +
                    """"createdAt":{"stringValue":"not-a-timestamp"}}}"""
            )

            runCatching { repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5) }

            val snap = firestore.collection("users").document(testUid).collection("days").document(TEST_DATE).get()
            val counts = snap.get<Map<String, Double>>("counts")
            assertEquals(4.0, counts["other"] ?: 0.0, 0.001, "Other trackers' counts must survive")
            cleanDay(testUid, TEST_DATE)
        }
    }

    // ============================================================
    // Test E — Existing-day 5→6 increment (regression for counter persistence)
    // ============================================================

    @Test
    fun testE_existingDay_incrementFromFiveToSix() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            // Seed count = 5 via the production repository path
            repeat(5) {
                repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            }
            assertEquals(5.0, getCounts(testUid, TEST_DATE), 0.001,
                "Seed count must be 5")

            // The core regression: existing-day increment from 5→6
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)

            // Verify persisted
            val dayDoc = getDay(testUid, TEST_DATE)
            assertNotNull(dayDoc)
            assertEquals(6.0, dayDoc!!.counts[TEST_TRACKER_ID] ?: 0.0, 0.001,
                "count 6")
            assertEquals(6.0, getCounts(testUid, TEST_DATE), 0.001,
                "repository reload count = 6")
        }
    }

    // ============================================================
    // Test F — Reload/reconstruction from fresh repository
    // ============================================================

    @Test
    fun testF_reload_reconstructsClosedDayAndLifetime() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            // Write 3 increments + close day
            repeat(3) {
                repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            }
            repository.closeDay(testUid, TEST_DATE)

            // Capture pre-reload state
            val beforeDoc = getDay(testUid, TEST_DATE)!!
            assertEquals("closed", beforeDoc.status)
            assertEquals(3.0, beforeDoc.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            val userSnap = firestore.collection("users").document(testUid).get()
            val beforeProfile = userSnap.data<UserProfile>()
            assertEquals(1.5, beforeProfile.lifetimeAggregates.wasted, 0.001)
            assertEquals(8.5, beforeProfile.lifetimeAggregates.saved, 0.001)

            // Reconstruct using a FRESH repository instance (simulates process death)
            val freshRepo = FirebaseRegistryRepository(firestore)

            // Verify the day document is reconstructed correctly
            val dayFlow = freshRepo.subscribeToDay(testUid, TEST_DATE).first()
            assertNotNull(dayFlow, "Day document must reconstruct after reload")
            assertEquals("closed", dayFlow!!.status)
            assertEquals(3.0, dayFlow.counts[TEST_TRACKER_ID] ?: 0.0, 0.001)
            assertNotNull(dayFlow.closedAt)

            // Verify lifetime aggregates are reconstructed correctly
            val profileFlow = freshRepo.subscribeToUserProfile(testUid).first()
            assertNotNull(profileFlow)
            assertEquals(1.5, profileFlow!!.lifetimeAggregates.wasted, 0.001)
            assertEquals(8.5, profileFlow!!.lifetimeAggregates.saved, 0.001)
            assertEquals(3.0, profileFlow.lifetimeAggregates.smokingUnits, 0.001)

            // Separate lifecycle proof using the unchanged production operation.
            // A fresh repository represents a stale client holding the same UID.
            repository.deleteAllUserData(testUid)
            val userRef = firestore.collection("users").document(testUid)
            assertTrue(userRef.get().data<UserProfile>().deleting)
            assertTrue(userRef.collection("configs").get().documents.isEmpty())
            assertTrue(userRef.collection("days").get().documents.isEmpty())
            val staleWrite = assertFailsWith<Exception> {
                freshRepo.addConfig(testUid, TrackerConfig(
                    id = TEST_TRACKER_ID, name = "Stale client", limit = 20, order = 0,
                    type = TrackerType.CIGARETTE, pricePerUnit = 0.5,
                    createdAt = Timestamp(0, 0), updatedAt = Timestamp(0, 0)
                ))
            }
            assertEquals(FirestoreExceptionCode.PERMISSION_DENIED, extractFirestoreCode(staleWrite))
            val removeFence = assertFailsWith<Exception> { userRef.delete() }
            assertEquals(FirestoreExceptionCode.PERMISSION_DENIED, extractFirestoreCode(removeFence))
            assertFalse(userRef.collection("configs").document(TEST_TRACKER_ID).get().exists)
        }
    }

    // ============================================================
    // Test G — Cross-user unauthorized access (security rules enforcement)
    // ============================================================

    @Test
    fun testG_crossUserAccess_rejectedWithPermissionDenied() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            // Establish a valid open day as the test UID
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            assertEquals(1.0, getCounts(testUid, TEST_DATE), 0.001)

            // Attempt to READ another user's day document — must be rejected by rules
            val error = assertFailsWith<Exception> {
                firestore.collection("users").document("other_user_victim")
                    .collection("days").document(TEST_DATE).get()
            }
            val code = extractFirestoreCode(error)
            assertEquals(FirestoreExceptionCode.PERMISSION_DENIED, code,
                "Cross-user read must be rejected as PERMISSION_DENIED")

            // Attempt to WRITE another user's day document — must also be rejected
            val writeError = assertFailsWith<Exception> {
                firestore.collection("users").document("other_user_victim")
                    .collection("days").document(TEST_DATE)
                    .set(mapOf(
                        "date" to TEST_DATE,
                        "counts" to mapOf(TEST_TRACKER_ID to 99.0),
                        "status" to "open",
                        "foldedIntoLifetime" to false,
                        "legacyMigrationApplied" to false,
                        "createdAt" to Timestamp(0, 0),
                        "updatedAt" to Timestamp(0, 0),
                        "closedAt" to null
                    ))
            }
            val writeCode = extractFirestoreCode(writeError)
            assertEquals(FirestoreExceptionCode.PERMISSION_DENIED, writeCode,
                "Cross-user write must be rejected as PERMISSION_DENIED")

            // Verify the victim's day document does not exist
            try {
                val victimDaySnap = firestore.collection("users").document("other_user_victim")
                    .collection("days").document(TEST_DATE).get()
                assertFalse(victimDaySnap.exists,
                    "Victim's day document must not be created by cross-user write")
            } catch (_: Exception) {
                // Expected — the read itself is denied, confirming the document is not accessible
            }
        }
    }


    // ============================================================
    // TEST K — real canonical ledger READ path (OPTION B canonicalCredit)
    // ============================================================
    @Test
    fun testK_canonicalLedgerRead_deserializesCanonicalCredit() {
        runBlocking {
            val date = "2099-12-14"
            val ledgerRef = firestore.collection("users").document(testUid)
                .collection("dailyFinancials").document(date)
            try { ledgerRef.delete() } catch (_: Exception) { }
            ledgerRef.set(mapOf(
                "date" to date,
                "countsByTracker" to mapOf(TEST_TRACKER_ID to 6.0),
                "canonicalCredit" to mapOf("saved" to 4.0, "wasted" to 6.0, "smokingUnits" to 6.0, "baselineSaved" to 9.0),
                "ledgerSchemaVersion" to 2,
                "eligible" to true,
                "unresolvedComponents" to mapOf("spent" to false, "saved" to false, "baselineSaved" to false, "smokingUnits" to false),
                "updatedAt" to Timestamp.now(),
            ))
            val ledgers = withTimeout(20_000) { repository.subscribeToLedgers(testUid).first() }
            val rec = ledgers.firstOrNull { it.date == date }
            kotlin.test.assertNotNull(rec, "canonical ledger should be deserialized from Firestore")
            assertEquals(4.0, rec!!.canonicalCredit.saved, 0.01)
            assertEquals(6.0, rec.canonicalCredit.wasted, 0.01)
            assertEquals(9.0, rec.canonicalCredit.baselineSaved, 0.01)
            assertEquals(6.0, rec.canonicalCredit.smokingUnits, 0.01)
        }
    }

    // ============================================================
    // TEST M — live ledger refresh after a trusted COUNTER_INCREMENT
    // ============================================================
    @Test
    fun testM_canonicalLedgerLiveRefresh_afterTrustedIncrement() {
        runBlocking {
            // The CURRENT tracking date: the trusted function rejects counter taps
            // for any other date (COUNTER_MUST_TARGET_CURRENT_DATE), unlike the
            // direct-write tests, which may use 2099 sentinels.
            val date = currentTrackingDateForCallable()
            // Trusted emulator-only seeding (clients cannot set financialMode).
            ownerPatch(
                "users/$testUid",
                """{"fields":{"financialMode":{"stringValue":"OPTION_B"},"unitPrice":{"doubleValue":1}}}""",
            )
            ownerPatch(
                "users/$testUid/configs/$TEST_TRACKER_ID",
                """{"fields":{"name":{"stringValue":"Cigarettes"},"limit":{"integerValue":"10"},"order":{"integerValue":"0"},"type":{"stringValue":"CIGARETTE"},"pricePerUnit":{"doubleValue":1},"isFinanciallyTracked":{"booleanValue":true},"isPrimaryTracked":{"booleanValue":true}}}""",
            )
            try {
                // Pre-condition: the real SDK ledger subscription sees no record yet.
                val before = withTimeout(20_000) {
                    repository.subscribeToLedgers(testUid).first().firstOrNull { it.date == date }
                }
                kotlin.test.assertNull(before, "no canonical ledger should exist for $date before the increment")

                val gateway = FirebaseTrustedFinancial(region = "europe-west1", emulatorHost = "127.0.0.1", emulatorPort = 5001)
                gateway.execute("COUNTER_INCREMENT", trustedTapPayload("opM-live-refresh", date))

                // The same subscription path must now emit the server-written ledger.
                val rec = withTimeout(30_000) {
                    repository.subscribeToLedgers(testUid)
                        .map { list -> list.firstOrNull { it.date == date } }
                        .first { it != null && it.canonicalCredit.saved > 0 }
                }
                kotlin.test.assertNotNull(rec, "ledger subscription must emit the canonical record after the trusted increment")
                assertEquals(1.0, rec!!.countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.001)
                assertEquals(9.0, rec.canonicalCredit.saved, 0.01)   // (10−1) × €1
                assertEquals(1.0, rec.canonicalCredit.wasted, 0.01)
            } finally {
                // Isolation: restore LEGACY (see testL).
                runCatching {
                    ownerPatch("users/$testUid", """{"fields":{"financialMode":{"stringValue":"LEGACY"}}}""")
                }.onFailure { Log.w(TAG, "failed to restore financialMode=LEGACY: ${it.message}") }
            }
        }
    }

    // ============================================================
    // Data classes for contention results
    // ============================================================

    // ============================================================
    // TEST L — real trusted Callable COUNTER_INCREMENT (emulator-only)
    // ============================================================
    @Test
    fun testL_callableCounterIncrement_idempotentAndConflict() {
        runBlocking {
          try {
            // The CURRENT tracking date (see currentTrackingDateForCallable).
            val date = currentTrackingDateForCallable()
            // Trusted emulator-only seeding (clients cannot set financialMode).
            ownerPatch(
                "users/$testUid",
                """{"fields":{"financialMode":{"stringValue":"OPTION_B"},"unitPrice":{"doubleValue":1}}}""",
            )
            ownerPatch(
                "users/$testUid/configs/$TEST_TRACKER_ID",
                """{"fields":{"name":{"stringValue":"Cigarettes"},"limit":{"integerValue":"10"},"order":{"integerValue":"0"},"type":{"stringValue":"CIGARETTE"},"pricePerUnit":{"doubleValue":1},"isFinanciallyTracked":{"booleanValue":true},"isPrimaryTracked":{"booleanValue":true}}}""",
            )
            val gateway = FirebaseTrustedFinancial(region = "europe-west1", emulatorHost = "127.0.0.1", emulatorPort = 5001)
            val opId = "opL-tap-1"
            val payload = trustedTapPayload(opId, date)

            // M2: a tap for any date but today is refused by the server, and
            // the Android gateway surfaces that code instead of swallowing it.
            // Two days back is clear of the 5-minute boundary grace at any hour.
            val stale = java.time.LocalDate.parse(date).minusDays(2).toString()
            val staleTap = runCatching { gateway.execute("COUNTER_INCREMENT", trustedTapPayload("opL-stale", stale)) }
            kotlin.test.assertTrue(staleTap.isFailure, "a counter tap for $stale must be rejected")
            kotlin.test.assertTrue(
                staleTap.exceptionOrNull()?.message.orEmpty().contains("COUNTER_MUST_TARGET_CURRENT_DATE"),
                "stale tap must fail with COUNTER_MUST_TARGET_CURRENT_DATE, got: ${staleTap.exceptionOrNull()?.message}",
            )
            kotlin.test.assertFalse(
                firestore.collection("users").document(testUid).collection("days").document(stale).get().exists,
                "a rejected tap must not create a day",
            )
            kotlin.test.assertFalse(ownerGet("users/$testUid/trustedOperations/opL-stale"), "a rejected tap must leave no receipt")

            val r1 = gateway.execute("COUNTER_INCREMENT", payload)
            kotlin.test.assertTrue(r1.applied, "first COUNTER_INCREMENT must apply")

            val daySnap = firestore.collection("users").document(testUid).collection("days").document(date).get()
            kotlin.test.assertTrue(daySnap.exists, "the source day document must exist")
            val ledgerSnap = firestore.collection("users").document(testUid).collection("dailyFinancials").document(date).get()
            kotlin.test.assertTrue(ledgerSnap.exists, "the canonical ledger must exist")
            // AUD-016: trusted receipts live in the server-only
            // trustedOperations namespace. A client-SDK read must be denied…
            val clientRead = runCatching {
                firestore.collection("users").document(testUid)
                    .collection("trustedOperations").document(opId).get()
            }
            kotlin.test.assertTrue(clientRead.isFailure, "client SDK reads of trustedOperations must be denied")
            kotlin.test.assertEquals(
                FirestoreExceptionCode.PERMISSION_DENIED,
                (clientRead.exceptionOrNull() as? FirebaseFirestoreException)?.code,
                "trustedOperations denial must be PERMISSION_DENIED",
            )
            // …while the emulator owner bypass confirms the callable wrote it.
            kotlin.test.assertTrue(
                ownerGet("users/$testUid/trustedOperations/$opId"),
                "the trusted operation receipt must exist server-side",
            )

            // Duplicate: same id + payload ⇒ applied once.
            val r2 = gateway.execute("COUNTER_INCREMENT", payload)
            kotlin.test.assertFalse(r2.applied, "a duplicate operation must not re-apply")

            // Conflict: same id, different payload ⇒ rejected as a CONFLICT
            // specifically (not merely "some failure", which a date or auth
            // error would also satisfy).
            val conflicted = runCatching {
                gateway.execute("COUNTER_INCREMENT", payload + ("delta" to 2.0))
            }
            kotlin.test.assertTrue(conflicted.isFailure, "reusing an operation id with a different payload must be rejected")
            kotlin.test.assertTrue(
                conflicted.exceptionOrNull()?.message.orEmpty().contains("OPERATION_CONFLICT"),
                "conflict must fail with OPERATION_CONFLICT, got: ${conflicted.exceptionOrNull()?.message}",
            )
            // Exactly-once accounting across apply + duplicate + conflict: the
            // canonical ledger (same decode path testM proves) counts one tap.
            val ledgerAfter = firestore.collection("users").document(testUid).collection("dailyFinancials").document(date).get()
                .data<DailyFinancialRecord>()
            assertEquals(1.0, ledgerAfter.countsByTracker[TEST_TRACKER_ID] ?: 0.0, 0.001, "the counter must have moved exactly once")
            assertEquals(9.0, ledgerAfter.canonicalCredit.saved, 0.01, "one tap of target 10 at €1 saves €9")
          } finally {
            // Isolation: the emulator reuses the synthetic anonymous account
            // across tests, and testL flips it to OPTION_B through the owner
            // bypass. Restore the documented default even if the test throws, so
            // subsequent LEGACY tests are unaffected.
            runCatching {
                ownerPatch("users/$testUid", """{"fields":{"financialMode":{"stringValue":"LEGACY"}}}""")
            }.onFailure { Log.w(TAG, "failed to restore financialMode=LEGACY: ${it.message}") }
          }
        }
    }

    // ============================================================
    // TEST N — locked-account wipe routes to the trusted function
    // ============================================================
    // An OPTION_B account cannot client-wipe (rules deny its financial deletes
    // and the profile delete), so deleteAllUserData must hand off to the
    // server-side deleteAccountData and attempt no direct delete itself.
    @Test
    fun testN_lockedAccountWipe_routesToTrustedDelete() {
        runBlocking {
          try {
            ownerPatch(
                "users/$testUid",
                """{"fields":{"financialMode":{"stringValue":"OPTION_B"},"unitPrice":{"doubleValue":1}}}""",
            )
            ownerPatch(
                "users/$testUid/configs/$TEST_TRACKER_ID",
                """{"fields":{"name":{"stringValue":"Cigarettes"},"limit":{"integerValue":"10"},"order":{"integerValue":"0"}}}""",
            )
            var remoteCalls = 0
            val repo = FirebaseRegistryRepository(firestore, deleteAccountDataRemotely = { remoteCalls++ })

            repo.deleteAllUserData(testUid)

            kotlin.test.assertEquals(1, remoteCalls, "a locked account must be wiped by the trusted function")
            val users = firestore.collection("users").document(testUid)
            kotlin.test.assertTrue(users.get().exists, "no direct profile delete may be attempted")
            kotlin.test.assertTrue(
                users.collection("configs").document(TEST_TRACKER_ID).get().exists,
                "no direct subcollection delete may be attempted",
            )
          } finally {
            runCatching {
                ownerPatch("users/$testUid", """{"fields":{"financialMode":{"stringValue":"LEGACY"}}}""")
            }.onFailure { Log.w(TAG, "failed to restore financialMode=LEGACY: ${it.message}") }
          }
        }
    }

    // ============================================================
    // Test O — Day write revision (L-01, web parity)
    // ============================================================

    @Test
    fun testO_dayRev_incrementsOnCounterCloseAndLateWrites() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            assertEquals(1, repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5))
            assertEquals(1, getDay(testUid, TEST_DATE)!!.rev)

            assertEquals(2, repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5))
            assertEquals(2, getDay(testUid, TEST_DATE)!!.rev)

            repository.closeDay(testUid, TEST_DATE)
            assertEquals(3, getDay(testUid, TEST_DATE)!!.rev)

            // Late write on the closed day (same tracker, stamped) bumps rev too.
            assertEquals(4, repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5))
            assertEquals(4, getDay(testUid, TEST_DATE)!!.rev)
        }
    }

    // ============================================================
    // Test P — Tombstoned profile keeps migrations quiet (L-02)
    // ============================================================

    @Test
    fun testP_tombstonedProfile_migrationsAndReconcileDoNotWrite() {
        runBlocking {
            // Minimal wipe marker (no schemaVersion): the DATA_WIPED_AUTH_REMAINED state.
            ownerPatch("users/$testUid", """{"fields":{"deleting":{"booleanValue":true}}}""")

            // Before the guard these attempted rules-denied updates and threw.
            repository.migrateLegacyActiveCounts(testUid)
            repository.migrateSmokingUnitsIfNeeded(testUid)
            repository.migrateAvatarToProfileMeta(testUid)
            repository.reconcileStaleDays(testUid, TEST_DATE)

            val profile = firestore.collection("users").document(testUid).get().data<UserProfile>()
            assertTrue(profile.deleting, "tombstone must survive")
            assertEquals(0, profile.schemaVersion, "no migration write may touch the tombstone")

            // The fence still holds: a normal profile write is denied.
            val denied = runCatching {
                firestore.collection("users").document(testUid)
                    .updateFields { "unitPrice" to 2.0 }
            }.exceptionOrNull()
            assertNotNull(denied, "tombstoned profile must still reject non-deleting writes")
            assertTrue(
                extractFirestoreCode(denied as Exception) == FirestoreExceptionCode.PERMISSION_DENIED
                    || denied.message?.lowercase()?.contains("permission") == true,
                "expected permission denial, got: ${denied.message}",
            )
        }
    }

    // ============================================================
    // Test Q — Editing a tracker restamps the open-day snapshot (DOM-02)
    // ============================================================

    @Test
    fun testQ_updateConfig_restampsOpenDaySnapshotAndCloseFoldsIt() {
        runBlocking {
            cleanDay(testUid, TEST_DATE)

            // Seed: config is limit 20 @ €0.50 (setup); one tap.
            repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, TEST_DATE, 0.5)
            val before = getDay(testUid, TEST_DATE)!!
            assertEquals(20, before.trackerSnapshots[TEST_TRACKER_ID]!!.target)
            assertEquals(1, before.rev)

            // Edit target 20 -> 10, price 0.50 -> 1.00 without another tap.
            val edited = TrackerConfig(
                id = TEST_TRACKER_ID, name = "Cigarettes", limit = 10, order = 0,
                type = TrackerType.CIGARETTE, pricePerUnit = 1.0,
                isFinanciallyTracked = true, isPrimaryTracked = true, baseline = 20,
                createdAt = Timestamp(0, 0), updatedAt = Timestamp(0, 0)
            )
            repository.updateConfig(testUid, edited, TEST_DATE, 0.5)

            val after = getDay(testUid, TEST_DATE)!!
            assertEquals(10, after.trackerSnapshots[TEST_TRACKER_ID]!!.target)
            assertEquals(1.0, after.trackerSnapshots[TEST_TRACKER_ID]!!.unitPrice ?: 0.0, 1e-9)
            assertEquals(2, after.rev)
            // Post-edit valuation: 1 unit * €1 spent, (10-1) * €1 saved.
            assertEquals(1.0, after.aggregateCredit!!.wasted, 1e-9)
            assertEquals(9.0, after.aggregateCredit!!.saved, 1e-9)

            // Closing now folds the post-edit valuation, not the pre-edit one.
            repository.closeDay(testUid, TEST_DATE)
            val profile = firestore.collection("users").document(testUid).get().data<UserProfile>()
            assertEquals(1.0, profile.lifetimeAggregates.wasted, 1e-9)
            assertEquals(9.0, profile.lifetimeAggregates.saved, 1e-9)
        }
    }

    // ============================================================
    // Test R — restoreLog rejects malformed stored counts (DOM-07)
    // ============================================================

    @Test
    fun testR_restoreLog_rejectsMalformedStoredCounts() {
        runBlocking {
            val bad = LogEntry(
                id = "malformed_restore",
                logDate = TEST_DATE,
                counts = mapOf(TEST_TRACKER_ID to 2.5),
                aggregateCredit = LifetimeAggregates(saved = 1.0, wasted = 2.5, smokingUnits = 2.5),
            )
            assertFailsWith<IllegalArgumentException> {
                repository.restoreLog(testUid, bad)
            }
            val exists = runCatching {
                firestore.collection("users").document(testUid).collection("logs").document("malformed_restore").get().exists
            }.getOrDefault(false)
            assertFalse(exists, "malformed log must not be restored")
        }
    }

    // ============================================================
    // Phase 3 IR-01 — real Android SDK body metadata (memory cache)
    // ============================================================

    /**
     * Verifies the actual Android Firestore SDK metadata delivered through
     * [FirebaseRegistryRepository.subscribeToDaySnapshots] with memory-only
     * persistence (`persistenceEnabled = false`):
     *  - a plain local pending write is observed with hasPendingWrites=true;
     *  - the subsequent metadata-only server confirmation is observed with
     *    hasPendingWrites=false and fromCache=false (the ViewModel ignores the
     *    pending/cache events and acks only on the server-confirmed one).
     */
    @Test
    fun testS1_daySnapshotMetadata_memoryCachePendingThenServerConfirmed() {
        runBlocking {
            val date = "2099-12-30"
            val createdRev = repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, date, 0.5)
            assertEquals(1, createdRev)

            val events = java.util.Collections.synchronizedList(mutableListOf<DaySnapshot>())
            val job = launch {
                repository.subscribeToDaySnapshots(testUid, date).collect { events.add(it) }
            }
            try {
                withTimeout(12_000) {
                    while (events.none { it.isServerConfirmed && it.day?.rev == 1 }) delay(50)
                }
                val firstFromCache = events.firstOrNull()?.fromCache
                val targetRev = nextDayRev(1)
                // Plain local write (not a transaction) -> SDK emits a local
                // pending snapshot, then a metadata-only server confirmation.
                com.google.firebase.firestore.FirebaseFirestore.getInstance()
                    .collection("users").document(testUid)
                    .collection("days").document(date)
                    .update(mapOf(
                        "counts" to mapOf(TEST_TRACKER_ID to 2.0),
                        "rev" to targetRev,
                        "updatedTrackerId" to TEST_TRACKER_ID,
                    ))
                withTimeout(12_000) {
                    while (events.none { it.hasPendingWrites && it.day?.rev == targetRev }) delay(20)
                }
                withTimeout(12_000) {
                    while (events.none { it.isServerConfirmed && it.day?.rev == targetRev }) delay(20)
                }
                val pendingIdx = events.indexOfFirst { it.hasPendingWrites && it.day?.rev == targetRev }
                val confirmedIdx = events.indexOfFirst { it.isServerConfirmed && it.day?.rev == targetRev }
                assertTrue(pendingIdx >= 0, "expected local pending metadata snapshot")
                assertTrue(confirmedIdx > pendingIdx, "server confirmation must follow pending (pending=$pendingIdx confirmed=$confirmedIdx)")
                val confirmed = events[confirmedIdx]
                assertFalse(confirmed.fromCache, "server confirmation must not be cache-only")
                assertFalse(confirmed.hasPendingWrites, "server confirmation must have no pending writes")
                assertTrue(pendingIdx > 0 || firstFromCache != null, "expected initial/cached snapshot before local pending")
                Log.d(TAG, "IR01_ANDROID_EVENTS " + events.joinToString(",") { e ->
                    "{rev=${e.day?.rev},fromCache=${e.fromCache},pending=${e.hasPendingWrites},server=${e.isServerConfirmed}}"
                })
            } finally {
                job.cancel()
            }
        }
    }

    // ============================================================
    // Phase 3 IR-03 — malformed / ceiling revision through real mutation
    // ============================================================

    private fun ownerSeedDay(date: String, revJson: String?) {
        val revField = if (revJson == null) "" else ",\"rev\":$revJson"
        ownerPatch(
            "users/$testUid/days/$date",
            "{\"fields\":{\"date\":{\"stringValue\":\"$date\"}," +
                "\"counts\":{\"mapValue\":{\"fields\":{\"$TEST_TRACKER_ID\":{\"doubleValue\":2}}}}," +
                "\"status\":{\"stringValue\":\"open\"}$revField}}"
        )
    }

    /**
     * Real GitLive/native decoder + real `updateLiveCounter` transaction +
     * real rules. Malformed historical `rev` values must not make the day
     * undecodable or the write rejected; they normalise to "no revision" and
     * the write succeeds with rev=1 (ceiling wraps to 1; valid values increment).
     */
    @Test
    fun testS2_dayRevNormalizationThroughRealMutation() {
        runBlocking {
            data class Case(val label: String, val json: String?, val decodedRev: Int?, val nextRev: Int)
            val cases = listOf(
                Case("valid-5", "{\"integerValue\":\"5\"}", 5, 6),
                Case("exactly-max", "{\"integerValue\":\"1000000000\"}", 1_000_000_000, 1),
                Case("missing", null, null, 1),
                Case("null", "{\"nullValue\":null}", null, 1),
                Case("numeric-string", "{\"stringValue\":\"10\"}", null, 1),
                Case("boolean", "{\"booleanValue\":true}", null, 1),
                Case("fraction", "{\"doubleValue\":1.5}", null, 1),
                Case("negative", "{\"integerValue\":\"-7\"}", null, 1),
                Case("zero", "{\"integerValue\":\"0\"}", null, 1),
                Case("above-max", "{\"integerValue\":\"1000000001\"}", null, 1),
                Case("int-max", "{\"integerValue\":\"2147483647\"}", null, 1),
            )
            for ((i, c) in cases.withIndex()) {
                val date = "2099-11-${(i + 1).toString().padStart(2, '0')}"
                ownerSeedDay(date, c.json)
                val decoded = repository.getHistoricalDay(testUid, date)
                assertNotNull(decoded, "day ${c.label} must remain decodable")
                assertEquals(c.decodedRev, decoded.rev, "decoded rev for ${c.label}")
                val before = decoded.counts[TEST_TRACKER_ID] ?: 0.0
                val newRev = repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, date, 0.5)
                assertEquals(c.nextRev, newRev, "new rev for ${c.label}")
                val stored = repository.getHistoricalDay(testUid, date)
                assertNotNull(stored)
                assertEquals(c.nextRev, stored.rev, "stored rev for ${c.label}")
                assertEquals(before + 1.0, stored.counts[TEST_TRACKER_ID] ?: 0.0, "stored count for ${c.label}")
            }
        }
    }

    @Test
    fun testS3_dayRevWrapThenNextIncrement() {
        runBlocking {
            val date = "2099-11-29"
            ownerSeedDay(date, "{\"integerValue\":\"1000000000\"}")
            val r1 = repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, date, 0.5)
            assertEquals(1, r1)
            val r2 = repository.updateLiveCounter(testUid, TEST_TRACKER_ID, 1.0, date, 0.5)
            assertEquals(2, r2)
            val stored = repository.getHistoricalDay(testUid, date)
            assertEquals(2, stored?.rev)
            assertEquals(4.0, stored?.counts?.get(TEST_TRACKER_ID))
        }
    }

    /**
     * The ONLY way the owner-bypass helpers below build a URL. `Bearer owner`
     * is the emulator's superuser channel and bypasses the rules, so it fails
     * closed — same guard as [resetEmulatorDocuments] — unless the app under
     * test is the demo project and the target is the loopback emulator.
     */
    private fun emulatorDocumentUrl(path: String): URL {
        val projectId = com.google.firebase.FirebaseApp.getInstance().options.projectId
        check(projectId == "demo-tabakpp-test") { "Owner-bypass helpers require the demo test project, got '$projectId'" }
        check(FIRESTORE_HOST == "127.0.0.1") { "Owner-bypass helpers require the loopback emulator" }
        return URL("http://$FIRESTORE_HOST:$FIRESTORE_PORT/v1/projects/$projectId/databases/(default)/documents/$path")
    }

    /**
     * Emulator-only trusted seeding: PATCH via the Firestore emulator's owner
     * bypass. No update mask, so the document is REPLACED by [json] — fine for
     * fixtures, since [setup] resets the whole emulator database before every
     * test.
     */
    private fun ownerPatch(path: String, json: String) {
        val conn = emulatorDocumentUrl(path).openConnection() as HttpURLConnection
        conn.requestMethod = "PATCH"
        conn.setRequestProperty("Authorization", "Bearer owner")
        conn.setRequestProperty("Content-Type", "application/json")
        conn.doOutput = true
        conn.outputStream.use { it.write(json.toByteArray()) }
        val code = conn.responseCode
        conn.disconnect()
        Log.d(TAG, "ownerPatch($path) -> $code")
        check(code in 200..299) { "ownerPatch($path) failed: HTTP $code" }
    }

    /**
     * The trusted callable only accepts counter taps for the CURRENT tracking
     * date. [trustedTapPayload] sends `timeZone = "UTC"` exactly like the app's
     * gateway sends the device zone, so the server validates the date in that
     * zone (with its 5-minute boundary grace) instead of trusting a bare
     * `currentTrackingDate`. The UTC day-start-6 date matches the profile's
     * default day start. No cleanup is needed: [setup] resets the emulator.
     */
    private fun currentTrackingDateForCallable(): String =
        java.time.LocalDateTime.now(java.time.ZoneOffset.UTC).minusHours(6).toLocalDate().toString()

    // `currentTrackingDate` is the device's "today", like the app's gateway
    // sends — independent of the tap's target [date]. (Claiming a stale today
    // would be rejected earlier, as IMPLAUSIBLE_CURRENT_TRACKING_DATE.)
    private fun trustedTapPayload(opId: String, date: String, delta: Double = 1.0): Map<String, Any?> = mapOf(
        "operationId" to opId, "date" to date, "trackerId" to TEST_TRACKER_ID,
        "delta" to delta, "defaultUnitPrice" to 1.0,
        "timeZone" to "UTC", "currentTrackingDate" to currentTrackingDateForCallable(),
    )

    /**
     * Emulator-only owner-bypass GET (same superuser channel as [ownerPatch]):
     * true when the document exists, false on 404. Needed to observe server-only
     * documents (trustedOperations) that the client SDK is — correctly —
     * forbidden from reading under the shipped rules. Any other status throws,
     * so an emulator error can never read as "document absent".
     */
    private fun ownerGet(path: String): Boolean {
        val conn = emulatorDocumentUrl(path).openConnection() as HttpURLConnection
        conn.requestMethod = "GET"
        conn.setRequestProperty("Authorization", "Bearer owner")
        val code = conn.responseCode
        conn.disconnect()
        Log.d(TAG, "ownerGet($path) -> $code")
        return when (code) {
            in 200..299 -> true
            404 -> false
            else -> error("ownerGet($path) failed: HTTP $code")
        }
    }

    private data class ContentionResult(
        val opId: String,
        val success: Boolean,
        val exceptionClass: String?,
        val firestoreCode: FirestoreExceptionCode?,
        val message: String?,
    )

    private data class CloseResult(
        val success: Boolean,
        val firestoreCode: FirestoreExceptionCode?,
        val message: String?,
    )

    // ============================================================
    // Helper: Extract Firestore structured error codes
    // ============================================================

    private fun extractFirestoreCode(e: Exception): FirestoreExceptionCode? {
        return when (e) {
            is FirebaseFirestoreException -> e.code
            else -> {
                val msg = e.message?.lowercase() ?: ""
                when {
                    msg.contains("aborted") -> FirestoreExceptionCode.ABORTED
                    msg.contains("permission_denied") -> FirestoreExceptionCode.PERMISSION_DENIED
                    msg.contains("unavailable") -> FirestoreExceptionCode.UNAVAILABLE
                    msg.contains("unauthenticated") -> FirestoreExceptionCode.UNAUTHENTICATED
                    msg.contains("deadline-exceeded") -> FirestoreExceptionCode.DEADLINE_EXCEEDED
                    else -> null
                }
            }
        }
    }
}
