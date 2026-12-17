# Independent QA & test-gap audit — base `f83c11a` (2026-12-17)

Agent: `qa-audit` (task-7). Scope: test-suite strength, adversarial probes, verification plan.
Only write in repo: this file. All probes/scratch tests live in `/tmp/qa-probe/`.

**Workspace note (important for re-verification):** the tree was clean at `f83c11a` when QA started
(01:22 CET). During QA, concurrent remediation edits landed on 11 tracked files (`firestore.rules`,
`useRegistry.js`, `registryService.js`, `RegistryViewModel.kt`, `Models.kt`, `FirebaseRegistryRepository.kt`,
`RegistryRepository.kt`, 5 test files) and the coverage run reports 666 tests vs. the 650 baseline.
All findings below were verified against **base** via `git show f83c11a:<path>`. Probe imports were either
unmodified at base (`smokingCalculator.js`, `ExportBuilder.js`, `functions/validation.js`, `App.jsx`) or
base-identical functions (`trustedExecute`, `resolveTrackingDateForMutation`, `validateCounts`,
`mergeHistoricalEditCounts`). QA-01…QA-04 are **not** addressed by the concurrent L-01/L-02/L-03 edits.

---

## (a) Confirmed QA findings

### QA-01 — Web trusted-write route derives the day date from device TZ while the server/Android use the stored profile timezone

- **Severity:** P2 if OPTION_B is enabled; P3 in the current parked deployment (flag off, no functions deployed).
- **Classification:** confirmed defect (latent / gated by OPTION_B). **Confidence:** high (code path + repro).
- **Platforms:** Web (`webApp`), server callables; Android is internally consistent (profile TZ for both).
- **Base locations:**
  - `functions/validation.js` L183-189 (`resolveCurrentTrackingDate`), L209-250 (`resolveUserTrackingDate`: stored `profile.timeZone` wins), L114-118 (`computeTrackingDateForZone`), L252+ (`requireCounterDate`).
  - `functions/index.js` L161-169 (resolves `currentTrackingDate` from profile/request TZ), L177-192 (`date` must be current/grace; `DAY_CLOSE` future rejected), L549-550 (persists `timeZone`).
  - `webApp/src/services/registryService.js` base L39-45 (`trustedExecute` uses `profile?.timeZone`), L814-826 (`adjustCounter` sends caller `trackingDate` as `date`).
  - `webApp/src/hooks/useRegistry.js` base L150-158 (`resolveTrackingDateForMutation` calls `getTrackingDate(now, dayStartHour)` with **no** timezone), L646-700 (`increment` uses that date), L778-792 (`endDay` closes that date).
  - Android parity: `RegistryViewModel.kt` base L300-309 (`currentTrackingDate` uses `resolvedTimeZone()`), L323-334 (`trackingDateForMutation` uses `currentTrackingDate`), L715-726 (gateway stamps same zone).
- **Root cause:** After the first trusted call, the server persists `profile.timeZone` (device zone at that time) and thereafter always computes `currentTrackingDate` from it. Android uses `resolvedTimeZone()` (profile first) for both the mutation `date` and `currentTrackingDate`. Web uses the profile TZ only for `currentTrackingDate`; the mutation/close `date` always comes from the device clock (`resolveTrackingDateForMutation` / `App.jsx` L224-232 `today`). When the device zone later differs from the persisted profile zone (travel, moved device, vpn), web writes/close target a different date than the server's "today".
- **Preconditions:** OPTION_B enabled (`VITE_OPTION_B_LEDGER=1`, account `financialMode === 'OPTION_B'`), at least one prior trusted call so `profile.timeZone` is set, and current device zone differs from it.
- **Reproduction (scratch probe `/tmp/qa-probe/tracking-date.test.mjs`, run from `webApp`):**
  - `npx vitest run --config /tmp/qa-probe/vitest.config.mjs tracking-date`
  - Scenario `now = 2026-10-16T00:30:00Z`, device `Asia/Tokyo`, profile `Europe/Berlin`, dayStart 6:
    `webMutationDate=2026-10-16`, `serverCurrent=2026-10-15`, `grace=2026-10-15`;
    `requireCounterDate('2026-10-16','2026-10-15','2026-10-15')` -> `COUNTER_MUST_TARGET_CURRENT_DATE`.
  - Actual web default-local path under `TZ=Asia/Tokyo`: `{"local":"2026-10-16","explicitDevice":"2026-10-16","explicitBerlin":"2026-10-15"}`.
  - `DAY_CLOSE` for the same date is also rejected (`DAY_CLOSE_FUTURE_DATE`, `index.js` L192); if the device is behind the profile zone, web closes/edits a different day than Android/server.
