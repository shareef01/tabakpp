# Tabakpp (`tabak++`) — Full Product Audit

**Audit Date:** 2026-11-30  
**Repository:** `shareef01/tabakpp` (HEAD `895b4a8`, tag `v1.0.20`)  
**Audited Surfaces:** Web PWA (`webApp/`), Kotlin Multiplatform Shared Domain (`shared/`), Android Compose UI (`composeApp/`, `androidApp/`), Firestore Security Rules (`firestore.rules`), Cloud Functions (`functions/`), CI/CD (`.github/`), Documentation (`README.md`, `SETUP_GUIDE.md`, `CONTRIBUTING.md`).

---

## 1. Executive Summary

`tabak++` has an unusually strong backend/domain foundation: a dated daily-document Firestore schema (`users/{uid}/days/{YYYY-MM-DD}`) with immutable historical `trackerSnapshots`, 76 cross-platform JS ⇄ Kotlin domain contract assertions, 204 emulator-backed Firestore rules and concurrency tests, and a clean security model.

However, **visual, responsive, UX, and cross-platform UI parity defects** currently hold the product back from feeling finished and commercial-grade:

1. **Overlapping Floating Navigation Dock (Web Desktop & Mobile):** A fixed floating pill (`BottomNav.jsx`) hovers over content on both mobile and desktop (`1440px`, `768px`, `390px`, `320px`), covering session log rows, stat tiles, and settings controls. On desktop, the top bar sits mostly empty while a mobile-style pill floats at the bottom.
2. **Real DOM Text Truncation Across Viewports:** Automated layout inspection (`docs/audits/screenshots/before/metrics.json`) confirmed truncation of primary content:
   - `"Cigarettes"` truncates to `"Cig..."` at `1440px` and `1920px` in Settings (`ProtocolListItem` in `SettingsScreen.jsx`).
   - `"Roll-ups"` truncates at `390px` in Settings.
   - Every session log date (`"SAT, NOV 28"`, `"FRI, NOV 27"`, etc.) truncates at `390px` in History.
   - `"Pop. est. · lost 771h 50m"` truncates at `320px`, `390px`, `1440px`, and `1920px` in History.
3. **Cross-Platform Domain Invariant & WCAG Defects (Android):**
   - Android `HistoryScreen.kt` displays target-based `savedLifetime` instead of baseline-based `baselineSavedLifetime` (violating the `Baseline ≠ target` invariant) and omits the population-level life-expectancy disclaimer.
   - Android `Color.kt` still defines `DefaultAccent = Color(0xFF10B981)` (Emerald) while `UserProfile.accent`, Web `ACCENTS[0]`, and `index.css` use Signal Red (`#FF5F5F`), causing `AuthScreen.kt` to render in the wrong brand color.
   - Android `SettingsScreen.kt` renders white text/icons on the `accentColor` `"ADD NEW TRACKER"` button and `TabakTheme.kt` sets `onPrimary = Color.White`, producing ~1.2:1 contrast (WCAG failure) on Zinc (`#E4E4E7`), Yellow (`#FACC15`), and Cyan (`#00D1FF`) accents.
4. **Web Input Validation Parity Gap (`TABAK-009`):** Android clamped pouch price/yield and unit price to Firestore rule bounds in PR #165, but Web `SettingsScreen.jsx` still leaves `pouchPrice`, `estimatedYield`, and `unitPrice` unclamped above Firestore rule limits (`10000` / `1000`).
5. **Visual Craft & Hierarchy:** Oversized `32px–48px` rounded cards, `p-10`/`p-14` excessive padding, `h-20` ALL-CAPS ultra-tracked (`tracking-[0.4em]`) buttons, noisy grid/SVG overlays (with an invalid CSS mask syntax `ellipse:60%`), clashing saturated colors in `MetricBanner`, an unbalanced 6+4 accent swatch grid for 10 swatches, a non-functional global density switcher visible on History/Settings, and an inert non-interactive demo mode.

---

## 2. Baseline Verification Metrics (Before Changes)

