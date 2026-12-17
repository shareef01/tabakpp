# 02 — File-coverage manifest

Base `f83c11a` · tracked files at audit completion: 396 (includes the files produced by this audit). This manifest lists **every tracked file** (generated with `git ls-files`) and the depth of review in the 2026-12-17 audit. It is deliberately conservative: "Tested/reviewed" means a file was exercised by the suites and/or inspected via targeted grep/headers and prior audits, not read line-by-line in this pass.

| Status | Meaning | Files |
|---|---|---|
| Direct | Lead or specialist agent read the file (at least the cited regions) during this audit. | 138 |
| Executed | Executed in the baseline or final verification run (test suites, CI helper self-tests). | 69 |
| Tested/reviewed | Covered by executed suites and prior audits; key files read; full line-by-line review not claimed. | 77 |
| Reviewed | Configuration/doc file read or inspected. | 24 |
| Referenced | Prior audit / release-hardening / product record; used as evidence source or referenced, not fully re-read. | 30 |
| This audit | Produced by this audit (reports, evidence, fixtures additions are counted under Direct). | 18 |
| Binary / asset | Screenshot, icon, JAR or other binary asset; existence/size checked, contents not inspected. | 20 |
| History | Historical release notes; format referenced, individual old notes not inspected. | 18 |
| Generated | Dependency lockfile; validated by `validate-lockfile.py` / npm audit, not read line-by-line. | 2 |

## Files by status

### Direct (138)