- **Expected vs observed:** Expected web mutation `date` and `currentTrackingDate` to share one timezone (Android parity). Observed: every OPTION_B tap can fail with a backend rejection, or web silently targets a different day than Android.
- **User impact:** OPTION_B users traveling/changing timezone cannot log taps or close the day on web (Android works); web and Android can disagree on which day is "today". No stored-data loss on rejection.
- **Proposed fix:** Derive web's mutation/close date from the same zone as `trustedExecute` (e.g., expose the resolved profile TZ in `profileSettings` and pass it to `getTrackingDate`/`resolveTrackingDateForMutation`; or compute `date` server-side when trusted). Add tests: `closeDayRouting.test.js` with `profile.timeZone !==` machine TZ; emulator/callable test with two different TZs; web hook test.
- **Alternatives:** server-only date assignment (stronger; returns `date` in result); store no profile TZ and always use request TZ (requires server change). Do not silently fall back to device TZ.

### QA-02 — App-level modal state survives account switching: previous user's history edit is shown and can be saved into the new account

- **Severity:** P2 (privacy leak + cross-account data corruption). **Classification:** confirmed defect. **Confidence:** high (code trace; no App-level test exists).
- **Platforms:** Web only.
- **Base locations:**
  - `webApp/src/App.jsx` L204-212: the `[user?.uid]` reset effect only clears `isHydrated`, `settings`, `incrementUndo`.
  - `webApp/src/App.jsx` L215-222: `isAddOpen`, `editTarget`, `editProtocol`, `isManualEntryOpen`, `showEndDayConfirm`, `protocolToDelete` are not cleared.
  - `webApp/src/App.jsx` L631-648: `EditOverlay` renders whenever `editTarget` is truthy inside the authenticated fragment; `onSave` uses the **current** `user.uid` with the **stale** `editTarget` (`updateHistoricalDay(editTarget.logDate, counts)` / `updateHistoricalLog(id, counts)`).
  - `webApp/src/components/modals/EditOverlay.jsx` L16-49: uses `log.trackerSnapshots` names/counts from the old account as the initial form state.
  - `webApp/src/components/history/HistoryScreen.jsx` L124-131: day edit target is `{ logDate: date, counts, trackerSnapshots, __dayDoc: true }`.
  - `webApp/src/context/AuthContext.jsx` L53-59: `onAuthStateChanged` only `setUser`; no reload/unmount; `AppContent` is never keyed by uid.
- **Root cause:** `AppContent` stays mounted across `user` transitions. On `A -> null` the authenticated fragment (including modals) unmounts, but modal state lives in `AppContent` and is not reset. On `null -> B` (or direct `A -> B`), `editTarget` from A re-renders for B. Day documents use deterministic IDs (`YYYY-MM-DD`), so saving A's day edit calls `updateHistoricalDay(B.uid, A.date, A.counts)` and overwrites B's counts/aggregates if B has that date; `_DAY` archive logs are similarly deterministic. `editProtocol`/`protocolToDelete` can likewise act on B's IDs (`cig` etc.).
- **Preconditions:** a modal/target state is set for user A when auth transitions (e.g., A opens History edit in tab 1, signs out in tab 2, B signs in on the shared browser; or direct sign-in replacement / token revocation). `useRegistry` hook state itself does reset correctly (`useRegistry.test.jsx` L419-437 only covers the hook).
- **Reproduction (browser, 2 tabs, same profile):** Tab 1 sign in as A, open History -> Edit on a day/log (leave dialog open). Tab 2 sign out, then sign in as B. Tab 1 now shows B's dashboard plus A's EditOverlay prefilled with A's counts. Click Save: writes A's counts to B's `days/{A.date}` (or `logs/{A.id}`). No App-level test currently catches this.
- **Expected vs observed:** Expected all account-scoped UI state (modals, edit targets, delete targets, undo) to reset on uid change, or the authenticated subtree to remount. Observed: only settings/undo reset; A's dialog content reappears for B.
- **User impact:** Private historical counts/snapshot names leak to the next account on the same browser; saving can overwrite B's historical day/log counts and lifetime aggregates.
- **Proposed fix:** In the `[user?.uid]` effect reset every modal/target state (`setEditTarget(null)`, `setEditProtocol(null)`, `setIsAddOpen(false)`, `setIsManualEntryOpen(false)`, `setShowEndDayConfirm(false)`, `setProtocolToDelete(null)`, `setHistoryUpdate(null)`, close history update); optionally key the authenticated subtree by `user.uid` (`<Fragment key={user.uid}>`) and capture `uid` in `editTarget`. Add App-level tests for sign-out/sign-in with each modal open.
- **Regression test:** render `AppContent`/`App` with mocked auth+services: set `editTarget` for A, flip user to B, assert no EditOverlay and no write; assert Save never uses stale target.

### QA-03 — Half-cent ties misround at realistic prices/counts (relative epsilon does not scale)