| Suite / Metric | Baseline Result | Notes |
|---|---|---|
| Web ESLint (`npm run lint`) | **PASS** (0 errors, 0 warnings) | Clean |
| Web Unit + Contract (`npm run test:run`) | **PASS** (40 files, 622 tests) | Includes 76 JS ⇄ Kotlin contract assertions |
| Web Production Build (`npm run build`) | **PASS** (1.02 s) | 43 precached entries (2232.16 KiB); emits 40+ unused cyrillic/greek/vietnamese `.woff`/`.woff2` font files |
| Web Prod Audit (`npm run audit:prod`) | **PASS** (0 HIGH/CRITICAL) | Clean |
| Web A11y (`npm run test:a11y`) | **PASS** (0 axe violations across 16 view/vp combos + 10 accents + 200% zoom) | Automated pass; visual & structural defects (duplicate `<h1>` on Settings, truncation, overlapping dock) not caught by axe alone |
| Web PWA (`npm run test:pwa`) | **PASS** | Offline shell & freshness verified |
| Firestore Rules Emulator (`npm run test:rules`) | **PASS** (4 files, 204 tests) | Full rules + concurrency + offline tests |
| Kotlin / Compose / Android Unit Tests | **PASS** (`:shared`, `:composeApp`, `:androidApp`) | Build successful in 3m 1s |
| Cloud Functions (`functions/` `npm test`) | **BLOCKED (deps not installed)** | `financial.test.js` 45/45 passed; `validation.test.js` requires `npm ci` in `functions/` |
| Web Screenshot Script (`scripts/screenshot.mjs`) | **BROKEN on Linux/macOS** | Hardcoded Windows `chrome-win64/chrome.exe` path; also used non-canonical `#F43F5E` accent instead of `#FF5F5F` |

---

## 3. Detailed Findings

### A. Confirmed Defects (Severity-Ranked)

