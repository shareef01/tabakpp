package com.tabakpp.app.di

import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * SEC-01 guard: production Android must run Firestore with an in-memory cache
 * (web parity).
 *
 * Native Firestore defaults `persistenceEnabled = true` (up to 100 MB of
 * SQLite documents), and `clearPersistence()` cannot run while the singleton is
 * active — so without this setting a deleted/signed-out account's consumption
 * history would remain on disk. The test harness (TestTabakApp) disables
 * persistence itself, which is exactly why a production-config guard is needed
 * here; the regex pins the single Koin injection point.
 */
class ProductionFirestoreSettingsTest {

    private fun locate(relativePath: String): File {
        var dir = File(".").absoluteFile
        repeat(8) {
            val candidate = File(dir, relativePath)
            if (candidate.exists()) return candidate
            dir = dir.parentFile ?: return@repeat
        }
        fail("Could not locate $relativePath from ${File(".").absolutePath}")
    }

    private val persistedCacheOptIn = Regex("""persistenceEnabled\s*=\s*true""")

    @Test
    fun productionKoinDisablesFirestorePersistence() {
        val koin = locate("shared/src/commonMain/kotlin/com/tabakpp/app/di/Koin.kt").readText()
        val configured = Regex(
            """Firebase\.firestore\s*\.apply\s*\{[^}]*persistenceEnabled\s*=\s*false""",
            RegexOption.DOT_MATCHES_ALL,
        )
        assertTrue(
            configured.containsMatchIn(koin),
            "Koin must inject Firebase.firestore with setSettings(persistenceEnabled = false)",
        )
    }

    @Test
    fun noProductionSourceEnablesPersistentFirestoreCache() {
        val root = locate("shared/src/commonMain/kotlin")
        val offenders = root.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .filter { file ->
                // Ignore comments (the Koin comment explains the native default).
                file.readLines()
                    .filterNot { line -> line.trimStart().startsWith("//") || line.trimStart().startsWith("*") }
                    .any { line -> persistedCacheOptIn.containsMatchIn(line) }
            }
            .map { it.name }
            .toList()
        assertTrue(offenders.isEmpty(), "production sources enable Firestore persistence: $offenders")
    }
}