- **Severity:** P3 (1-cent discrepancy; both clients/functions share the flaw; no data loss).
- **Classification:** confirmed defect (A13). **Confidence:** high (1.25M-vector probe).
- **Platforms:** Web, Android/KMP, Functions (same algorithm, parity preserved but wrong vs stated half-away-from-zero policy).
- **Base locations:** `webApp/src/utils/smokingCalculator.js` L16-29 (`roundMoney`, `+1e-12`), L745-754 (`formatCurrency`); `functions/financial.js` L24-36; `shared/src/commonMain/kotlin/com/tabakpp/app/domain/SmokingCalculator.kt` L990-1017.
- **Root cause:** `roundMoney` shifts the decimal string by 2 and adds a fixed `1e-12`, then rounds half-up. For products whose IEEE-754 double lands just below a decimal half-cent, the absolute error in shifted space grows with magnitude (ulp of e.g. 14871.5 is ~1.8e-12 > 1e-12), so the tie rounds down. Both JS and Kotlin (and functions) use the identical fixed epsilon.
- **Reproduction (`/tmp/qa-probe/rounding.test.mjs`, `round-min.test.mjs`):**
  - `npx vitest run --config /tmp/qa-probe/vitest.config.mjs rounding round-min`
  - 1,255,000 vectors (price EUR 0.001..5.000 x counts 0..250, exact decimal half-away-from-zero reference): **7,895 mismatches**; 2-decimal prices: 0 mismatches; 3-decimal/PACK-derived prices fail.
  - Examples: `roundMoney(4.249 * 35)` -> `148.71` (expected `148.72`); `roundMoney(4.975 * 33)` -> `164.17` (expected `164.18`); `roundMoney(1.005 * 131)` -> `131.65` (expected `131.66`); `roundMoney(0.563 * 245)` -> `137.93` (expected `137.94`). Minimum failing count in range: 33 (`4.975 * 33`).
  - JS vs Kotlin transliteration: 4,915 vectors, 0 divergence (both share the flaw). `formatCurrency` uses the same helper and matches.
- **Expected vs observed:** Existing tests/comment promise "breaks exact half-cent ties upward ... including IEEE-754 computed half-cents". Observed: ties at common 3-decimal unit prices (shown in `smokingCalculator.test.js` L84-88, L1027-1042) at realistic counts round down.
- **User impact:** `wasted`/`saved`/`baselineSaved` can be a cent low on such a day; lifetime aggregates and CSV exports inherit it. Both clients agree, so cross-platform consistency does not surface it.
- **Proposed fix:** decide the policy and implement it exactly: (a) exact decimal arithmetic for money (scaled integers/BigInt at the domain boundary, or decimal strings) or (b) scale the epsilon with magnitude (`~8 * Number.EPSILON * shifted`) — note (b) can flip values genuinely below a tie. Prefer (a) for `saved/wasted/baselineSaved`; mirror in Kotlin and Functions and add shared vectors.
- **Regression tests:** exact-decimal property test with 3-decimal and PACK-derived prices x counts 1..300 (assert `4.249*35`, `4.975*33`, `1.005*131`, `0.125*3`); keep existing small vectors; add same vectors to `shared-tests/domain-fixtures.json` and Kotlin tests.

### QA-04 — Web JSON export omits `profile.timeZone`; Android export includes it (parity/completeness)

- **Severity:** P3. **Classification:** confirmed defect (A26 export completeness/parity). **Confidence:** high (code + probe).
- **Platforms:** Web (missing) vs Android (present).
- **Base locations:** `webApp/src/utils/ExportBuilder.js` L135-160 (whitelisted `profile` mapping; no `timeZone`); `shared/src/commonMain/kotlin/com/tabakpp/app/data/Models.kt` L156 (`UserProfile.timeZone`); `shared/src/commonMain/kotlin/com/tabakpp/app/domain/ExportModels.kt` L54-56 (`profile: UserProfile?`); `shared/src/commonMain/kotlin/com/tabakpp/app/domain/ExportBuilder.kt` L59-65 (`encodeDefaults = true`, `explicitNulls = false` serializes `timeZone` when non-null).
- **Root cause:** Web hand-maps profile fields and was not updated when `timeZone` was added to `UserProfile`/export; Android serializes the whole model.
- **Reproduction (scratch `/tmp/qa-probe/export.test.mjs`):** `buildJson({profile:{...,timeZone:'Europe/Berlin'}})` -> profile keys are `name,deleting,smokingMigrationLeaseId,smokingMigrationLeaseUntil,unitPrice,unitsPerPack,pouchPrice,estimatedYield,dayStartHour,accent,widgetSize,purchaseType,activeCounts,lifetimeAggregates,smokingUnitsMigrated,avatar,schemaVersion,migratingLegacyCounts,migratingLegacyDate,migratingLegacyId,migratingLegacyVersion,migratingLegacyUnitPrice,createdAt,updatedAt`; `timeZone` absent. Android emits `"timeZone":"Europe/Berlin"` when set.
- **Expected vs observed:** "CompleteExportSnapshot"/"mirrors Android ExportBuilder.kt exactly" should include every stored profile setting; observed web drops the field that determines the authoritative tracking day under OPTION_B.
- **User impact:** Web export is incomplete for OPTION_B accounts and differs from Android's export of the same account; a portability consumer cannot reconstruct the stored zone. (Export is a copy, not restore, so impact is low.)
- **Proposed fix:** add `timeZone: snapshot.profile.timeZone ?? null` (or conditional inclusion matching Android) and add a cross-platform profile-key parity fixture/test shared by JS and Kotlin export suites.
- **Related observation (same area):** web emits explicit `null` for migration/internal fields while Android omits nulls (`explicitNulls=false`); no cross-platform JSON key-set test exists. Decide/spec and pin in fixtures.