- `.firebaserc`
- `.github/dependabot.yml`
- `.github/workflows/android-integration.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/release-android.yml`
- `CONTRIBUTING.md`
- `PRIVACY.md`
- `README.md`
- `SECURITY.md`
- `SETUP_GUIDE.md`
- `androidApp/build.gradle.kts`
- `androidApp/src/androidTest/java/com/tabakpp/app/TestTabakApp.kt`
- `androidApp/src/androidTest/java/com/tabakpp/app/firestore/FirebaseRegistryRepositoryTest.kt`
- `androidApp/src/main/AndroidManifest.xml`
- `androidApp/src/main/java/com/tabakpp/app/MainActivity.kt`
- `androidApp/src/main/java/com/tabakpp/app/TabakApp.kt`
- `androidApp/src/test/java/com/tabakpp/app/ReducedMotionTest.kt`
- `build.gradle.kts`
- `composeApp/src/androidMain/kotlin/com/tabakpp/app/composeapp/ui/components/AvatarIdentityBadge.android.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/HistoryScreenTest.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/App.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/AvatarIdentityBadge.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/screens/HistoryScreen.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/screens/InsightScreen.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/screens/SettingsScreen.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/screens/TrackScreen.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/screens/auth/AuthScreen.kt`
- `composeApp/src/iosMain/kotlin/com/tabakpp/app/composeapp/Main.ios.kt`
- `docs/REPOSITORY_AUDIT.md`
- `docs/audit-2026-10-26.md`
- `docs/audit-2026-11-12/TABAKPP_MASTER_AUDIT.md`
- `docs/audit-2026-11-16.md`
- `docs/audit-2026-11-25.md`
- `docs/audit-2026-12-08/README.md`
- `docs/audits/IMPLEMENTATION_PROGRESS.md`
- `docs/audits/PRODUCT_AUDIT.md`
- `docs/financial-semantics.md`
- `docs/migration-and-recovery.md`
- `docs/release-hardening/BACKLOG.md`
- `firebase.functions.json`
- `firebase.json`
- `firestore.rules`
- `functions/emulator.integration.mjs`
- `functions/financial.js`
- `functions/financial.test.js`
- `functions/index.js`
- `functions/package.json`
- `functions/validation.js`
- `functions/validation.test.js`
- `gradle.properties`
- `gradle/libs.versions.toml`
- `scripts/guard-functions-deploy.mjs`
- `scripts/migrate-staging.mjs`
- `settings.gradle.kts`
- `shared-tests/README.md`
- `shared-tests/domain-fixtures.json`
- `shared/src/androidUnitTest/kotlin/com/tabakpp/app/data/AccountWipeCoverageTest.kt`
- `shared/src/androidUnitTest/kotlin/com/tabakpp/app/di/ProductionFirestoreSettingsTest.kt`
- `shared/src/androidUnitTest/kotlin/com/tabakpp/app/domain/DomainContractFixturesTest.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/AuthErrorMapper.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/FirebaseAuthRepository.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/FirebaseRegistryRepository.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/InputSanitizer.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/LocalSettings.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/Models.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/RegistryErrorMapper.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/RegistryRepository.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/TrustedFinancial.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/di/Koin.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/ExportBuilder.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/ExportModels.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/FinancialReadModel.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/HistoryRecord.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/RegistryMutations.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/SmokingCalculator.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/viewmodels/AuthViewModel.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/viewmodels/RegistryViewModel.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/data/ErrorAndInputPolicyTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/ExportIntegrationTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/SmokingCalculatorTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/viewmodels/RegistryViewModelTest.kt`
- `webApp/eslint.config.js`
- `webApp/index.html`
- `webApp/package.json`
- `webApp/public/404.html`
- `webApp/public/manifest.json`
- `webApp/public/privacy.html`
- `webApp/scripts/check-a11y-axe.mjs`
- `webApp/scripts/check-dist-config.mjs`
- `webApp/scripts/check-rules-project.mjs`
- `webApp/scripts/deploy-staging.mjs`
- `webApp/scripts/screenshot.mjs`
- `webApp/scripts/staging-isolation.test.mjs`
- `webApp/scripts/test-pwa.mjs`
- `webApp/src/App.jsx`
- `webApp/src/App.test.jsx`
- `webApp/src/components/auth/AuthScreen.jsx`
- `webApp/src/components/dashboard/MetricBanner.jsx`
- `webApp/src/components/dashboard/TrackerCard.jsx`
- `webApp/src/components/history/HistoryScreen.jsx`
- `webApp/src/components/history/InsightsScreen.jsx`
- `webApp/src/components/layout/BottomNav.jsx`
- `webApp/src/components/layout/TopBanner.jsx`
- `webApp/src/components/modals/EditOverlay.jsx`
- `webApp/src/components/modals/ManualEntryOverlay.jsx`
- `webApp/src/components/modals/ProtocolFormOverlay.jsx`
- `webApp/src/components/settings/SettingsScreen.jsx`
- `webApp/src/context/AuthContext.jsx`
- `webApp/src/firebase.js`
- `webApp/src/firestore.rules.test.js`
- `webApp/src/hooks/useDialogA11y.js`
- `webApp/src/hooks/useKeyboardInset.js`
- `webApp/src/hooks/useRegistry.js`
- `webApp/src/hooks/useRegistry.test.jsx`
- `webApp/src/main.jsx`
- `webApp/src/services/closeDayRouting.test.js`
- `webApp/src/services/dailyLedger.emulator.test.js`
- `webApp/src/services/financialReadModel.js`
- `webApp/src/services/offlineBehavior.emulator.test.js`
- `webApp/src/services/registryService.emulator.test.js`
- `webApp/src/services/registryService.js`
- `webApp/src/services/registryService.test.js`
- `webApp/src/services/trustedFinancial.js`
- `webApp/src/setupTests.js`
- `webApp/src/utils/ExportBuilder.js`
- `webApp/src/utils/ExportBuilder.test.js`
- `webApp/src/utils/appRecovery.js`
- `webApp/src/utils/deleteAuthUserAfterWipe.js`
- `webApp/src/utils/domainFixtures.contract.test.js`
- `webApp/src/utils/errorHandlers.js`
- `webApp/src/utils/errorHandlers.test.js`
- `webApp/src/utils/platform.js`
- `webApp/src/utils/security.js`
- `webApp/src/utils/smokingCalculator.js`
- `webApp/src/utils/smokingCalculator.test.js`
- `webApp/vite.config.js`
- `webApp/vitest.config.js`
- `webApp/vitest.rules.config.js`