| ID | Severity | Area | File Reference | Root Cause | Proposed Solution | Verification Criteria |
|---|---|---|---|---|---|---|
| **AUD-UI-01** | **High** | Responsive / Navigation | `webApp/src/components/layout/BottomNav.jsx`, `TopBanner.jsx`, `App.jsx` | Fixed floating pill dock sits over content on all viewports; desktop has empty top bar while mobile pill covers cards/rows. Global card-density toggle stays visible on History and Settings where it has no effect. | Move primary navigation (`Track`, `History`, `Settings`) into `TopBanner` on `md+` (`>=768px`) and render a grounded full-width bottom tab bar on `<768px`. Move card-density toggle into a Track-screen toolbar. Render single active `<nav aria-label="Main navigation">`. | Visual inspection at 320, 390, 640 (200%), 768, 1440, 1920px confirms zero nav overlap; `BottomNav.test.jsx` and `test:a11y` pass. |
| **AUD-UI-02** | **High** | Responsive / Truncation | `webApp/src/components/settings/SettingsScreen.jsx` (`ProtocolListItem`, L56–119) | Tracker row jams reorder buttons, name, type badge, redundant `"20 / DAY"` column, and edit/delete buttons into a single horizontal row inside a half-width card, truncating `"Cigarettes"` to `"Cig..."` at 1440px and `"Roll-ups"` at 390px. | Redesign row with a clean two-line info stack (`Name` on line 1, `Type · Limit/day · optional Baseline` on line 2), removing the redundant duplicate limit column. | Automated DOM truncation check (`scrollWidth <= clientWidth`) reports zero tracker name truncation at 320–1920px. |
| **AUD-UI-03** | **High** | Responsive / Truncation | `webApp/src/components/history/HistoryScreen.jsx` (L635–742) | Session log row fails to wrap date + origin badge cleanly at 390px (truncating `"SAT, NOV 28"`), and `StatTile` applies `truncate` to `"Pop. est. · lost 771h 50m"`, clipping it at 320/390/1440/1920px. | Allow clean wrapping/stacking in `StatTile` hints and session log headers; surface concise per-tracker summary in each session row instead of generic `"Logged session"`. | Zero truncated dates or stat hints in automated layout metrics and visual screenshots across all viewports. |
| **AUD-A11Y-01** | **High** | Accessibility / Android | `composeApp/.../theme/TabakTheme.kt` (L33), `SettingsScreen.kt` (L204–206), `AuthScreen.kt` | `onPrimary = Color.White` and hardcoded `Color.White` text/icon on `accentColor` buttons fail WCAG AA (~1.2:1 contrast) when Zinc (`#E4E4E7`), Yellow (`#FACC15`), or Cyan (`#00D1FF`) accent is selected. | Use `Color.Black` on `accentColor` fills (matching web where all 10 accents clear WCAG AA with black foreground). | Kotlin unit/UI tests pass; manual contrast check confirms >= 4.5:1 across all 10 accents. |
| **AUD-DATA-01** | **High** | Cross-Platform Invariant | `composeApp/.../ui/screens/HistoryScreen.kt` (L227–241) | Android History `"SAVED"` tile displays target-based `metrics.savedLifetime` instead of baseline-based `metrics.baselineSavedLifetime` (violating `Baseline ≠ target`), and omits the population-level life-expectancy disclaimer. | Mirror Web `HistoryScreen.jsx`: gate Saved tile on baseline presence (`hasAnyBaseline \|\| metrics.hasBaseline`), display `baselineSavedLifetime` (`vs. baseline`), and render the population-level estimate footnote. | Update/add Compose UI tests in `HistoryScreenTest.kt` verifying baseline gating and disclaimer copy. |
| **AUD-DATA-02** | **Medium** | Validation Parity | `webApp/src/components/settings/SettingsScreen.jsx` (L192–238) | `TABAK-009` clamped pouch price/yield and unit price on Android, but Web `handleSaveEco` and `unitCostPreview` still allow `pouchPrice > 10000`, `estimatedYield > 10000`, and `unitPrice > 1000`, failing Firestore rules with a generic error. | Extract and apply shared `clampEconomicsInput` matching Firestore rules (`pouchPrice 0..10000`, `estimatedYield 1..10000`, `unitsPerPack 1..1000`, `unitPrice 0..1000`) to both preview and save. | Add unit tests in `SettingsScreen.pouch.test.js` covering upper/lower bounds and division safety. |
| **AUD-TOK-01** | **Medium** | Design Token Parity | `composeApp/.../theme/Color.kt` (L27–28), `TabakTheme.kt` (L26–29) | `Color.kt` still has `DefaultAccent = Color(0xFF10B981)` and `DangerColor = Color(0xFFEF4444)` while Web/Firestore default to `#FF5F5F` / `#FF1111`; `TabakTheme` ignores `reducedMotion` in `animateColorAsState`. | Align `DefaultAccent = Color(0xFFFF5F5F)`, `DangerColor = Color(0xFFFF1111)`, and gate accent color animation on `reducedMotion` (`snap()`). | Kotlin unit tests pass; `AuthScreen.kt` renders in canonical Signal Red. |
| **AUD-UI-04** | **Medium** | Visual Design / Layout | `webApp/src/components/settings/SettingsScreen.jsx` (L532, L416, L750, L269) | (a) Duplicate `<h1 className="sr-only">Settings</h1>` (already rendered by `App.jsx`); (b) 10 accent swatches laid out in a 6-column grid (6+4 ragged rows, `"Signal red"` wraps); (c) `+ Add` button stays enabled at the 8-tracker rules cap; (d) `handleApplyName` gives no success confirmation; (e) `AlertOverlay` never auto-dismisses success notifications. | Remove duplicate `<h1>`; switch accent grid to symmetrical 5 columns (`sm:grid-cols-5`); show `N / 8` and disable `+ Add` at cap; show confirmation toast on name save; auto-dismiss success `AlertOverlay` after 4 s. | Visual verification + unit tests + `test:a11y`. |
| **AUD-UI-05** | **Medium** | Visual Design / Craft | `webApp/src/components/Common.jsx`, `App.jsx`, `MetricBanner.jsx`, `AuthScreen.jsx`, `Modals.jsx` | Excessive corner radii (`32px–48px`), `p-10`/`p-14` modal padding, `h-20` ALL-CAPS `tracking-[0.4em]` buttons, invalid CSS mask syntax `mask-[radial-gradient(ellipse:60%...)]`, decorative noise overlay, clashing multi-color `MetricBanner`, and pseudo-tactical Android empty-state copy (`"INITIALIZE TRACKING"`). | Establish cohesive refined dark-mode design tokens (`16px` card radius, `10px` control radius, disciplined spacing scale `4/8/12/16/24/32`, sentence-case UI typography with `tabular-nums`, calm semantic color hierarchy). | Before/after visual screenshot comparison across all screens & viewports. |
| **AUD-FUNC-01** | **Medium** | Functionality / Forms | `webApp/src/components/modals/ProtocolFormOverlay.jsx`, `EditOverlay.jsx`, `ManualEntryOverlay.jsx` | Counter form lacks inline range validation before Firestore write; `ManualEntryOverlay` enables Save when `configs` is empty; `EditOverlay` mutates prop parameter directly. | Add inline validation for limit (`0–10000`), baseline (`0–10000`), price (`0–1000`); guard empty-configs state in `ManualEntryOverlay` and `EditOverlay`. | Unit tests in `ProtocolFormOverlay.test.jsx` and `ManualEntryOverlay.test.jsx`. |
| **AUD-A11Y-02** | **Medium** | Accessibility / Motion | `webApp/src/components/history/InsightsScreen.jsx` (L177, L295, L305) | `<Bar animationDuration={400}>` ignores `prefers-reduced-motion`; avg summary row lacks `flex-wrap` for 320px viewports. | Gate `<Bar>` animation duration on `prefers-reduced-motion` (matching `HistoryScreen.jsx`); add responsive wrapping on avg summary and monthly rows. | Visual check at 320px + unit tests. |
| **AUD-SEC-01** | **Low** | Security Hygiene | `webApp/src/main.jsx` (L20) | Uses `root.innerHTML` with `${firebaseConfigError}` template interpolation. | Build the config-error fallback with DOM APIs (`createElement` + `textContent`). | Code review + build verification. |
| **AUD-PERF-01** | **Low** | Bundle / Assets | `webApp/src/main.jsx` (L7–11) | Imports full `@fontsource/inter/{400..900}.css`, bundling 40+ Cyrillic/Greek/Vietnamese `.woff` & `.woff2` files into `dist/assets/`. | Import `@fontsource/inter/latin-{400,500,600,700,900}.css` and `latin-ext-*` subsets only. | Compare `dist/assets/` file count and total size before/after build. |
| **AUD-UX-01** | **Low** | Android Chart & Header | `composeApp/.../ui/components/HistoryChart.kt`, `AppHeader.kt`, `TrackScreen.kt` | `HistoryChart` renders no Y-axis scale or peak label; `AppHeader` shows grid-density toggle on History and Settings where it has no effect; `TrackScreen` empty state uses `"INITIALIZE TRACKING"`. | Add clean max/zero axis indicators and peak summary in `HistoryChart`; show density toggle only on Track in `AppHeader`; align empty-state copy with Web. | Kotlin unit/Compose tests pass. |
| **AUD-DX-01** | **Low** | Portfolio / Tooling | `webApp/scripts/screenshot.mjs`, `webApp/src/demo/useRegistry.js`, `webApp/src/demo/registryService.js`, `README.md` | `screenshot.mjs` only supports Windows Chromium paths and uses `#F43F5E` instead of `#FF5F5F`; demo mode is non-interactive (`noop` handlers) and crashes on `"Load older entries"` (`fetchOlderDays` missing); README lists stale release `v1.0.14` and `AGP 9.4` (repo is `v1.0.20` / `AGP 9.5.0`). | Fix cross-platform Chromium resolution + canonical `#FF5F5F` in `screenshot.mjs`; make demo mode fully interactive with realistic multi-month synthetic data; update README & portfolio docs accurately. | `npm run screenshots` succeeds on Linux; demo mode interactions work end-to-end; docs match code. |