### QA-O1 (open question, not counted as confirmed) — CSV neutralizer misses leading Unicode whitespace/BOM; sanitizers differ on BOM

- `ExportBuilder.js` L352-430 + Kotlin `ExportBuilder.kt` L283-312 neutralize only ASCII `= + - @ \t \r \n space "`. Probe `export.test.mjs` found cells `"\u00a0=1+1"` and `"\ufeff=1+1"` pass through unneutralized when present in stored names (all ASCII vectors neutralized).
- Reachability: both web and Android `trim()` strip NBSP (verified Kotlin JVM `Char.isWhitespace = Character.isWhitespace || isSpaceChar` from stdlib 2.5.0 bytecode), but Android `.trim()` does **not** strip BOM (`Character.isSpaceChar('\ufeff')=false`), web JS `.trim()` does. So a BOM-prefixed name can be stored from Android; rules only bound name length (legacy/direct clients can store anything).
- Spreadsheet exploitability of a non-ASCII prefix before `=` is **unverified**; do not count as confirmed vulnerability. Harden `neutralizeFormula` (e.g., prefix any cell whose first non-whitespace/format char is a formula lead) and add Unicode/BOM vectors to both export tests.

---

## (b) Test-gap list (with proposed tests; mapped to A01–A32)

**Do the emulator/browser suites truly enforce the high-risk invariants?**

| Invariant | Verdict | What is actually pinned / what slips through |
|---|---|---|
| Cross-account denial | Partial | Rules tests cover profile, days, meta, dailyFinancials, receipts, one day delete, OPTION_B logs/ledger, unauthenticated boundary; **configs + LEGACY logs cross-user are not explicitly tested** (TG-3), and most `assertFails` do not assert `permission-denied`. |
| Deletion wipe, every subcollection | Yes (except Android live wipe) | Static rules-vs-client guards on both clients; emulator seeds 6 subcollections + profile and asserts `{deleting:true}` + zero leftovers; interruption/retry/stale-token fence tested. Android live wipe is only statically guarded (TG-4). |
| Idempotency | Yes for OPTION_B; mostly for LEGACY | OPTION_B: same operationId replay, conflicting payload rejection, close-once, restore/delete, migration resume, concurrent same-id (functions + emulator). LEGACY: closeDay/reconcile/restoreLog idempotent; **LEGACY tap retried after lost response not modelled** (TG-15). |
| Concurrent increment / correction | Yes for increment; partial for correction | 2/10/25 concurrent increments, rapid-concurrent ABORTED regression, closed-target claim once, counter-write serialization (instrumentation `testB*`, `testC*`, `testD*`). **No concurrent historical-edit vs closeDay/late-write test**; client overlay race is L-01 (lead). |
| Day rollover / DST | Partial | Rollover tests (explicit prior date, stale-day reconcile, tracking-date units, 2 DST zones) are good; but the base suite only tests spring-forward local clock and 1 explicit IANA zone, and **no committed client-vs-server DST parity or profile-TZ-vs-device-TZ test** (QA-01, TG-7). QA scratch probe: 6,480 vectors, 0 mismatches. |
| Rounding parity | Parity policy only; magnitude not enforced | Shared fixtures pin `formatCurrency` small ties; JS/Kotlin vectors match. **No test at realistic 3-decimal/PACK prices and larger counts**, where exact half-cent ties fail (QA-03, TG-7). |
| Old-client compatibility | Yes for base rules; re-verify after `rev` | Rules regressions pin legacy profile/day/log/ledger shapes and OPTION_B fail-closed. After remediation adds `rev`, verify old clients (no `rev`) still validate on create/update/late-write and do not wipe `rev` (add to `test:rules` + `runTransaction` tests). |
| Service worker stale cache / version mismatch | Yes | `test-pwa.mjs` runs real A/B production builds in Chromium: A serves B HTML online before update, old precache entry removed, no build-identity reload loop, offline shell for 4 routes, reserved-path exclusions, cross-origin SW bypass. Only local browser-path env is missing (TG-11). |

Highest priority first.

