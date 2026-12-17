package com.tabakpp.app.data

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * SEC-01 upgrade-path guard: Koin's `persistenceEnabled = false` only stops new
 * Firestore SQLite writes. A previously installed build already wrote a
 * `firestore.<app>.<project>.<database>` SQLite database under
 * `<dataDir>/databases/`, and disabling persistence does not delete it. These
 * tests pin the file-selection predicate and the startup ordering that erases
 * those legacy files.
 *
 * File-name format comes from `firebase-firestore` 27.2.0
 * `SQLitePersistence.databaseName(...)`:
 * `"firestore." + URLEncoder.encode(app, "utf-8") + "." +
 * URLEncoder.encode(project, "utf-8") + "." + URLEncoder.encode(database)`.
 */
class LegacyFirestoreCacheCleanupTest {

    private fun locate(relativePath: String): File {
        var dir = File(".").absoluteFile
        repeat(8) {
            val candidate = File(dir, relativePath)
            if (candidate.exists()) return candidate
            dir = dir.parentFile ?: return@repeat
        }
        fail("Could not locate $relativePath from ${File(".").absolutePath}")
    }

    private fun codeOnly(source: String): String =
        source
            .replace(Regex("/\\*.*?\\*/", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("//.*\$", RegexOption.MULTILINE), "")

    @Test
    fun matchesLegacyFirestoreDatabaseAndAllSqliteSidecars() {
        // Default app "[DEFAULT]", prod project, default database "(default)".
        val legacyDatabase = "firestore.%5BDEFAULT%5D.tabakpp-ff036.%28default%29"
        assertTrue(isLegacyFirestoreCacheFile(legacyDatabase), "must match $legacyDatabase")
        assertTrue(
            isLegacyFirestoreCacheFile("firestore.%5BDEFAULT%5D.proj.%28default%29"),
            "must match the generic app.project.database shape",
        )
        for (suffix in listOf("-journal", "-wal", "-shm")) {
            assertTrue(
                isLegacyFirestoreCacheFile("$legacyDatabase$suffix"),
                "must match $legacyDatabase$suffix",
            )
        }
    }

    @Test
    fun matchesOtherAppNamesProjectsAndDatabaseIds() {
        val names = listOf(
            // Other Firebase projects (staging/QA/debug/placeholder configs).
            "firestore.%5BDEFAULT%5D.tabakpwa.%28default%29",
            "firestore.%5BDEFAULT%5D.tabakpp-ci-placeholder.%28default%29",
            // Custom FirebaseApp names and non-default Firestore database ids.
            "firestore.qa-app.tabakpwa.%28default%29",
            "firestore.%5BDEFAULT%5D.tabakpp-ff036.custom-db",
            "firestore.%5BDEFAULT%5D.tabakpp-ff036.custom-db-wal",
            "firestore.%5BDEFAULT%5D.tabakpp-ff036.custom-db-shm",
            "firestore.%5BDEFAULT%5D.tabakpp-ff036.custom-db-journal",
        )
        for (name in names) {
            assertTrue(isLegacyFirestoreCacheFile(name), "must match $name")
        }
    }

    @Test
    fun rejectsUnrelatedFilesAndNonFirestorePrefixLookalikes() {
        val names = listOf(
            "firebase-auth",
            "tabak.db",
            "tabak.db-journal",
            "tabak.db-wal",
            "firestore_backup",
            "firestore-backup",
            "firestore",
            "firestore.",
            "firestore.db",
            "firestore.proj.%28default%29", // two components, not app.project.database
            "firestore..proj.%28default%29", // empty app component
            "firestore.%5BDEFAULT%5D..%28default%29", // empty project component
            "firestore.%5BDEFAULT%5D.proj.", // empty database component
            "my-firestore.%5BDEFAULT%5D.proj.%28default%29",
            "Firestore.%5BDEFAULT%5D.proj.%28default%29",
            "google_app_measurement_local.db",
            "tabakpp_prefs.xml",
            "/data/user/0/com.tabakpp.app/databases/firestore.%5BDEFAULT%5D.proj.%28default%29",
        )
        for (name in names) {
            assertFalse(isLegacyFirestoreCacheFile(name), "must not match $name")
        }
    }

    @Test
    fun cleanupImplementationSweepsLegacyFilesAndUsesSdkClear() {
        val source = codeOnly(
            locate("shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt").readText(),
        )
        assertTrue(source.contains("isLegacyFirestoreCacheFile("), "cleanup must reuse the pure selection predicate")
        assertTrue(source.contains("context.databaseList()"), "cleanup must enumerate Context.databaseList()")
        assertTrue(source.contains("clearPersistence()"), "cleanup must use the SDK clearPersistence() where safe")
        assertFalse(
            Regex("""persistenceEnabled\s*=\s*true""").containsMatchIn(source),
            "cleanup must never re-enable Firestore persistence",
        )
    }

    @Test
    fun cleanupImplementationUsesExplicitInspectionOutcomeAndNoticeState() {
        val cleanup = codeOnly(
            locate("shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt").readText(),
        )
        // IR-02-A: approved product decision, explicit outcome, filesystem
        // re-scan, provisional notice state before deletion, retry semantics.
        assertTrue(cleanup.contains("inspectLegacyPendingMutations("), "cleanup must use the SQLite inspection classifier")
        assertTrue(cleanup.contains("LegacyCleanupOutcome.REMOVED"), "cleanup must distinguish confirmed removal")
        assertTrue(cleanup.contains("LegacyCleanupOutcome.INCOMPLETE"), "cleanup must distinguish incomplete cleanup")
        assertTrue(cleanup.contains("remaining"), "cleanup must re-scan filesystem state after deletion")
        assertTrue(cleanup.contains("markCleanupStarted("), "must persist provisional notice state before deletion")
        assertTrue(cleanup.contains("recordCleanupResult("), "must persist final notice state")
        assertTrue(cleanup.contains("product-approved privacy-priority deletion"), "log must reflect approved decision")
        assertFalse(cleanup.contains("Product decision required"), "obsolete pending-decision wording must be removed")
        assertFalse(cleanup.contains("pendingMutations="), "old ambiguous pending count wording must not remain")
        // Privacy-safe log fields only: no user/account identifiers or paths.
        assertFalse(Regex("""Log\.[a-z]\(\s*TAG\s*,[^)]*(uid|email|path|payload)""", RegexOption.IGNORE_CASE).containsMatchIn(cleanup))
    }

    @Test
    fun rc01NoticeMarkerUsesDurableCommitAndFailureIsHandled() {
        val notice = codeOnly(
            locate("shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyUpgradeNotice.kt").readText(),
        )
        assertTrue(notice.contains("LegacyUpgradeNoticePersistence"), "notice store must expose a persistence boundary")
        assertTrue(notice.contains(".commit()"), "pre-deletion marker must use synchronous durable commit")
        assertFalse(
            Regex("""\.apply\(\)""").containsMatchIn(notice),
            "notice state must not rely on asynchronous apply()",
        )
        assertTrue(notice.contains(": Boolean"), "store mutators must report persistence success/failure")
        val cleanup = codeOnly(
            locate("shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt").readText(),
        )
        assertTrue(cleanup.contains("preDeletionNoticePersisted"), "cleanup must track pre-deletion marker durability")
        assertTrue(cleanup.contains("noticeStatePersisted"), "cleanup must track final notice-state durability")
        assertTrue(cleanup.contains("logNoticePersistenceFailure"), "cleanup must handle preference persistence failure")
        assertFalse(cleanup.contains("Product decision required"), "obsolete wording must remain removed")
    }

    @Test
    fun rc02ScanDistinguishesFailedListingFromConfirmedAbsence() {
        val cleanup = codeOnly(
            locate("shared/src/androidMain/kotlin/com/tabakpp/app/data/LegacyFirestoreCacheCleanup.kt").readText(),
        )
        assertTrue(cleanup.contains("scanLegacyCacheFiles("), "cleanup must use the scan result, not a bare file list")
        assertTrue(cleanup.contains("scanComplete"), "scan completeness must be tracked")
        assertTrue(cleanup.contains("databaseDirectoryListFailed"), "directory listing failure must be distinguished")
        assertTrue(cleanup.contains("frameworkDatabaseListFailed"), "framework listing failure must be distinguished")
        assertTrue(cleanup.contains("legacyCleanupOutcome("), "outcome decision must be pure/testable")
        assertTrue(cleanup.contains("listFiles()"), "directory listing must be explicitly checked")
        assertFalse(
            Regex("""if\s*\(\s*cacheFiles\.isEmpty\(\)\s*\)\s*\{\s*val\s+result[^}]*NOTHING_TO_DO""", RegexOption.DOT_MATCHES_ALL).containsMatchIn(cleanup),
            "empty file list must not unconditionally report NOTHING_TO_DO",
        )
    }

    @Test
    fun androidBackupConfigurationExcludesAppData() {
        val manifest = locate("androidApp/src/main/AndroidManifest.xml").readText()
        val rules = locate("androidApp/src/main/res/xml/data_extraction_rules.xml").readText()
        assertTrue(manifest.contains("android:allowBackup=\"false\""), "backup must stay disabled")
        assertFalse(
            manifest.contains("android:fullBackupContent=\"true\""),
            "full backup must not be enabled",
        )
        for (domain in listOf("root", "sharedpref", "database", "file")) {
            assertTrue(
                Regex("""<exclude\s+domain=\"$domain\"\s+path=\"\.\"\s*/>""").containsMatchIn(rules),
                "data_extraction_rules must exclude $domain (legacy Firestore DB is in database domain)",
            )
        }
    }

    private val firebaseInitCall = Regex("""FirebaseApp\s*\.\s*initializeApp\s*\(\s*this\s*\)""")
    private val cleanupCall = Regex("""LegacyFirestoreCacheCleanup\s*\.\s*cleanup\s*\(""")
    private val initKoinCall = Regex("""\binitKoin\s*\{""")

    @Test
    fun tabakAppCleansLegacyCacheAfterFirebaseInitAndBeforeKoin() {
        val source = codeOnly(locate("androidApp/src/main/java/com/tabakpp/app/TabakApp.kt").readText())

        val onCreate = source.indexOf("override fun onCreate()")
        val firebaseInit = firebaseInitCall.find(source)
            ?: fail("TabakApp must call FirebaseApp.initializeApp(this)")
        val cleanup = cleanupCall.find(source)
            ?: fail("TabakApp must call LegacyFirestoreCacheCleanup.cleanup(this)")
        val koin = initKoinCall.find(source)
            ?: fail("TabakApp must call initKoin { ... }")

        assertEquals(1, cleanupCall.findAll(source).count(), "legacy cache cleanup must be invoked exactly once")
        assertTrue(
            onCreate >= 0 && onCreate < cleanup.range.first,
            "legacy cache cleanup must be wired inside TabakApp.onCreate()",
        )
        assertTrue(
            firebaseInit.range.first < cleanup.range.first,
            "legacy cache cleanup must run after FirebaseApp.initializeApp(this)",
        )
        assertTrue(
            cleanup.range.first < koin.range.first,
            "legacy cache cleanup must run before initKoin (before any Firestore client/settings)",
        )
    }
}