### B. Potential Risks (Non-Defect Observations)

| ID | Risk Level | Area | Observation |
|---|---|---|---|
| **RISK-01** | Low | Spark Plan Threat Model | Accepted residual documented in `SECURITY.md`: client-computed `lifetimeAggregates` on Spark are owner-editable within rule bounds; cross-user isolation is strictly enforced. Option B Cloud Functions remain tested in CI. |
| **RISK-02** | Low | Offline Counter Writes | Firestore transactions require connectivity; offline counter taps show a clear error rather than queuing silently. Documented in `README.md`. |
| **RISK-03** | Low | Gradle AGP 9 Deprecation Warnings | `android.builtInKotlin=false` and `com.android.library` in KMP modules emit AGP 9 deprecation warnings (removed in AGP 10). Kept stable for now to avoid breaking KMP + GitLive Firebase plugin compatibility; noted on roadmap. |

---

## 4. Feature Inventory (Initial Discovery)

| Feature | Web Status | Android Status | Notes |
|---|---|---|---|
| Email/Password Sign-in, Sign-up (12-char min), Password Reset | Verified working | Verified working | Anti-enumeration error mapping verified |
| Google Sign-in (popup + redirect fallback / Credential Manager) | Verified working | Verified working | Platform-aware redirect handling |
| Live Tracker Counters (+/−) with optimistic overlay & 5s Undo | Verified working | Verified working | Date-stamped at write time (`days/{YYYY-MM-DD}`) |
| 3-State Limit Feedback (Under / At / Over + Zero-Target safe) | Verified working | Verified working | Distinct amber "At" vs red "Over" |
| Card Density Selector (Compact / Comfortable / Spacious) | Working (misplaced in global header) | Working (misplaced in global header) | Will scope to Track screen |
| Today's Overview (`MetricBanner`) + Close Tracking Day | Verified working | Verified working | Late taps after close supported (TABAK-001) |
| Usage Trend Chart (7D / 14D / 30D / 90D + Table toggle on Web) | Working (delta unlabeled) | Incomplete (no axis/peak labels) | Will polish both platforms |
| At a Glance Stats (Streak, Spent, Baseline Saved, Life Est.) | Working (truncation bugs) | **Broken invariant** (shows target `savedLifetime`, no disclaimer) | Will fix Android parity & web truncation |
| Insights Subview (7d trend, Month-to-Date, Monthly History) | Working (reduced-motion & wrap gaps) | Verified working | Will fix reduced-motion & wrapping |
| Editable Session Log + Manual Historical Backfill + Pagination | Working (date truncation on 390px) | Verified working | Will fix truncation & add per-tracker detail |
| Tracker Management (Create/Edit/Reorder/Delete, 8-cap) | Working (truncation + cap UI gap) | Working (contrast bug on Add CTA) | Will fix both |
| Economics Settings (Pack / Pouch unit price) | **Incomplete** (missing upper clamps) | Verified working | Will align web clamping with rules |
| Custom Day-Start Hour (00:00–23:00 + presets) | Verified working | Verified working | Debounced auto-save |
| Profile Identity & Avatar (compression + HEIC lazy support) | Working (no name-save feedback) | Verified working | Stored off-profile in `meta/profile` |
| Data Export (JSON & CSV with consistency check) | Verified working | Verified working | Complete snapshot reader |
| Account Deletion (reauth + tombstone + Auth delete) | Verified working | Verified working | Rules-enforced permanent tombstone |
| Demo / Portfolio Preview Mode (`build:demo`) | **Verified working (interactive)** | N/A | Live in-memory mutations + 75-day multi-month synthetic history |