1. **No App-level test at all** (`webApp/src/App.test.jsx` absent; base `App.jsx` ~700 lines). This lets QA-02 and the lead's L-02 bootstrap-migration bug ship. Add `App.test.jsx` (mock `firebase/auth`, `RegistryService`, lazy screens, `useAuth`): account A→null→B reset of every modal/target; bootstrap calls `migrateLegacyActiveCounts` only for non-tombstoned profiles; `today`/settings hydration; build-id reload; endDay confirm flow. (A03, A19, A04, A17)
2. **`useRegistry.test.jsx` mocks `RegistryService` and drives snapshots by hand.** Base H-01 scenarios (L473-570) only exercise ordered/isolated snapshots and base endDay tests (L212-235) use immediately-resolving mocks; that is why L-01 and L-03 shipped. Add the four L-01 concurrent/coalesced scenarios (two opposite-direction writes; coalesced double-tap; retarget/dead-op), endDay waits for in-flight `adjustCounter` (including `undoIncrement`), and a test that a tap during day rollover never attaches to the new day. (A08, A10, A19)
3. **Rules cross-account matrix incomplete.** `firestore.rules.test.js` (base) has mallory/cross-user tests only for profile (L50-58), days (L399-406), meta (L707-713), dailyFinancials (L765-771), receipts (L945-949), one day delete (L1308-1312), and OPTION_B logs/ledger (L1058-1062). Missing: cross-user read/create/update/delete for `configs`, LEGACY `logs`, `meta` create, `days` create/set/delete in LEGACY, and batch writes; also most `assertFails` don't assert the error code, so a malformed-payload denial can mask an auth gap. Add a table-driven loop over every subcollection x {read, list, create, update, delete, batch} asserting `permission-denied`. (A01, A23)
4. **Wipe completeness is well guarded statically (web `registryService.test.js` USER_SUBCOLLECTIONS; Android `AccountWipeCoverageTest`) and emulator-tested (base `registryService.emulator.test.js` L962-999), but Android has no live-emulator wipe test** (instrumentation test N only checks locked-account routing to the trusted function). Add an Android instrumented wipe test that seeds every subcollection, runs `deleteAllUserData` as owner, and asserts `{deleting:true}` + no leftovers; also assert a second wipe and a stale-token write are denied. (A02)
5. **Manual-entry/backfill service negatives.** Pure `isBackfillDateAllowed` is well tested (`smokingCalculator.test.js` L124-144; contract fixtures), but `registryService.test.js` (L849-930, L1141-1190) never asserts `FUTURE_DATE` from `createManualEntry`, nor `trackingDay=null` behaviour, nor non-numeric coercion. My scratch probe (`/tmp/qa-probe/registry-edge.test.mjs`) showed `validateCounts` accepts `null`->0, `true`->1, `false`->0, `[2]`->2, `''`/`' '`->0, `'0x10'`->16, `'1e3'`->1000 (rejects fractional/out-of-range/object). Tighten `validateCounts` to accept only finite numbers or decimal strings (or explicitly document coercion) and add negative tests; add a service-level FUTURE_DATE test. (A23, A10, A27)
6. **`mergeHistoricalEditCounts` edge coverage asymmetric.** Kotlin tests 2 cases (`RegistryMutationsTest.kt` L112-120, L198-207); web only "preserves deleted tracker counts" (`registryService.test.js` L731-745). Scratch probe results (base-identical function): preserve/zero retired tracker, ignore zero for uninvolved new tracker, empty incoming preserves non-live values, and `HISTORICAL_PRICE_UNAVAILABLE` for legacy count without snapshot (`legacyDead` blocks the whole edit, matching the documented fail-closed message). Add matching web tests for zero/uninvolved/empty/legacy-dead and enumerate collisions (retired id == live id, re-created tracker). (A12, A14, A16)
7. **DST/timezone test breadth is narrow and not cross-implementation.** `smokingCalculator.test.js` L226-259 covers 2 zones and manual local dates; my probe compared client `getTrackingDate` vs server `computeTrackingDateForZone` across 19 zones (Lord Howe, Chatham, Santiago, Kiritimati, Pago Pago, Kathmandu, St Johns, etc.) at DST windows and dayStartHours {0,1,2,5,6,7,23}: **6,480 vectors, 0 mismatches**, and server plausibility bound rejected **0** valid client claims. Commit this as a shared fixture/property test and add the QA-01 travel case (device TZ != profile TZ) to `closeDayRouting.test.js` + `functions` tests. Also expand base `getTrackingDate` tests to fall-back (repeated hour) explicitly; base only exercises spring-forward. (A10, A11)
8. **Overlay parity: Android missing concurrent opposite-direction/coalesced snapshot tests.** Base `RegistryViewModelTest.kt` scenarioC/D (L759-830) use ordered snapshots; `increment_stampsStoredProfileTimeZoneInTrustedPayload` (L314-328) checks timeZone but not `date` vs `currentTrackingDate` under a fixed clock where Berlin and UTC differ. Add L-01-equivalent ViewModel tests with `rev` + a fixed clock/timezone where UTC and Berlin dates differ. (A08, A11, A20)
9. **Functions emulator integration is wall-clock dependent.** `functions/emulator.integration.mjs` L70-73 computes `TODAY` once from `new Date()` at UTC dayStart 6; a run crossing 06:00 UTC (or a different runner TZ) can fail/act on the next day; it also never exercises stored-profile-TZ travel. Inject a fixed clock or compute date per call from the same server rule, and add a stored-timeZone scenario. (A11, flakiness)
10. **Coverage is non-gating.** `npm run coverage` passes with `All files: 72.73% stmts / 66.24% branch / 69% funcs / 75.7% lines`; `vitest.config.js` has no `coverage.thresholds`, and the run includes `webApp/scripts`/vite config while excluding emulator/rules/PWA/a11y/instrumentation. `SettingsScreen.jsx` 9.39%, `AuthScreen.jsx` 36.25%, `security.js` 28.97%, `useKeyboardInset.js` 5%. Set per-path thresholds or at least `coverage.thresholds` for `src/services|hooks|utils` and explicitly `coverage.include`. (A24, general)
11. **PWA/version mismatch coverage is strong, but the runner needs a browser env on this host.** `test-pwa.mjs` executable() (L56-66) checks env, Windows Playwright layouts and `/usr/bin/{google-chrome,chromium,chromium-browser}`; this host has none (Playwright Chromium only at `~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`), unlike `check-a11y-axe.mjs` which searches `~/.cache/ms-playwright`. Set `PUPPETEER_EXECUTABLE_PATH` for local sign-off; consider adding the Linux cache lookup to `test-pwa.mjs` for parity. Scenarios themselves cover A/B deploy, old-precache removal, no reload loop, offline shell, reserved paths, cross-origin SW bypass. (A17)
12. **Accessibility test surface is partial.** `check-a11y-axe.mjs` L109-114 scans only 3 views + auth (demo build) across 4 viewports; modals (`EditOverlay`, `ProtocolFormOverlay`, `ManualEntryOverlay`, `ConfirmModal`), error banners, undo toast, and live-data states are not axe-scanned; `useDialogA11y.test.js` has 3 tests, Compose has `LogItemA11yTest` etc. Add axe passes for each open modal and a keyboard focus-trap/Escape test for EditOverlay + ManualEntryOverlay. (A25)
13. **CI helper tests:** `validate-lockfile.py` has no self-test (CI runs it at `.github/workflows/ci.yml` L220); `test-release-safety.py` covers `check-release-ci.py` and `resolve-release-tag.py`; `test-gradle-retry.py` is a custom harness (no `def test_`) that does assert. Add tamper cases for `validate-lockfile.py`. (A24)
14. **Empty vs missing day semantics are well covered** (base `registryService.test.js` L264-280, emulator L303-315, L1098-1116; my probe confirmed missing/empty explicit -> `NOTHING_TO_ARCHIVE`, `allowEmpty` closes and folds target allowance, second close idempotent, `updateHistoricalDay` missing -> `DAY_NOT_FOUND`). Remaining gap: no client-level test that `NOTHING_TO_ARCHIVE` is mapped to the intended user copy (A15/A28).
15. **OPTION_B idempotency/receipts concurrency are strong** (emulator `dailyLedger.emulator.test.js` L135-230, `registryService.emulator.test.js` L1018-1041, functions emulator integration); LEGACY has no equivalent "request committed but response lost, then retried" test — document as accepted limitation or add an operation-id dedupe test if desired. (A07)