### Executed (69)

- `.github/scripts/android-test-results-gate.py`
- `.github/scripts/check-release-ci.py`
- `.github/scripts/gradle-retry.sh`
- `.github/scripts/gradle-transient-failure.py`
- `.github/scripts/resolve-release-tag.py`
- `.github/scripts/test-android-test-results-gate.py`
- `.github/scripts/test-gradle-retry.py`
- `.github/scripts/test-gradle-transient-failure.py`
- `.github/scripts/test-release-safety.py`
- `.github/scripts/test-validate-action-pins.py`
- `.github/scripts/validate-action-pins.py`
- `.github/scripts/validate-lockfile.py`
- `androidApp/src/androidTest/java/com/tabakpp/app/data/RegistryErrorStructuredCodeTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ShowcaseScreenshotTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/components/ConfirmModalTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/components/GettingStartedCardTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/components/MetricBannerCanonicalTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/components/MetricBannerTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/components/TrackerCardTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/CloseDayCopyTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/CostSettingsInputTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/InsightScreenTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/LogItemA11yTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/PouchPriceDefaultTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/TrackScreenUndoPillTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/TrackerSettingsItemTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/TwoDecimalsTest.kt`
- `composeApp/src/androidUnitTest/kotlin/com/tabakpp/app/composeapp/ui/screens/WidgetSizeSelectorTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/data/DecimalInputTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/data/RegistryErrorMapperTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/AuditStatisticsTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/ExportDailyFinancialsTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/FinancialReadModelTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/HistoryRecordTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/RegistryMutationsTest.kt`
- `shared/src/commonTest/kotlin/com/tabakpp/app/domain/VersionCodeParserTest.kt`
- `webApp/scripts/check-dist-config.test.mjs`
- `webApp/scripts/check-rules-project.test.mjs`
- `webApp/src/components/auth/AuthScreen.test.jsx`
- `webApp/src/components/dashboard/GettingStartedCard.test.jsx`
- `webApp/src/components/dashboard/MetricBanner.test.jsx`
- `webApp/src/components/dashboard/TrackerCard.test.jsx`
- `webApp/src/components/history/HistoryScreen.canonical.test.jsx`
- `webApp/src/components/history/HistoryScreen.render.test.jsx`
- `webApp/src/components/history/HistoryScreen.table.test.jsx`
- `webApp/src/components/history/HistoryScreen.test.jsx`
- `webApp/src/components/history/InsightsScreen.test.jsx`
- `webApp/src/components/layout/BottomNav.test.jsx`
- `webApp/src/components/modals/ConfirmModal.test.jsx`
- `webApp/src/components/modals/ManualEntryOverlay.test.jsx`
- `webApp/src/components/modals/ProtocolFormOverlay.test.jsx`
- `webApp/src/components/settings/ProtocolListItem.test.jsx`
- `webApp/src/components/settings/SettingsScreen.pouch.test.js`
- `webApp/src/constants/closeDayCopy.test.js`
- `webApp/src/firebase.test.js`
- `webApp/src/hooks/useDialogA11y.test.js`
- `webApp/src/services/deleteAccountRouting.test.js`
- `webApp/src/services/financialReadModel.test.js`
- `webApp/src/services/trustedFinancial.test.js`
- `webApp/src/theme.tokens.test.js`
- `webApp/src/utils/aggregateCache.test.js`
- `webApp/src/utils/appRecovery.test.js`
- `webApp/src/utils/chartAxis.test.js`
- `webApp/src/utils/deleteAuthUserAfterWipe.test.js`
- `webApp/src/utils/formatters.test.js`
- `webApp/src/utils/insights.test.js`
- `webApp/src/utils/platform.test.js`
- `webApp/src/utils/routing.test.js`
- `webApp/src/utils/security.test.js`

