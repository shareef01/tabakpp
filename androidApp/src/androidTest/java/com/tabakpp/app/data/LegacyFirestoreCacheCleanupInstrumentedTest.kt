package com.tabakpp.app.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Phase 2 — on-device verification of the SEC-01 upgrade cleanup.
 *
 * The instrumentation process runs with Firestore persistence disabled, exactly
 * like the upgraded production build. We create real files with the legacy
 * SQLite cache names under the app's databases directory (the same path the
 * Firestore SDK's SQLiteOpenHelper uses), invoke the production cleanup, and
 * verify the legacy data + sidecars are gone while unrelated app databases are
 * untouched. The cleanup function is what `TabakApp.onCreate` calls before
 * Koin/any Firestore client is configured.
 */
@RunWith(AndroidJUnit4::class)
class LegacyFirestoreCacheCleanupInstrumentedTest {

    @Test
    fun cleanupDeletesLegacyFirestoreDatabasesAndSidecarsButKeepsUnrelatedFiles() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val databasesDir = File(context.dataDir, "databases").apply { mkdirs() }

        val legacyBase = "firestore.%5BDEFAULT%5D.legacy-cleanup-test.%28default%29"
        val legacyFiles = listOf(
            legacyBase,
            "$legacyBase-journal",
            "$legacyBase-wal",
            "$legacyBase-shm",
            // A second app/project must be swept too (old debug/QA caches).
            "firestore.qa-app.tabakpp-qa.%28default%29",
        ).map { File(databasesDir, it) }
        val unrelated = File(databasesDir, "unrelated-app.db").apply { writeText("keep") }
        try {
            legacyFiles.forEach { it.writeBytes(byteArrayOf(1, 2, 3)) }
            assertTrue(legacyFiles.all { it.exists() })

            LegacyFirestoreCacheCleanup.cleanup(context)

            legacyFiles.forEach { assertFalse("must be deleted: ${it.name}", it.exists()) }
            assertTrue("unrelated database must survive", unrelated.exists())
            // Idempotent: a second launch finds nothing and does not fail.
            LegacyFirestoreCacheCleanup.cleanup(context)
            assertTrue(unrelated.exists())
        } finally {
            (legacyFiles + unrelated).forEach { it.delete() }
        }
    }
}
