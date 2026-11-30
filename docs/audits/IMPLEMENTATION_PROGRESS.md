# Tabakpp — Implementation Progress

**Last Updated:** 2026-11-30  
**Current Phase:** Complete — All 8 Phases Finished & Verified

## Phase Status

- [x] **Phase 1: Repository discovery, baseline builds, tests, and screenshots**
  - Audited Web (`webApp/`), KMP (`shared/`), Compose (`composeApp/`), Android (`androidApp/`), Firestore rules (`firestore.rules`), and Functions (`functions/`).
  - Captured 20 baseline screenshots + automated DOM truncation/overflow telemetry in `docs/audits/screenshots/before/`.
  - Authored `docs/audits/PRODUCT_AUDIT.md`.
- [x] **Phase 2: Critical security, data-integrity, and crash fixes**
  - Fixed Android `HistoryScreen.kt` baseline-savings invariant (`baselineSavedLifetime` gated on baseline presence) and added the population-level life-expectancy disclaimer.
  - Fixed Web `SettingsScreen.jsx` economics clamping parity (`clampEconomicsInput` matching Firestore rules bounds — `TABAK-009`).
  - Fixed Android `Color.kt` default accent/danger parity (`#FF5F5F` / `#FF1111`), `TabakTheme.kt` (`onPrimary = Color.Black`, `reducedMotion` gating), and `SettingsScreen.kt` `"ADD NEW TRACKER"` WCAG contrast (`Color.Black` on `accentColor`) + 8-tracker cap.
  - Replaced `root.innerHTML` interpolation in `webApp/src/main.jsx` with safe DOM APIs.
- [x] **Phase 3: Design-system improvements**
  - Refined `tailwind.config.js`, `index.css`, and `Common.jsx` with a layered obsidian surface ramp (`bg-base`, `bg-panel`, `bg-card`, `bg-elevated`, `bg-control`), disciplined `16px`/`10px` radii, clean sentence-case typography with `tabular-nums`, and consistent 4/8/12/16/24 spacing scale.
- [x] **Phase 4: Complete UI/UX redesign and responsive layout corrections**
  - Replaced the overlapping floating bottom pill on desktop with centered inline navigation in `TopBanner.jsx` (`>=768px`) and a grounded translucent bottom tab bar (`BottomNav.jsx`) on mobile (`<768px`), using `useMediaQuery.js` so only one `<nav aria-label="Main navigation">` landmark is active at any viewport.
  - Scoped Card Density selector to a contextual Track toolbar (Web `App.jsx` & Android `AppHeader.kt`).
  - Redesigned `TrackerCard.jsx`, `MetricBanner.jsx`, `HistoryScreen.jsx`, `InsightsScreen.jsx`, `SettingsScreen.jsx`, `AuthScreen.jsx`, and all modals (`ConfirmModal`, `Modals`, `ProtocolFormOverlay`, `EditOverlay`, `ManualEntryOverlay`, `UndoToast`).
  - Eliminated all confirmed text truncations (`Cigarettes`, `Roll-ups`, session log dates, life-estimate hints, density labels) and chart axis clipping.
- [x] **Phase 5: Functional repairs and feature completion**
  - Added inline range validation to `ProtocolFormOverlay.jsx`, empty-config guards to `EditOverlay.jsx` & `ManualEntryOverlay.jsx`, save confirmation toast for display name, auto-dismiss for success `AlertOverlay`, 8-tracker cap UI state, per-tracker breakdown lines on History rows, explicit `vs yesterday` delta label, and fully interactive demo mode (`src/demo/useRegistry.js` & `registryService.js`).
  - Improved Android `HistoryChart.kt` with Peak/Today summary and date range labels, and aligned Android `TrackScreen.kt` empty state copy with Web.
- [x] **Phase 6: Architecture, performance, and accessibility improvements**
  - Trimmed `@fontsource/inter` imports in `main.jsx` to Latin + Latin-Extended subsets (`vendor.css` −80%, 40+ unused font files removed, build time −21%, `index.css` −20%, `index.js` −14%).
  - Fixed WCAG 2.5.3 Label-in-Name and Violet accent contrast (`>= 4.5:1` across all 10 accents) verified with 0 axe-core violations.
  - Added `prefers-reduced-motion` gating to `InsightsScreen.jsx` `<Bar>` and Android `TabakTheme.kt`.
- [x] **Phase 7: Visual regression testing and functional verification**
  - Fixed cross-platform Chromium discovery and canonical `#FF5F5F` accent in `webApp/scripts/screenshot.mjs`.
  - Captured and visually inspected after screenshots across `320`, `390`, `640@200%`, `768`, `1440`, `1920` (`docs/audits/screenshots/after/`) and regenerated README showcase screenshots (`assets/screenshots/showcase/web-*.png`).
  - Passed all suites: Web ESLint (0/0), Web Vitest (629/629), Web Build, Web `audit:prod` (0), Web `test:a11y` (0 violations), Web `test:pwa` (PASS), Firestore Rules Emulator (204/204), Cloud Functions unit (69/69) & emulator integration (30/30, 0 HIGH/CRITICAL prod audit), Kotlin/Compose/Android unit tests (PASS), Android `lintDebug`, `assembleDebug`, `assembleDebugAndroidTest`, `assembleRelease` (R8), and `assembleStaging` (PASS), plus live Android API 35 KVM emulator instrumentation (`:androidApp:connectedDebugAndroidTest`, **33/33**, `GATE: PASS`).
  - Live Android emulator visual verification across Auth, Track, History (chart + At a Glance + Session Log), Insights, and Settings on `tabakpp_api35` caught and fixed two real layout bugs: (1) `composeApp/.../ui/screens/auth/AuthScreen.kt` (`.padding` before `.verticalScroll` + 160dp dead vertical spacers clipping `SIGN IN` on compact displays; aligned tagline to `"TRACK DAILY HABITS WITH CLARITY"`); (2) `composeApp/.../ui/screens/InsightScreen.kt` (cramped 3-column nested MTD cards breaking `CONSUMED`, `BASELINE`, and `103,40 €` mid-word; refactored to 2-column + full-width flat `Surface` tiles with `AutoMirrored` icons).
  - Cleaned up untracked temporary screenshot directories (`assets/screenshots/web/`, `docs/audits/screenshots/`) so only the 4 updated showcase screenshots (`assets/screenshots/showcase/web-*.png`) and audit markdown docs remain in the working tree.
- [x] **Phase 8: Portfolio documentation and final build verification**
  - Updated `README.md` (v1.0.20, AGP 9.5, interactive demo quickstart, audit links, prioritized roadmap) and finalized `docs/audits/PRODUCT_AUDIT.md`.

## Remaining Limitations / Unverified Items
- None for Web, Firestore Rules, Cloud Functions, Kotlin/Compose unit suites, or Android API 35 instrumentation.
- iOS (`iosSimulatorArm64Test`) requires macOS + Xcode and cannot execute on a Linux host (verified in CI).