### Tested/reviewed (77)

- `androidApp/src/androidTest/AndroidManifest.xml`
- `androidApp/src/androidTest/res/xml/network_security_config.xml`
- `androidApp/src/debug/AndroidManifest.xml`
- `androidApp/src/debug/res/xml/network_security_config_debug.xml`
- `androidApp/src/main/java/com/tabakpp/app/ReducedMotion.kt`
- `androidApp/src/main/res/drawable/ic_launcher_background.xml`
- `androidApp/src/main/res/drawable/ic_launcher_foreground.xml`
- `androidApp/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`
- `androidApp/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml`
- `androidApp/src/main/res/values/colors.xml`
- `androidApp/src/main/res/values/strings.xml`
- `androidApp/src/main/res/values/themes.xml`
- `androidApp/src/main/res/xml/data_extraction_rules.xml`
- `androidApp/src/staging/google-services.json.example`
- `composeApp/src/androidMain/kotlin/com/tabakpp/app/composeapp/ui/ClipboardHelper.android.kt`
- `composeApp/src/androidMain/kotlin/com/tabakpp/app/composeapp/ui/ExportFileSaver.android.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/Color.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/TabakElevation.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/TabakMotion.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/TabakShapes.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/TabakTheme.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/theme/TabakTypography.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/ClipboardHelper.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/ExportFileSaver.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/AppHeader.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/AppScaffold.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/Gauges.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/GettingStartedCard.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/HistoryChart.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/InsightCard.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/ManualEntryForm.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/MetricBanner.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/SharedUI.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/TrackerCard.kt`
- `composeApp/src/commonMain/kotlin/com/tabakpp/app/composeapp/ui/components/TrackerForm.kt`
- `composeApp/src/iosMain/kotlin/com/tabakpp/app/composeapp/ui/ClipboardHelper.ios.kt`
- `composeApp/src/iosMain/kotlin/com/tabakpp/app/composeapp/ui/ExportFileSaver.ios.kt`
- `composeApp/src/iosMain/kotlin/com/tabakpp/app/composeapp/ui/components/AvatarIdentityBadge.ios.kt`
- `scripts/android-screenshots.ps1`
- `scripts/build-showcase-shots.py`
- `shared/src/androidMain/kotlin/com/tabakpp/app/data/ActivityHolder.kt`
- `shared/src/androidMain/kotlin/com/tabakpp/app/data/AndroidGoogleSignInHelper.kt`
- `shared/src/androidMain/kotlin/com/tabakpp/app/data/AndroidNetworkObserver.kt`
- `shared/src/androidMain/kotlin/com/tabakpp/app/data/LocalSettings.android.kt`
- `shared/src/androidMain/kotlin/com/tabakpp/app/di/Koin.android.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/AuthRepository.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/GoogleSignInHelper.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/data/NetworkObserver.kt`
- `shared/src/commonMain/kotlin/com/tabakpp/app/domain/VersionCodeParser.kt`
- `shared/src/iosMain/kotlin/com/tabakpp/app/data/IosNetworkObserver.kt`
- `shared/src/iosMain/kotlin/com/tabakpp/app/data/LocalSettings.ios.kt`
- `shared/src/iosMain/kotlin/com/tabakpp/app/data/UnsupportedGoogleSignInHelper.kt`
- `shared/src/iosMain/kotlin/com/tabakpp/app/di/Koin.ios.kt`
- `webApp/public/favicon.svg`
- `webApp/public/noise.svg`
- `webApp/scripts/PWA_REGRESSION.md`
- `webApp/scripts/gen-icons.cjs`
- `webApp/scripts/gen-splash.cjs`
- `webApp/src/components/Common.jsx`
- `webApp/src/components/dashboard/DashboardSkeleton.jsx`
- `webApp/src/components/dashboard/GettingStartedCard.jsx`
- `webApp/src/components/feedback/UndoToast.jsx`
- `webApp/src/components/gauges/Gauges.jsx`
- `webApp/src/components/modals/ConfirmModal.jsx`
- `webApp/src/components/modals/Modals.jsx`
- `webApp/src/constants/ui.js`
- `webApp/src/demo/AuthContext.jsx`
- `webApp/src/demo/firebase.js`
- `webApp/src/demo/registryService.js`
- `webApp/src/demo/useRegistry.js`
- `webApp/src/hooks/useMediaQuery.js`
- `webApp/src/index.css`
- `webApp/src/services/dailyLedger.js`
- `webApp/src/utils/chartAxis.js`
- `webApp/src/utils/formatters.js`
- `webApp/src/utils/routing.js`
- `webApp/src/utils/utils.js`