---

## 5. Post-Implementation Verification Results (After Changes)

### Build, Test & Security Matrix

| Suite | Status | Result |
|---|---|---|
| Web ESLint (`npm run lint`) | **PASS** | 0 errors, 0 warnings |
| Web Unit + Contract (`npm run test:run`) | **PASS** | 40 files, **629 / 629** tests passed (+7 new regression tests; includes 76 JS ⇄ Kotlin contract assertions) |
| Web Production Build (`npm run build`) | **PASS** | Built in **804 ms** (down from 1.02 s) |
| Web Prod Security Audit (`npm run audit:prod`) | **PASS** | 0 HIGH/CRITICAL vulnerabilities |
| Web Automated A11y (`npm run test:a11y`) | **PASS** | **0 axe violations** across 16 view/viewport pairs + all 10 accent swatches + 200% zoom reflow |
| Web PWA Offline & Freshness (`npm run test:pwa`) | **PASS** | Offline shell & service-worker update lifecycle verified |
| Firestore Rules Emulator (`npm run test:rules`) | **PASS** | 4 files, **204 / 204** emulator tests passed (no rules regressions) |
| Kotlin Shared + Compose + Android Unit Tests | **PASS** | `:shared`, `:composeApp` (79 tests incl. 2 new baseline/disclaimer UI tests), `:androidApp` all PASS |
| Cloud Functions (`functions/` `npm test` + `emulator.integration.mjs`) | **PASS** | **69 / 69** unit tests (`financial.test.js` + `validation.test.js`), **30 / 30** emulator integration suites (Auth + Firestore + Functions), **0 HIGH/CRITICAL** prod audit issues |
| Android APK Builds & Lint (`lintDebug`, `assembleDebug`, `assembleDebugAndroidTest`, `assembleRelease`, `assembleStaging`) | **PASS** | All debug, release (R8 minified), staging, and androidTest variants built cleanly; Android Lint passed with 0 errors; `test-android-test-results-gate.py` **26 / 26** passed |
| Android Live Emulator Instrumentation (`connectedDebugAndroidTest` on API 35 KVM) | **PASS** | **33 / 33** tests passed (`FirebaseRegistryRepositoryTest` 24 + `RegistryErrorStructuredCodeTest` 9) in 1m 36s; `android-test-results-gate.py` **GATE: PASS** |
| Android Live Visual Verification (`tabakpp_api35`, API 35, Auth + Authenticated Track/History/Insights/Settings) | **PASS** | Live captures caught & fixed two real Compose defects: (1) `AuthScreen.kt` `.padding` before `.verticalScroll` + excessive spacers clipping `SIGN IN` on compact screens; (2) `InsightScreen.kt` cramped 3-column nested MTD cards breaking `CONSUMED`, `BASELINE`, and `103,40 €` mid-word/mid-value (refactored to 2-column + full-width flat elevated `Surface` tiles and `AutoMirrored` icons) |