### A01–A32 dispositions (QA scope)

| ID | Disposition | Evidence / note |
|---|---|---|
| A01 | No auth bypass confirmed; test gap TG-3 | `isOwner` catch-all + targeted tests; cross-user matrix incomplete |
| A02 | No new defect; Android live-wipe gap TG-4 | static guards both clients, emulator wipe+fence+retry tests |
| A03 | **QA-02 confirmed defect** | App-level modal state not reset on uid change; hook reset tested only |
| A04 | No new defect in QA scope | migration idempotency tests; L-02 lead finding |
| A05 | Out of QA scope (other agent) | `validate-lockfile.py` untested (TG-13) |
| A06 | No new defect beyond QA-03 | emulator/unit delta math, idempotency, drift diagnostics tested |
| A07 | Accepted limitation / gap TG-15 | OPTION_B receipts idempotent; LEGACY taps rely on transaction + overlay |
| A08 | No defect beyond L-01 (lead) | concurrency emulator/instrumentation; overlay race L-01 |
| A09 | Accepted limitation | offline taps blocked (`requireOnline`); `offlineBehavior.emulator.test.js` covers pending writes |
| A10 | QA-01 travel case; rollover tests good | `resolveTrackingDateForMutation` tests; DST parity probe 6,480/0 |
| A11 | **QA-01 confirmed defect**; client/server DST parity verified | 19 zones DST probe; `profile.timeZone` vs device split on web |
| A12 | No defect | `requireHistoricalPrices` fail-closed tested; probe confirms legacy no-snapshot edit blocked |
| A13 | **QA-03 confirmed defect** | 7,895/1,255,000 tie mismatches; shared across JS/Kotlin/Functions |
| A14 | No defect; edge test gap TG-6 | merge probe matches documented semantics |
| A15 | No defect; UI-copy gap TG-14 | empty/missing day + idempotent close verified |
| A16 | No new defect at base | rules legacy-shape regressions; verify new `rev` compatibility in final tree |
| A17 | No defect; runner env gap TG-11 | PWA A/B deploy, old precache removal, offline shell, no reload loop |
| A18 | Improvement opportunity | no quota-exhaustion simulation; listener-error/retry tests exist (`useRegistry.test.jsx`) |
| A19 | **QA-02 confirmed**; L-01 lead | subscription cleanup tested; App modal lifecycle untested |
| A20 | No defect in QA scope | 78 `RegistryViewModelTest` tests; L-01 parity gap TG-8 |
| A21 | Accepted limitation | no durable offline queue; process-death reconstruct tested |
| A22 | No defect | live caps + cursor pagination tests (1200 logs/400 days) |
| A23 | Improvement opportunity: `validateCounts` coercion | probe: null/bool/array/hex accepted; rules validation strong |
| A24 | Improvement opportunity | no coverage thresholds; `validate-lockfile.py` untested; browsers env |
| A25 | Improvement opportunity TG-12 | axe partial (no modals); dialog a11y tests exist |
| A26 | **QA-04 confirmed**; QA-O1 hardening | profile.timeZone omitted on web; CSV ASCII vectors solid |
| A27 | No defect in QA scope | insights/streak/estimate tests; future-date streak guard tested |
| A28 | No defect; copy gap TG-14 | error mapping tested incl. `HISTORICAL_PRICE_UNAVAILABLE` |
| A29 | Accepted architecture | no App Check tests expected (policy) |
| A30 | Out of QA scope | no currency tests beyond EUR formatting |
| A31 | Out of QA scope | CI compile tasks cover iOS targets; Gradle baseline lead |
| A32 | No defect in QA scope | iOS compile task in CI; docs not tested |