### Reviewed (24)

- `.github/ISSUE_TEMPLATE/bug_report.md`
- `.github/ISSUE_TEMPLATE/config.yml`
- `.github/pull_request_template.md`
- `.gitignore`
- `.nvmrc`
- `LICENSE`
- `androidApp/proguard-rules.pro`
- `composeApp/build.gradle.kts`
- `firebase.staging.firestore.json`
- `firebase.staging.json`
- `gradle/gradle-daemon-jvm.properties`
- `gradle/wrapper/gradle-wrapper.properties`
- `gradlew`
- `gradlew.bat`
- `iosApp/iosApp/ContentView.swift`
- `iosApp/iosApp/iosApp.swift`
- `shared/build.gradle.kts`
- `webApp/.env.example`
- `webApp/.env.staging.example`
- `webApp/.gitignore`
- `webApp/README.md`
- `webApp/postcss.config.js`
- `webApp/tailwind.config.js`
- `webApp/vite.screenshot.config.js`

### Referenced (30)

- `docs/PORTFOLIO_CASE_STUDY.md`
- `docs/audit-2026-10-23.md`
- `docs/audit-2026-11-04.md`
- `docs/audit-2026-11-09.md`
- `docs/audit-2026-11-12/01_REPOSITORY_INVENTORY.md`
- `docs/audit-2026-11-12/02_SECURITY_AUDIT.md`
- `docs/audit-2026-11-12/03_DATA_INTEGRITY_AUDIT.md`
- `docs/audit-2026-11-12/04_CROSS_PLATFORM_AUDIT.md`
- `docs/audit-2026-11-12/05_WEB_AUDIT.md`
- `docs/audit-2026-11-12/06_ANDROID_KMP_AUDIT.md`
- `docs/audit-2026-11-12/07_CONCURRENCY_AUDIT.md`
- `docs/audit-2026-11-12/08_PERFORMANCE_AUDIT.md`
- `docs/audit-2026-11-12/09_PRIVACY_ACCESSIBILITY_RELIABILITY.md`
- `docs/audit-2026-11-12/10_TEST_REPORT.md`
- `docs/audit-2026-11-12/11_CICD_SUPPLY_CHAIN_AUDIT.md`
- `docs/audit-2026-11-12/12_DEPENDENCY_AUDIT.md`
- `docs/audit-follow-up-2026-10-07.md`
- `docs/proposals-f07-f08.md`
- `docs/release-blocker-fixes.md`
- `docs/release-hardening/BASELINE.md`
- `docs/release-hardening/CHANGE_LOG.md`
- `docs/release-hardening/HANDOFF.md`
- `docs/release-hardening/MASTER_PLAN.md`
- `docs/release-hardening/PHASE_7_STAGING_EXECUTION.md`
- `docs/release-hardening/PHASE_8_REAL_STAGING_EXECUTION.md`
- `docs/release-hardening/RC1_PRODUCTION_RELEASE_CHECKLIST.md`
- `docs/release-hardening/RELEASE_GATES.md`
- `docs/release-hardening/STAGING_DEPLOYMENT_RUNBOOK.md`
- `docs/release-hardening/STAGING_QA_REPORT.md`
- `docs/release-hardening/TEST_MATRIX.md`

