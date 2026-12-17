package com.tabakpp.app.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * IR-02-A on-device verification of cleanup, pending-mutation inspection
 * (NONE/DETECTED/UNKNOWN), notice state transitions and failure/retry.
 *
 * Uses real SQLite databases under the app's databases directory with the
 * legacy Firestore naming shape. No payloads/user data are read: rows contain
 * synthetic placeholders only. Cleanup is invoked exactly as `TabakApp.onCreate`
 * invokes it before Koin.
 */
@RunWith(AndroidJUnit4::class)
class LegacyFirestoreCacheCleanupInstrumentedTest {

    private lateinit var context: Context
    private lateinit var databasesDir: File
    private lateinit var store: LegacyUpgradeNoticeStore

    private val legacyBase = "firestore.%5BDEFAULT%5D.legacy-cleanup-test.%28default%29"
    private val legacySecond = "firestore.qa-app.tabakpp-qa.%28default%29"
    private val unrelatedDbName = "unrelated-app.db"
    private val unrelatedPrefFile = "unrelated_user_prefs"

    @Before
    fun setUp() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        databasesDir = File(context.dataDir, "databases").apply { mkdirs() }
        // Ensure prior test leftovers cannot leak, then clear notice prefs.
        cleanSyntheticFiles()
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().clear().commit()
        context.getSharedPreferences(unrelatedPrefFile, Context.MODE_PRIVATE)
            .edit().putString("auth_like_state", "keep-me").commit()
        store = LegacyUpgradeNoticeStore(context)
    }

    @After
    fun tearDown() {
        databasesDir.setWritable(true, false)
        cleanSyntheticFiles()
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().clear().commit()
        context.getSharedPreferences(unrelatedPrefFile, Context.MODE_PRIVATE).edit().clear().commit()
    }

    // ---- fixtures ---------------------------------------------------------

    private fun legacyFile(name: String) = File(databasesDir, name)

    private fun createFirestoreDb(
        name: String,
        withMutationTable: Boolean = true,
        pendingRows: Int = 0,
    ): File {
        val file = legacyFile(name)
        file.delete()
        SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
            if (withMutationTable) {
                db.execSQL(
                    "CREATE TABLE document_mutations (uid TEXT, path TEXT, batch_id INTEGER, " +
                        "PRIMARY KEY (uid, path, batch_id))"
                )
                for (i in 0 until pendingRows) {
                    db.execSQL(
                        "INSERT INTO document_mutations VALUES ('synthetic-uid', 'synthetic/path', ?)",
                        arrayOf(i),
                    )
                }
            } else {
                db.execSQL("CREATE TABLE remote_documents (path TEXT)")
            }
            db.execSQL("CREATE TABLE IF NOT EXISTS unrelated_table (id INTEGER)")
            db.execSQL("INSERT INTO unrelated_table VALUES (1)")
        }
        return file
    }

    private fun cleanSyntheticFiles() {
        val names = listOf(
            legacyBase, legacySecond,
            legacyBase + "-journal", legacyBase + "-wal", legacyBase + "-shm",
            legacySecond + "-journal", legacySecond + "-wal", legacySecond + "-shm",
            unrelatedDbName,
        )
        names.forEach { File(databasesDir, it).delete() }
    }

    private fun registerCleanupFile(file: File) {
        // file is already in databases dir; nothing to register.
        assertTrue(file.exists())
    }

    private fun allPreferenceKeys(): Map<String, *> =
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE).all

    // ---- tests ------------------------------------------------------------

    @Test
    fun freshInstall_noLegacyDb_noNotice_nothingToDo() {
        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.NOTHING_TO_DO, result.outcome)
        assertNull(result.pendingInspection)
        assertFalse(result.removalConfirmed)
        assertFalse(result.retryRequired)
        val state = store.read()
        assertFalse(state.noticePending)
        assertFalse(state.cleanupPending)
        assertFalse(state.shouldShowNotice)
        // Fresh install must not persist any notice keys at all.
        assertTrue(allPreferenceKeys().keys.none { it.startsWith("legacy_upgrade_") })
    }

    @Test
    fun legacyCache_zeroPendingMutations_isNone_removed_noNotice() {
        val db = createFirestoreDb(legacyBase, pendingRows = 0)
        registerCleanupFile(db)

        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
        assertEquals(PendingMutationStatus.NONE, result.pendingInspection?.status)
        assertEquals(0, result.pendingInspection?.pendingRowsLowerBound)
        assertTrue(result.removalConfirmed)
        assertTrue(result.scanComplete)
        assertEquals(true, result.preDeletionNoticePersisted)
        assertTrue(result.noticeStatePersisted)
        assertTrue("must match at least the legacy DB", result.matchedFiles >= 1)
        assertEquals(result.matchedFiles, result.deletedFiles)
        assertEquals(0, result.remainingFiles)
        assertFalse(db.exists())
        assertFalse(legacyFile("$legacyBase-journal").exists())
        assertFalse(legacyFile("$legacyBase-wal").exists())
        assertFalse(legacyFile("$legacyBase-shm").exists())

        val state = store.read()
        assertFalse(state.noticePending)
        assertFalse(state.shouldShowNotice)
        assertFalse(state.cleanupPending)
    }

    @Test
    fun legacyCache_pendingMutations_isDetected_removed_noticePending() {
        val db = createFirestoreDb(legacyBase, pendingRows = 2)
        registerCleanupFile(db)

        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
        assertEquals(PendingMutationStatus.DETECTED, result.pendingInspection?.status)
        assertEquals(1, result.pendingInspection?.databasesWithPending)
        assertEquals(2, result.pendingInspection?.pendingRowsLowerBound)
        assertTrue(result.scanComplete)
        assertEquals(true, result.preDeletionNoticePersisted)
        assertTrue(result.noticeStatePersisted)
        assertFalse(db.exists())

        val state = store.read()
        assertTrue(state.noticePending)
        assertTrue(state.shouldShowNotice)
        assertFalse(state.cleanupPending)

        // Restart before acknowledgement: notice remains pending.
        val reopened = LegacyUpgradeNoticeStore(context).read()
        assertTrue(reopened.shouldShowNotice)

        // Acknowledging is one-time and does not affect cleanup/files.
        store.acknowledge()
        val acked = store.read()
        assertTrue(acked.acknowledged)
        assertFalse(acked.shouldShowNotice)

        // Repeated startup after successful cleanup: nothing to do, no new notice.
        val second = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.NOTHING_TO_DO, second.outcome)
        assertFalse(store.read().shouldShowNotice)
    }

    @Test
    fun corruptLegacyDb_isUnknown_cleanupStillDeletes_showsNotice() {
        val corrupt = legacyFile(legacyBase).apply { writeBytes("not a sqlite database".toByteArray()) }
        registerCleanupFile(corrupt)

        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
        assertEquals(PendingMutationStatus.UNKNOWN, result.pendingInspection?.status)
        assertEquals(1, result.pendingInspection?.databasesUnknown)
        assertEquals(0, result.pendingInspection?.databasesWithPending)
        assertFalse(corrupt.exists())
        assertTrue(store.read().noticePending)
        assertTrue(store.read().shouldShowNotice)
    }

    @Test
    fun missingDocumentMutationsTable_isUnknown_notNone() {
        val db = createFirestoreDb(legacyBase, withMutationTable = false)
        registerCleanupFile(db)

        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
        assertEquals(PendingMutationStatus.UNKNOWN, result.pendingInspection?.status)
        assertEquals(1, result.pendingInspection?.databasesUnknown)
        assertFalse(result.pendingInspection!!.inspectionComplete)
        assertFalse(db.exists())
        assertTrue(store.read().noticePending)
    }

    @Test
    fun multipleDatabases_detectedPlusUnknown_preservesBothAndDeletesAll() {
        val pendingDb = createFirestoreDb(legacyBase, pendingRows = 1)
        val corrupt = legacyFile(legacySecond).apply { writeBytes(byteArrayOf(9, 9, 9)) }
        val sidecar = legacyFile("$legacySecond-journal").apply { writeBytes(byteArrayOf(0)) }
        registerCleanupFile(pendingDb)

        val result = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
        val inspection = result.pendingInspection
        assertNotNull(inspection)
        assertEquals(PendingMutationStatus.DETECTED, inspection!!.status)
        assertEquals(2, inspection.databasesTotal)
        assertEquals(1, inspection.databasesInspected)
        assertEquals(1, inspection.databasesWithPending)
        assertEquals(1, inspection.databasesUnknown)
        assertFalse(inspection.inspectionComplete)
        assertEquals(1, inspection.pendingRowsLowerBound)
        assertTrue(inspection.needsNotice)
        assertFalse(pendingDb.exists())
        assertFalse(corrupt.exists())
        assertFalse(sidecar.exists())
        assertTrue(store.read().shouldShowNotice)
    }

    @Test
    fun unreadableLegacyDb_isUnknown_cleanupStillDeletes() {
        val db = createFirestoreDb(legacyBase, pendingRows = 1)
        // Remove read permission from the app's own file so SQLite cannot open it.
        assertTrue(db.setReadable(false, false))
        try {
            val result = LegacyFirestoreCacheCleanup.cleanup(context)
            assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
            assertEquals(PendingMutationStatus.UNKNOWN, result.pendingInspection?.status)
            assertFalse(db.exists())
            assertTrue(store.read().noticePending)
        } finally {
            db.setReadable(true, false)
        }
    }

    @Test
    fun cleanupDeletesLegacyFirestoreDatabasesAndSidecarsButKeepsUnrelatedFiles() {
        val legacyFiles = listOf(
            legacyBase,
            "$legacyBase-journal",
            "$legacyBase-wal",
            "$legacyBase-shm",
            legacySecond,
        ).map { legacyFile(it) }
        val unrelated = File(databasesDir, unrelatedDbName).apply { writeText("keep") }
        val unrelatedRootFile = File(context.filesDir, "unrelated-file.txt").apply { writeText("keep") }
        // Existing preference keys that are not the notice keys must survive.
        context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putString("existing_setting", "keep").commit()
        try {
            legacyFiles.forEach { it.writeBytes(byteArrayOf(1, 2, 3)) }
            assertTrue(legacyFiles.all { it.exists() })

            val result = LegacyFirestoreCacheCleanup.cleanup(context)
            assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
            assertEquals(5, result.matchedFiles)
            legacyFiles.forEach { assertFalse("must be deleted: ${it.name}", it.exists()) }
            assertTrue("unrelated database must survive", unrelated.exists())
            assertTrue("unrelated app file must survive", unrelatedRootFile.exists())
            assertEquals("keep", context.getSharedPreferences(
                LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE).getString("existing_setting", null))
            assertEquals("keep-me", context.getSharedPreferences(unrelatedPrefFile, Context.MODE_PRIVATE)
                .getString("auth_like_state", null))

            // Idempotent: a second launch finds nothing and does not fail.
            val second = LegacyFirestoreCacheCleanup.cleanup(context)
            assertEquals(LegacyCleanupOutcome.NOTHING_TO_DO, second.outcome)
            assertTrue(unrelated.exists())
        } finally {
            (legacyFiles + unrelated + unrelatedRootFile).forEach { it.delete() }
            context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
                .edit().remove("existing_setting").commit()
        }
    }

    @Test
    fun deletionFailure_reportsIncomplete_retryNotice_retriedOnNextStartup() {
        val db = createFirestoreDb(legacyBase, pendingRows = 1)
        registerCleanupFile(db)
        assertTrue(databasesDir.setWritable(false, false))
        assertFalse(databasesDir.canWrite())
        try {
            val failed = LegacyFirestoreCacheCleanup.cleanup(context)
            assertEquals(LegacyCleanupOutcome.INCOMPLETE, failed.outcome)
            assertFalse(failed.removalConfirmed)
            assertTrue(failed.retryRequired)
            assertTrue("file should remain when directory is unwritable", db.exists())
            assertTrue(failed.failedFiles > 0 || failed.remainingFiles > 0)
            val state = store.read()
            assertTrue(state.noticePending)
            assertTrue(state.cleanupPending)
            assertTrue(state.shouldShowNotice)

            // User acknowledges the retry notice; cleanup still pending.
            store.acknowledge()
            assertTrue(store.read().acknowledged)
            assertTrue(store.read().cleanupPending)
            assertFalse(store.read().shouldShowNotice)
        } finally {
            databasesDir.setWritable(true, false)
        }

        // Next app start retries and confirms removal; notice not re-shown.
        val retried = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, retried.outcome)
        assertFalse(db.exists())
        val after = store.read()
        assertFalse(after.cleanupPending)
        assertFalse(after.shouldShowNotice)
    }

    @Test
    fun interruptedCleanupAfterPendingDetection_isRecoveredByNoticeOnNextStart() {
        val db = createFirestoreDb(legacyBase, pendingRows = 2)
        registerCleanupFile(db)
        // Simulate process death after provisional state was persisted and DB
        // files removed, before the final result was recorded.
        val inspection = aggregatePendingMutationInspections(
            listOf(DatabaseInspection(DatabaseInspectionOutcome.DETECTED, pendingRows = 2))
        )
        assertEquals(PendingMutationStatus.DETECTED, inspection.status)
        store.markCleanupStarted(inspection)
        // Simulate process death after all legacy files were removed but before
        // the final result/notice state was recorded.
        databasesDir.listFiles()?.filter { it.name.startsWith("firestore.") }?.forEach { it.delete() }

        // Next launch: nothing left to delete, but prior cleanupPending marks
        // the interrupted upgrade and the pending state must remain visible.
        val next = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.NOTHING_TO_DO, next.outcome)
        val state = LegacyUpgradeNoticeStore(context).read()
        assertTrue(state.noticePending)
        assertTrue(state.shouldShowNotice)
        assertFalse(state.cleanupPending)
    }

    @Test
    fun rc01_preDeletionMarkerIsDurableOnDiskBeforeDeletionAndSurvivesRestart() {
        val db = createFirestoreDb(legacyBase, pendingRows = 2)
        val inspection = PendingMutationInspection(
            status = PendingMutationStatus.DETECTED,
            databasesTotal = 1,
            databasesInspected = 1,
            databasesWithPending = 1,
            databasesUnknown = 0,
            pendingRowsLowerBound = 2,
        )
        // Simulate the first launch: marker committed before destructive work.
        assertTrue(store.markCleanupStarted(inspection))
        val prefsFile = File(context.dataDir, "shared_prefs/${LegacyUpgradeNoticeStore.PREFS_NAME}.xml")
        assertTrue("notice prefs file must exist on disk after durable marker", prefsFile.exists())
        val diskXml = prefsFile.readText()
        assertTrue("pre-deletion marker must be on disk", diskXml.contains(LegacyUpgradeNoticeStore.KEY_NOTICE_PENDING))
        assertTrue(diskXml.contains("value=\"true\""))

        // Simulate process death before recordCleanupResult: a new store
        // instance must observe the persisted pending notice; DB still exists.
        val afterRestart = LegacyUpgradeNoticeStore(context).read()
        assertTrue(afterRestart.noticePending)
        assertTrue(afterRestart.cleanupPending)
        assertTrue(afterRestart.shouldShowNotice)

        // Simulate deletion having occurred, then next startup finds nothing.
        databasesDir.listFiles()?.filter { it.name.startsWith("firestore.") }?.forEach { it.delete() }
        val next = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.NOTHING_TO_DO, next.outcome)
        assertTrue(next.scanComplete)
        val recovered = store.read()
        assertTrue(recovered.noticePending)
        assertTrue(recovered.shouldShowNotice)
        assertFalse(recovered.cleanupPending)
    }

    @Test
    fun rc01_prefPersistenceFailureIsHandled_cleanupStillDeletesAndReportsNotDurable() {
        val db = createFirestoreDb(legacyBase, pendingRows = 1)
        val prefsDir = File(context.dataDir, "shared_prefs").apply { mkdirs() }
        // Ensure prefs dir is otherwise valid; make commits fail for this run.
        assertTrue(prefsDir.setWritable(false, false))
        try {
            val result = LegacyFirestoreCacheCleanup.cleanup(context)
            // Privacy-priority deletion is preserved even when notice state
            // cannot be persisted; persistence failure is reported, not hidden.
            assertEquals(LegacyCleanupOutcome.REMOVED, result.outcome)
            assertFalse(db.exists())
            assertEquals(false, result.preDeletionNoticePersisted)
            assertFalse(result.noticeStatePersisted)
            assertFalse(result.retryRequired)
        } finally {
            prefsDir.setWritable(true, false)
            context.getSharedPreferences(LegacyUpgradeNoticeStore.PREFS_NAME, Context.MODE_PRIVATE)
                .edit().clear().commit()
        }
        // Residual limitation: with no durable marker (and no prior state), a
        // later startup cannot know a notice was required; it must not claim one.
        val after = LegacyUpgradeNoticeStore(context).read()
        assertFalse(after.shouldShowNotice)
    }

    @Test
    fun rc02_failedDirectoryListingIsIncomplete_retriedNextStartup_notReportedAbsent() {
        val db = createFirestoreDb(legacyBase, pendingRows = 1)
        assertTrue(databasesDir.setReadable(false, false))
        assertTrue(databasesDir.setExecutable(false, false))
        try {
            val result = LegacyFirestoreCacheCleanup.cleanup(context)
            // The file exists but cannot be listed: never report NOTHING_TO_DO
            // or REMOVED; retry next startup and show the retry notice.
            assertEquals(LegacyCleanupOutcome.INCOMPLETE, result.outcome)
            assertFalse(result.removalConfirmed)
            assertTrue(result.retryRequired)
            assertFalse(result.scanComplete)
            assertTrue(result.databaseDirectoryListFailed || result.frameworkDatabaseListFailed)
            assertEquals(0, result.matchedFiles)
            assertNull(result.preDeletionNoticePersisted)
            val state = store.read()
            assertTrue(state.noticePending)
            assertTrue(state.cleanupPending)
            assertTrue(state.shouldShowNotice)
        } finally {
            databasesDir.setReadable(true, false)
            databasesDir.setExecutable(true, false)
            databasesDir.setWritable(true, false)
        }

        // Next startup with a readable directory finds and removes the DB.
        val retry = LegacyFirestoreCacheCleanup.cleanup(context)
        assertEquals(LegacyCleanupOutcome.REMOVED, retry.outcome)
        assertTrue(retry.scanComplete)
        assertFalse(db.exists())
        val recovered = store.read()
        assertFalse(recovered.cleanupPending)
        assertTrue("interrupted/incomplete prior run still needs its notice", recovered.shouldShowNotice)
    }

    @Test
    fun noticeStatePersistsOnlyMinimalBooleansAndNoSensitiveFields() {
        val db = createFirestoreDb(legacyBase, pendingRows = 3)
        registerCleanupFile(db)
        LegacyFirestoreCacheCleanup.cleanup(context)

        val all = allPreferenceKeys()
        val noticeKeys = all.keys.filter { it.startsWith("legacy_upgrade_") }.toSet()
        assertEquals(
            setOf(
                LegacyUpgradeNoticeStore.KEY_NOTICE_PENDING,
                LegacyUpgradeNoticeStore.KEY_ACKNOWLEDGED,
                LegacyUpgradeNoticeStore.KEY_CLEANUP_PENDING,
            ),
            noticeKeys,
        )
        for (key in noticeKeys) {
            assertTrue("notice preference $key must be Boolean, was ${all[key]?.javaClass?.simpleName}", all[key] is Boolean)
        }
        val serialized = all.entries.joinToString(";") { "${it.key}=${it.value}" }
        for (forbidden in listOf("synthetic-uid", "synthetic/path", "document_mutations", "legacy-upgrade", "@")) {
            assertFalse("notice state must not persist '$forbidden'", serialized.contains(forbidden))
        }
        // Auth-like unrelated prefs remain untouched.
        assertEquals(
            "keep-me",
            context.getSharedPreferences(unrelatedPrefFile, Context.MODE_PRIVATE)
                .getString("auth_like_state", null),
        )
    }
}