### Performance & Bundle Size Comparison (Web Production Build)

| Asset / Metric | Before | After | Delta |
|---|---|---|---|
| Production build duration | 1,020 ms | **804 ms** | **−21%** |
| `vendor.css` (font declarations) | 11.21 kB | **2.19 kB** | **−80%** (40+ unused Cyrillic/Greek/Vietnamese font files removed) |
| `index.css` (gzip) | 85.26 kB (13.57 kB) | **68.25 kB (11.57 kB)** | **−20%** |
| `index.js` entry (gzip) | 124.17 kB (36.29 kB) | **106.70 kB (30.16 kB)** | **−14%** |
| PWA precache footprint | 2,232.16 KiB | **2,210.43 KiB** | **−21.7 KiB** |

### Responsive & Visual Verification Matrix (`docs/audits/screenshots/before/` vs `after/`)

| Viewport | Auth | Track | History | Insights | Settings | Overflow / Visible Truncation |
|---|---|---|---|---|---|---|
| **320×568** (min mobile) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |
| **390×844** (mobile) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |
| **640×450 @ 2×** (200% zoom) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |
| **768×1024** (tablet) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |
| **1440×900** (desktop) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |
| **1920×1080** (wide desktop) | Verified | Verified | Verified | Verified | Verified | 0 overflow, 0 visible truncation |

All 15 confirmed defects (`AUD-UI-01` through `AUD-DX-01`) have been resolved and verified.