### This audit (18)

- `docs/audit-2026-12-17/00_CANDIDATE_REGISTRY.md`
- `docs/audit-2026-12-17/00_CONTEXT.md`
- `docs/audit-2026-12-17/01_BASELINE.md`
- `docs/audit-2026-12-17/02_FILE_COVERAGE_MANIFEST.md`
- `docs/audit-2026-12-17/03_DOMAIN_INVARIANTS.md`
- `docs/audit-2026-12-17/04_FINDING_REGISTRY.md`
- `docs/audit-2026-12-17/05_SECURITY_PRIVACY_ASSESSMENT.md`
- `docs/audit-2026-12-17/06_REMEDIATION_DEPENDENCY_GRAPH.md`
- `docs/audit-2026-12-17/07_MIGRATION_COMPATIBILITY.md`
- `docs/audit-2026-12-17/08_VERIFICATION_REPORT.md`
- `docs/audit-2026-12-17/09_PERFORMANCE.md`
- `docs/audit-2026-12-17/10_RESIDUAL_RISK_REGISTER.md`
- `docs/audit-2026-12-17/11_COMMIT_SUMMARY_AND_PR.md`
- `docs/audit-2026-12-17/README.md`
- `docs/audit-2026-12-17/findings/integrity.md`
- `docs/audit-2026-12-17/findings/lead.md`
- `docs/audit-2026-12-17/findings/qa.md`
- `docs/audit-2026-12-17/findings/security.md`

### Binary / asset (20)

- `assets/screenshots/showcase/android-history.png`
- `assets/screenshots/showcase/android-settings.png`
- `assets/screenshots/showcase/android-track.png`
- `assets/screenshots/showcase/web-auth.png`
- `assets/screenshots/showcase/web-history.png`
- `assets/screenshots/showcase/web-settings.png`
- `assets/screenshots/showcase/web-track.png`
- `docs/audit-2026-12-08/evidence/android-track.png`
- `docs/audit-2026-12-08/evidence/web-history-trend.png`
- `docs/audit-2026-12-08/evidence/web-insights-390.png`
- `docs/audit-2026-12-08/evidence/web-settings-320.png`
- `docs/release-hardening/screenshots/android-auth-screen.png`
- `gradle/wrapper/gradle-wrapper.jar`
- `webApp/public/apple-touch-icon.png`
- `webApp/public/icon-192.png`
- `webApp/public/icon-512.png`
- `webApp/public/splash-1125x2436.png`
- `webApp/public/splash-1170x2532.png`
- `webApp/public/splash-1179x2556.png`
- `webApp/public/splash-1290x2796.png`

### History (18)

- `.github/release-notes/v1.0.10.md`
- `.github/release-notes/v1.0.11.md`
- `.github/release-notes/v1.0.12.md`
- `.github/release-notes/v1.0.13.md`
- `.github/release-notes/v1.0.14.md`
- `.github/release-notes/v1.0.15.md`
- `.github/release-notes/v1.0.16.md`
- `.github/release-notes/v1.0.17.md`
- `.github/release-notes/v1.0.18.md`
- `.github/release-notes/v1.0.19.md`
- `.github/release-notes/v1.0.20.md`
- `.github/release-notes/v1.0.21.md`
- `.github/release-notes/v1.0.22.md`
- `.github/release-notes/v1.0.23.md`
- `.github/release-notes/v1.0.24.md`
- `.github/release-notes/v1.0.7.md`
- `.github/release-notes/v1.0.8.md`
- `.github/release-notes/v1.0.9.md`

### Generated (2)

- `functions/package-lock.json`
- `webApp/package-lock.json`