---

## (c) Independent verification plan for final sign-off

Run on the **final remediation tree** (not `f83c11a`), in this order, recording exit codes and test totals.
Criteria are pass/fail; compare counts against `01_BASELINE.md` and note the tree includes L-01/L-02/L-03 + QA fixes/tests.
Baseline counts (01_BASELINE): web 650 unit / 83 contract / 205 rules; functions 76; Gradle shared 234, compose 87, androidApp 2, lint 8 warnings; instrumentation 32 tests per CI comment.

**Web (unit/lint/build/audit)** — `cd webApp`:
- `npm run lint` — PASS: exit 0, 0 errors/0 warnings.
- `npm run test:run` — PASS: exit 0, 0 failed/skipped; expect >= 650 tests (666 observed mid-audit, growing with new regressions). FAIL on any skipped test unless explicitly listed.
- `npm run test:contract` — PASS: exit 0, 0 failed (>= 83 fixtures); new QA-03/QA-04/QA-01 fixtures must be present.
- `npm run coverage` — PASS: exit 0, 0 failed; record `All files` stmts/branches (baseline 72.73 / 66.24). Sign-off requires no reduction and thresholds added if adopted.
- `npm run audit:prod` — PASS: exit 0; at most the known 1 moderate (`protobufjs`); no high/critical.
- `npm run build` — PASS: exit 0; service worker precache generated; no chunk > limits; build-id present.
- `PUPPETEER_EXECUTABLE_PATH=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome npm run test:pwa` — PASS: exit 0, "PWA regression passed", zero worker/console errors, old precache entry absent, offline routes served. (If on a host with `/usr/bin/google-chrome`, env may be omitted.)
- `CHROME_PATH=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome npm run test:a11y` — PASS: exit 0, "0 violations"; expect modal cases added by remediation.
- **Rules + emulator (lead runs):** `npm run test:rules` — PASS: exit 0, 0 failed/skipped; must include new tests for: L-01 rev monotonicity/coalescing, L-02 tombstone bootstrap no-denied-write, L-03 endDay wait, QA-02-style no stale write (if emulator-testable), cross-account matrix (TG-3), wipe retry. Capture `test-results/results.xml`.
- **Functions (lead runs):** `cd functions && npm test` — PASS: 0 failed (>= 76). Then from `webApp`: `npx firebase emulators:exec --config ../firebase.functions.json --project demo-takabpp-test --only functions,firestore,auth "node ../functions/emulator.integration.mjs"` — PASS: exit 0, all assertions, including a new stored-profile-TZ/travel case and fixed-clock safety.
- **Python helpers:** `python3 .github/scripts/test-android-test-results-gate.py`, `test-release-safety.py`, `test-gradle-transient-failure.py`, `test-gradle-retry.py`, `test-validate-action-pins.py` — PASS: all exit 0; `validate-lockfile.py` tamper test if added.

**Android/KMP (lead runs centrally; do not run concurrently with other Gradle jobs):**
- `bash .github/scripts/gradle-retry.sh verify :shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest :androidApp:lintDebug --rerun-tasks --no-daemon` — PASS: exit 0; no failures/errors/skipped in JUnit XML; lint 0 errors (warnings <= baseline 8).
- `bash .github/scripts/gradle-retry.sh release :androidApp:assembleDebug :androidApp:assembleRelease --no-daemon` — PASS: exit 0, expected APKs.
- `bash .github/scripts/gradle-retry.sh ios :shared:compileKotlinIosSimulatorArm64 :composeApp:compileKotlinIosSimulatorArm64 --no-daemon` — PASS: exit 0.
- **Instrumentation** (AVD `aus_qa_api37`, `/dev/kvm`): clear `androidApp/build/outputs/androidTest-results`, touch marker, run
  `timeout -k 30s 40m ./gradlew :androidApp:connectedDebugAndroidTest --no-daemon --max-workers=2 -Pandroid.injected.adb.options.timeOutInMs=600000 -Pandroid.testInstrumentationRunnerArguments.debug=false -Pandroid.testInstrumentationRunnerArguments.timeout_msec=420000`,
  then `python3 .github/scripts/android-test-results-gate.py --results-dir androidApp/build/outputs/androidTest-results/connected --marker <marker> --gradle-exit <exit>` — PASS: exit 0, gate PASS, 0 failures/errors/skipped, totals match XML; expect >= 32 tests (base ran 24 in `FirebaseRegistryRepositoryTest` + 9 `RegistryErrorStructuredCodeTest` per CI note).

**Sign-off exit criteria:** all of the above pass; each QA-01…QA-04 has either a merged fix with a regression test that fails on `f83c11a` and passes on the final tree, or an explicit written deferral from the lead; no new P0/P1; `git status` clean after commit; report evidence attached under `docs/audit-2026-12-17/evidence/`.

**Commands run by QA (evidence):**
- `npx vitest run --config /tmp/qa-probe/vitest.config.mjs tracking-date` -> 5/5 pass; parity 6,480 vectors / 0 mismatches; plausibility 6,480 / 0 rejects; travel `requireCounterDate -> COUNTER_MUST_TARGET_CURRENT_DATE`.
- `npx vitest run --config /tmp/qa-probe/vitest.config.mjs rounding round-min` -> 1,255,000 fuzz vectors, 7,895 mismatches (examples above); JS/Kotlin parity 4,915/0; `formatCurrency(-0.004) = "-0,00 €"` (sub-cent negative edge; not reachable via rounded stored values; `SettingsScreen` clamps non-negative — hardening note only).
- `npx vitest run --config /tmp/qa-probe/vitest.config.mjs export` -> CSV ASCII vectors neutralized (19 cells); offenders only `\u00a0=1+1`, `\ufeff=1+1`; JSON profile lacks `timeZone`.
- `npx vitest run --config /tmp/qa-probe/vitest.config.mjs registry-edge` -> entry-type coercion table; merge edge matrix; day edges (`missing/empty -> NOTHING_TO_ARCHIVE`, `allowEmpty -> ok`, idempotent second close, `DAY_NOT_FOUND`).
- `npx vitest run src/services/closeDayRouting.test.js src/utils/ExportBuilder.test.js src/utils/smokingCalculator.test.js` (base-identical files) -> 3 files, 155/155 pass.
- `npm run coverage` (working tree at 01:26) -> 41 files, 666 passed; 72.73% stmts / 66.24% branch / 69% funcs / 75.7% lines; no thresholds.
- `java /tmp/qa-probe/TrimCheck.java` + `javap` on `kotlin-stdlib-2.5.0` -> JVM/Kotlin NBSP/BOM trim evidence for QA-O1.

**Checked and found NOT to be defects (do not re-report):** client/server tracking-date parity across 6,480 DST/exotic-zone vectors; server plausibility bound accepting all valid client dates; `HISTORICAL_PRICE_UNAVAILABLE` fail-closed on snapshot-less historical edits (documented user copy); empty/zero-day `NOTHING_TO_ARCHIVE` + `allowEmpty` closing/idempotency; wipe completeness static guards + emulator wipe/fence/retry; OPTION_B receipt idempotency, concurrent same-id calls, migration delta replacement; PWA A/B deploy freshness and offline cache rules; strict counter bounds in rules/service; tracker limit 8 + rules snapshot cap 8; pagination tie-break/export completeness for days/logs; current CSV ASCII formula neutralization.
