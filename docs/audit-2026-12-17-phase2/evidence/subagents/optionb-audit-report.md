# Phase 2 adversarial audit — DORMANT Option B / trusted Cloud Functions boundary

Auditor: `optionb-audit` (read-only; no repo edits, no emulators run, no production access).
Audited state: branch `audit/2026-12-17`, HEAD `3126a49`, plus the **uncommitted working-tree changes present during the audit** (a concurrent agent added L-01 `rev` grace/reset hardening in `useRegistry.js` / `RegistryViewModel.kt` / `firestore.rules` and `subscribeToDay` metadata in `registryService.js`; `functions/` was untouched). Line numbers below are from that working-tree snapshot; where HEAD differs only for the dirty files noted.
Probes: pure Node against `functions/financial.js` (no emulator). Repo unmodified.

---

## Answers to the six questions (short form)

### 1. Does the trusted callable add/bump/return `rev`? What happens to rev-aware clients in OPTION_B? Mixed states?
- **No.** `executeFinancialOperation` writes `days/{date}` in `COUNTER_*` (`functions/index.js:238-258`), `HISTORICAL_DAY_UPDATE` (`:422`), `TRACKER_DELETE` (`:435`), `DAY_CLOSE` (`:480-500`) **without `rev`**, and returns `{ canonicalCredit, counts }` only (`:558`, `:565`). Ledgers have no rev field at all (`functions/index.js:67-82`; `firestore.rules:690-696`). Migration never touches day/rev (`:702-737`).
- A new client on an OPTION_B account **does** take the unversioned target-count heuristic: web `settleCounterOp` reads `result?.rev` from the callable envelope (`useRegistry.js:558-569`), which is `undefined` because the actual result is nested under `.result` (`functions/index.js:565`, `trustedFinancial.js:68-72`); Android hard-codes `null` for the Option B branch (`RegistryViewModel.kt:894-900`, `:988-994`). Both then fall into the legacy heuristic (`useRegistry.js:489-533`, `:623-641`; `RegistryViewModel.kt:590-610`). So **no dead op today**, but L-01's dead-op/phantom-overlay class is **not fixed for OPTION_B** (only for LEGACY).
- Mutation paths lacking rev in OPTION_B: every callable day write above, plus the callable response, plus all ledgers; `migrateAccount` too. Client-side day writes (`adjustCounter`/`updateProtocol`/`updateHistoricalDay`/`deleteProtocol`/`closeDay`/migrations) carry `rev` only on the LEGACY route.
- **Mixed state yes:** every day migrated from LEGACY keeps its pre-cutover `rev`; callable updates later change counts without bumping it, so rev is frozen and no longer a true write version. New Option B days have no rev. No automatic fallback to LEGACY exists (one-way mode + rules lock; web flag-off fails closed). The documented operator rollback (`docs/migration-and-recovery.md:139-160`) can set `financialMode=LEGACY` while Option B-shaped docs remain; rev compatibility itself survives (absent rev = 0; new clients write 1), but see D9 for log-shape breakage.
- At HEAD, a legacy full-replace that removes/resets `rev` after a committed counter op leaves that op's `committedRev` unacknowledged forever (dead op); the uncommitted working-tree grace/reset changes address this. Not counted as an Option B defect.

### 2. Acknowledgement consistency across paths
- Only counter increment/decrement use `committedRev` (`useRegistry.js:805-849`, `:905-935`; `RegistryViewModel.kt:849-1010`). LEGACY counter transactions return rev (`registryService.js:966`, `:373`; `FirebaseRegistryRepository.kt:385-481`); Option B callable returns none (Q1). No current path sets `committedRev` from a missing rev, so no dead op. If `rev` is later added, note the envelope: clients read top-level `result.rev`, while the callable result is stored under `.result`; adding it only to the receipt result would still be ignored. Also returning the *unchanged* day rev top-level would immediately acknowledge before the write is visible.
- `closeDay`, `updateHistoricalDay`, `deleteProtocol`, `createManualEntry`, `updateHistoricalLog`, `deleteLog`, `restoreLog` do not use rev/committedRev at all; Option B routing for all of them is present (web `registryService.js:587-605, 913-975, 982-1035, 1104-1157, 1244-1368, 1392-1421`; Android VM `:1037, 1072, 1097, 1119, 1205, 1258, 1290`). The one exception is tracker edit — see **D4** (not routed; fails under lock).
- `endDay` waits for in-flight counter ops on web (`inFlightCounterOpsRef`, `useRegistry.js:945-...`) and serialises on Android (`counterWriteMutex`), so close does not race counter ack in either route.

### 3. Idempotency / conflict handling
- Receipts live only in `trustedOperations` (server-only rules `firestore.rules:886-888`), mode guard runs before receipt (`functions/index.js:136-149`), legacy `financialOperations` receipts cannot satisfy or forge a trusted response (emulator 6b/6c). Replay returns stored result without rate-limit charge; conflicting payload → `OPERATION_CONFLICT`; concurrent same opId applies once (emulator 6d).
- Fingerprint (`financial.js:401-409`; call site `index.js:116-124`) is canonical over sorted keys and includes type/date/trackerId/logId/counts/delta/allowUnresolved; `timeZone`/`currentTrackingDate`/`defaultUnitPrice` are deliberately excluded and don't affect the stored mutation except date validation (which replay intentionally bypasses, emulator 25). Two weaknesses: `sanitizeCounts` coerces with `Number(v)` (`validation.js:74-88`), so `{"cig":"2"}` and `{"cig":2}` are the same mutation with different fingerprints (spurious `OPERATION_CONFLICT` on an odd retry); zero-valued count keys survive fingerprinting though dropped from storage. Also `allowUnresolved` is in the fingerprint but never read by the callable (`index.js:123`; only usage).
- Transaction retries re-run callback; `now`, `fp`, `receiptRef` computed outside are benign; all state reads are inside the transaction (including configs query and profile). Limiter write is inside the transaction; failed ops write nothing (tested).
- Deterministic IDs: `close_<date>`, `del_<tracker>_<date>` are retry-safe; collisions require state reversal/rollback (D9). Counter/manual clients generate a fresh opId per click, so a user retry after a lost response is a **new** logical operation even in OPTION_B (receipts don't dedupe across user retries); legacy DOM-09 remains a client limitation.
- Date/grace: receipt replay before date validation is correct and tested; counter only current or 5-min grace date; `DAY_CLOSE` rejects future; `TRACKER_DELETE` forced to current; `MANUAL_CREATE` uses user tracking date (DOM-06 fixed); `HISTORICAL_DAY_UPDATE` closed-only; legacy future-dated logs can still be updated/deleted/restored (only UTC+14 bound) — low.
- Auth/tombstone: uid only from auth; `migrateAccount` admin claim; `deleteAccountData` recent-login; path IDs validated (`validation.js:60-65`). **Gap:** `executeFinancialOperation` never checks `profile.deleting` — see **D7**.

### 4. Date validation and rounding parity
- DOM-06 fix is effective: `MANUAL_CREATE` calls `requireBackfillDate(date, currentTrackingDate)` (`functions/index.js:197-199`, `validation.js:51-54`) using server-resolved tracking date with profile-TZ→request-TZ→claimed→UTC precedence (`validation.js:210-253`), matching web `trustedExecute` (`registryService.js:39-46`) and Android gateway (`RegistryViewModel.kt:723-741`). Counter grace/DST are well covered in `validation.test.js`.
- QA-03: `roundMoney` in `financial.js:24-40` matches web `smokingCalculator.js:27-41` and Kotlin `SmokingCalculator.kt:1013-1033` (same magnitude-scaled epsilon; Kotlin `floor(x+0.5+eps)` is identical for the non-negative shifted value). No divergence found in probes.
- Remaining divergences/fragility: (a) malformed/system-bound counts are coerced, not validated, and string counts concatenate in `applyDelta` — **D13**; (b) current-day calc ignores log stamps and persists `__fromConfig` — **D2**; (c) TRACKER_DELETE drops manual-log economics on current day — **D3**; (d) 8-tracker rules/client cap vs server 25 — **D12**; (e) Option B closed-day tap rejection / open-day edit rejection / undo-grace limit are documented §27 product divergences; (f) client-side Option B dry-run helpers still differ from server (DOM-04, accepted/parked); (g) migration `smokingUnits` floor at 0 is accepted.
- `moneyRounding` fixtures are not consumed by `functions/financial.test.js` (values are hard-coded; only `dayCredit` and `lifetimeSmokingUnits` are read from `shared-tests/domain-fixtures.json` at `financial.test.js:256-270`).

### 5. Can dormant Option B silently break if `VITE_OPTION_B_LEDGER` / `financialMode` is enabled?
**Yes** — several failures are silent/partial, not fail-closed: D4 (tracker edit), D5 (empty open day → money unavailable + unclosable stale day), D6 (manual-only days never folded), D2/D3 (money silently zeroed/unresolved on next-day recompute), D1 (migration permanently under-credits lifetime for open days), D8 (pre-cutover ledger state trusted), D9 (rollback breaks legacy edit/restore). Web additionally fails **all** financial writes if the flag is off while an account is OPTION_B (`registryService.js:58-62`, emulator flag-off test), so the build flag must be deployed before cutover; Android's Koin route is always on (`Koin.kt:43-49`).

### 6. Tests — what exists / what is missing
See matrix at the end.

---

## Confirmed defects

### D1 [P1 — migration] Open/unfolded days are treated as already credited, then permanently dropped from lifetime
**Where:** `functions/financial.js:483-508` (`migrationPlan` legacy sum includes `day.aggregateCredit` unconditionally, ignoring `day.foldedIntoLifetime`), `functions/index.js:702-737` (writes `foldedIntoLifetime: true` for every A/D date and adds only `canonical − legacy` for A), `functions/index.js:501-506` (later `DAY_CLOSE` uses `alreadyFolded = ledger.canonicalCredit`, so it only moves old→new).
**Why it is wrong:** the lifetime invariant is `Σ credit(folded day) + Σ credit(log)` (`SmokingCalculator.expectedLifetimeAggregates`; docs `03_DOMAIN_INVARIANTS.md:76`, `financial.js:483-491` doc). A day doc that is open or `foldedIntoLifetime !== true` is **not** in `lifetimeAggregates`, yet `migrationPlan` treats its `aggregateCredit` as credited and its `delta = canonical − (day.aggregateCredit + Σ logs)`.
**Reproduction (probe):** open day today `{cig:2}` target 10/price 1/baseline 15, `aggregateCredit {saved:8,wasted:2,smokingUnits:2,baselineSaved:13}`, existing folded lifetime `{saved:10,wasted:20,smokingUnits:20,baselineSaved:0}` → plan is category **D**, delta 0; migration writes ledger `foldedIntoLifetime: true` and leaves lifetime 10. Expected 18. A later `DAY_CLOSE` computes `10 − 8 + 8 = 10`; credit never appears. Same shortfall by exactly the day-doc portion for category A and for open days with manual logs.
**Reachability:** the normal case — migrating an account whose current/last day is still open (today's session, or a stale open day the user never reopened to reconcile). Migration dry-run does not flag open days and the CLI prints categories without fold state (`scripts/migrate-staging.mjs:145-178`).
**Tests:** every migration test uses days without `foldedIntoLifetime` or closed+folded fixtures (`financial.test.js:85-118, 389-421`; emulator 1/7/8/9/15/23 all closed days); no open-day migration test. The emulator 23 fixture actually *assumes* lifetime includes a migrated open day (seeds 100 = 50 prior + 50) and never creates that state via migration.
**Fix direction:** include `day.aggregateCredit` in legacy only when `day.foldedIntoLifetime === true` (or explicitly fold open days and add their canonical credit); dry-run should surface unfolded days; add unit+emulator tests.

### D2 [P1 — runtime] Live-config snapshots (`__fromConfig`) are persisted into the ledger; next-day close/edit collapses that tracker's credit to zero/unresolved
**Where:** `functions/financial.js:162-172` (`snapshotFromConfig` adds internal `__fromConfig/__hasTarget/__hasBaseline`), `:272-292` (log-derived stamps deliberately skipped for the current date), `:294-304` (missing snapshot filled from live config), `:308-332` (a snapshot with `__fromConfig` is KNOWN only while `isCurrent`), `:367-374` (`persistedSnapshots` strips `__fromConfig` only when `!isCurrent`); `functions/index.js:70` (`writeLedgerAndLifetime` persists `fin.snapshots`), `:260-294` (`MANUAL_CREATE` current day).
**Mechanism:** for a current-day manual entry on a tracker that has no day-doc/ledger snapshot (the normal case for a manual log on a tracker not tapped that date, and for any manual-only date), the log's proper `trackerSnapshots` is ignored by `calculateDailyFinancials` because `isCurrent`; the snapshot is filled from `snapshotFromConfig(cfg)` and persisted with internal `__` keys. Once the date is no longer `isCurrent`, `stored(id)` is true (the ledger has the snapshot) so the log's real stamp is never used, and the persisted `__fromConfig` snapshot is treated as UNKNOWN; the tracker's credit is zeroed, marked unresolved, and its snapshot is pruned.
**Reproduction (probes):**
- Manual-only day 1 (MANUAL_CREATE `{cig:2}`): ledger snapshots persisted with `__fromConfig:true, __hasTarget:true, __hasBaseline:true`; credit saved 8/wasted 2.
- Day 2 next-day `DAY_CLOSE` (`currentTrackingDate` = next day): credit `{wasted:0,saved:0,smokingUnits:0,baselineSaved:0}`, all unresolved, `snapshots:{}` → lifetime gets nothing.
- Mixed day: A tapped (`a:3`), manual log for B (`b:2`): day-1 credit 7/13; next-day close credit only A (3/7), B unresolved and pruned.
- Same-day close (`isCurrent` true) preserves credit, but any later `HISTORICAL_DAY_UPDATE`/`MANUAL_UPDATE` on that date uses `isCurrent=false` → collapses.
- A manual-only entry created today and edited tomorrow (`MANUAL_UPDATE` with `isCurrent=false`) collapses the date's credit to zero/unresolved.
**Extra:** persisted snapshots contain 9 keys with `__` internals, exceeding `firestore.rules:205-215` `v.size() <= 7` (Admin bypasses rules; would deny a future client ledger write after rollback). It is also data written to Firestore outside the documented schema.
**Tests:** emulator tests exercise same-day close only (all `TODAY` operations happen with `currentTrackingDate = TODAY`); none closes/edits a manual-only tracker on a later day. `financial.test.js` never asserts persisted `snapshots` for current-day config fills.
**Fix direction:** stamp a real snapshot at write time (use the log's `stampFromConfig` or emit a clean `stampFromConfig` snapshot when filling from live config for `isCurrent`), never persist `__`-prefixed fields, and use real persisted stamps for later non-current recomputes; prefer a dated stamp over treating a persisted config fill as unknown. Add next-day tests.

### D3 [P1/P2 — runtime] `TRACKER_DELETE` on an open day drops the credit of remaining manual logs for that tracker (and can reduce lifetime)
**Where:** `functions/index.js:424-459` (deletes config, removes tracker from day doc, removes it from effective ledger snapshots), `functions/index.js:445-447` (`effectiveConfigs` excludes the deleted tracker), `functions/financial.js:272-292` (current-date calc ignores log stamps), `:294-304` (config gone → missingConfig). Probed: same log/date computes resolved credit for a **past** date (`wasted 2/saved 8/units 2`) but `0` + unresolved + `missingConfig:['cig']` for **today**.
**Consequences:** if the open date is today and a manual log for that tracker remains, `fin` marks it unresolved/zero; `writeLedgerAndLifetime` persists it. If the ledger was already folded (e.g., an open day folded by migration, D1), lifetime moves **down** by the removed credit; if folded=false, a same-day `DAY_CLOSE` (End Day) folds the reduced credit, while auto-reconcile after rollover recomputes as a past date and would re-derive it from the log stamp — so **the money depends on when the day is closed**. Legacy `deleteProtocol` leaves log credit untouched (`registryService.js:587-630`), and legacy lifetime already credited manual logs at creation (`:1449-1455`).
**Tests:** emulator 30(a)/(b) deletes a tracker with no manual log; 30(c) deletes the log before the tracker; F-01 pure test case 3 keeps the config present. No test for tracker delete while its manual log remains on an open day.

### D4 [P2 — both clients, regression from DOM-02] Editing a tracker fails under financial lock for stamped open-day trackers; no `TRACKER_UPDATE` callable
**Where:** web `updateProtocol` does not consult `optionBLedgerActive`/`financialWritesLocked` (`webApp/src/services/registryService.js:539-579`); hook calls it directly (`useRegistry.js:1071-1078`). Android `updateTracker` calls `registryRepository.updateConfig` with no Option B branch (`RegistryViewModel.kt:1167-1190`; `FirebaseRegistryRepository.kt:1449-1485`). DOM-02 added an open-day day-doc write to both (`registryService.js:557-578`; `FirebaseRegistryRepository.kt:1461-1484`).
**Why it fails:** for an OPTION_B (or MIGRATING) account, `configs` update is allowed (`firestore.rules:804-812`) but `days` update is denied by `financialLocked` (`firestore.rules:306-309, 830-834`); the transaction therefore fails permission-denied whenever the tracker is already stamped on today's open day. Editing a not-yet-stamped tracker (or a tracker on a closed/no day) still succeeds, so behavior is inconsistent. `SUPPORTED` has no `TRACKER_UPDATE` (`functions/index.js:35-40`).
**Regression origin:** before DOM-02 (`299499d`, `1347c06`) only the config was written, so tracker edit worked on OPTION_B. Migration+decoder notes list `updateConfig` restamp under "FIXED" without an Option B route/regression test.
**Tests:** DOM-02 tests run in LEGACY only (`registryService.test.js:366-410`; emulator `DOM-02` block `~1237-1275`; instrumentation `testQ`; VM `updateTracker` tests). No OPTION_B tracker-edit test exists (`optionB_routesEveryFinancialMutation` omits `updateTracker`, `RegistryViewModelTest.kt:365-392`; `closeDayRouting.test.js` omits `updateProtocol`).
**Fix direction:** add trusted `TRACKER_UPDATE` (restamp open-day snapshot + recompute ledger/lifetime delta + receipt) or route the config-only+callable-day update; both clients need the branch; add tests.

### D5 [P2 — runtime/read model] Deleting the last tracker leaves an unclosable empty open day; read model reports MISSING ledger indefinitely
**Where:** `functions/index.js:430-458` (open-day cleanup leaves `counts:{}`, `trackerSnapshots:{}`, `status:'open'`), `:533-549` (ineligible date deletes ledger); `:472-474` + emulator 30(b) (`functions/emulator.integration.mjs:1298-1311`) require `DAY_CLOSE` on such a day to throw `NOTHING_TO_ARCHIVE`; client reconcile queries only `days where status == 'open'` and calls `DAY_CLOSE` (`registryService.js:1050-1094`; `RegistryViewModel.kt:608-625`).
**Why it breaks:** the day doc remains, so the read model treats the date as having source activity (`useRegistry.js:680-686`; `RegistryViewModel.kt:708-711`) and `resolveDateFinancial` returns `MISSING_CANONICAL_LEDGER` (`financialReadModel.js:71-75`; `useRegistry.js:722-755`). Result: "money unavailable"/incomplete totals; each startup reconcile retries `DAY_CLOSE` and logs a warning; a re-run of `migrateAccount` cannot heal it (`alreadyMigrated` no-op, `index.js:659-661`).
**Reachability:** normal UI action — tap a tracker, then delete it the same day (or delete all trackers after use) on an OPTION_B account. Empty day in the *pre-cutover* data is handled by migration (it materialises an eligible:false zero ledger), so this is a post-cutover state.
**Tests:** emulator 30(b) asserts the server state (ledger gone, close rejected) but no client read-model test covers an existing empty day doc with no ledger; `useRegistry.test.jsx:940-970` "empty OPTION_B date" has no day doc.

### D6 [P2 — runtime/lifetime] Manual-only days never fold into `lifetimeAggregates` (no day doc → no fold path)
**Where:** `MANUAL_CREATE` creates only a log + ledger (`functions/index.js:260-294`), no day doc; folding happens only in `DAY_CLOSE` for dates with a day doc or an explicit close (`:469-532`); reconcile only selects open `days` docs (`registryService.js:1050-1094`; `RegistryViewModel.kt:608-625`); End Day is gated on `hasOpenSession(activeCounts)` (`MetricBanner.jsx:232`; `MetricBanner.kt:172`), which excludes manual logs (`smokingCalculator.js:455-456, 994`). Only *today's* open ledger credit is layered onto lifetime in the read model (`useRegistry.js:746-748`; `RegistryViewModel.kt:744-752`).
**Consequence:** a day tracked through manual entries with no counter tap (or any past-date backfill without an existing day doc) gets a ledger with `foldedIntoLifetime:false` that is never folded; its credit appears only in canonical totals, disappears from `savedLifetime`/`baselineSavedLifetime` after rollover (todayOpen no longer applies), and is absent from exported `lifetimeAggregates`, whereas LEGACY credits manual logs into lifetime immediately (`registryService.js:1449-1455`). `DAY_CLOSE` does support log-only dates (emulator A15 acceptance note), but no client ever invokes it for them.
**Tests:** none for a log-only date's fold/lifetime; emulator tests never assert lifetime for a past-date `MANUAL_CREATE` (emulator 9 asserts only unresolved).

### D7 [P2 — security/lifecycle] Trusted callable ignores the `deleting` tombstone; can race `deleteAccountData`
**Where:** `executeFinancialOperation` guards only `NO_PROFILE` and `financialMode !== 'OPTION_B'` (`functions/index.js:136-141`); `deleteAccountData` fences with `{deleting:true}` merge (financialMode stays OPTION_B), recursively deletes subcollections, then finally overwrites `{deleting:true}` (`:764-781`).
**Mechanism:** while the wipe is between the fence and the final profile overwrite, `financialMode` is still OPTION_B and no callable check rejects `deleting:true`; a callable transaction can commit `days`/`logs`/`dailyFinancials`/`trustedOperations`/`trustedRateLimits` after `recursiveDelete` has passed those subcollections, leaving orphan data under the tombstoned tree. (Profile writes from the callable are protected by transaction conflict with the final overwrite; subcollection writes are not.) The code comment at `:769-772` only claims the *rules* reject client writes.
**Tests:** emulator 24 (`:1090-1111`) checks sequential post-wipe state with no concurrent callable. `migrateAccount` also lacks a `deleting` guard (lower impact).
**Fix direction:** reject when `profileSnap.get('deleting') === true` (and in migrateAccount); add opaque concurrency test.

### D8 [P2 — migration trust] Pre-cutover client-writable `dailyFinancials` / `migratedFromLegacy` is trusted by migration and read model
**Where:** `firestore.rules:864-869` allow owner create/update/delete of `dailyFinancials` whenever not locked (including `migratedFromLegacy`); `functions/index.js:703-737` skips any existing ledger with `migratedFromLegacy === true` and never removes ledgers for dates outside `plan` (dates derived only from days/logs, `:585-612`); read model includes every ledger date (`financialReadModel.js:45-63`; `useRegistry.js:677-686`).
**Consequence:** a stale or forged legacy ledger can survive cutover and be treated as authoritative canonical money, or a forged `migratedFromLegacy:true` can skip the lifetime delta; `migrateAccount` does no ledger audit/cleanup. Prior audit A15 noted stray ledgers only as a pre-activation reconciliation note; here it is an actual trust gap because the reservation marker is client-writable in LEGACY.
**Tests:** emulator resume test seeds an owner-token ledger with `migratedFromLegacy:true` (privileged Admin path); no test with pre-existing stray/forged ledger or client rules writing a ledger.

### D9 [P2 — rollback/mixed-version] Option B log shapes break the documented rollback to LEGACY
**Where:** callable logs include `createdAt`, `updatedAt`, and (historical) `unresolvedEconomics` (`functions/index.js:276-292`), `updatedAt` on updates (`:315-322`), and `restorationMode` on restore (`:380-396`); rules `validLogEntry` allowlist omits all of these (`firestore.rules:507-525`).
**Consequence:** after the documented rollback (`docs/migration-and-recovery.md:139-160` sets `financialMode=LEGACY`), legacy `updateHistoricalLog`/`restoreLog` on any Option B-created/touched log produces a doc that fails `validLogEntry()` → permission-denied (web `restoreLog` even spreads the loaded doc `{...rest}`; `registryService.js:1346, 1375`). The rollback procedure also leaves non-`migratedFromLegacy` ledgers, `trustedOperations` receipts (deterministic IDs like `close_<date>`, `del_<id>_<date>` can replay stale results if the account is ever re-migrated), `trustedDeletedLogs`, and `trustedRateLimits`.
**Tests:** none. Prior A15 flagged the shape mismatch as a pre-deployment note; rollback was not tested against Option B-written docs.

### D10 [P2 — latent contract] No rev in trusted boundary; OPTION_B keeps the heuristic and freezes rev
Detail in Q1/Q2. Cite `functions/index.js:238-258, 422, 435, 480-500, 558-565`; `useRegistry.js:558-569, 489-533, 623-641`; `RegistryViewModel.kt:894-900, 988-994`; `trustedFinancial.js:68-72`; docs `03_DOMAIN_INVARIANTS.md:128-150` ("Functions: not used; parked"); lead finding `findings/lead.md:44-55` recommended bumping rev in callable.
**Impact while parked:** none on data correctness today (clients use heuristic for OPTION_B); the defect is that (a) L-01's dead-op/phantom overlay risk remains reachable in OPTION_B under coalesced snapshots/concurrent devices, (b) rev on migrated days is stale/meaningless, (c) any future reliance on rev in Option B (e.g., server-side ordering, export, ack) is unsound. If adding rev, bump on every callable day write and return top-level `rev` **and** keep clients reading it (note current envelope nesting).

### D11 [P3 — restore compatibility] `MANUAL_RESTORE` tamper check fails on legacy web logs containing zero-count keys
**Where:** `functions/index.js:366-375` compares `sanitizeCounts(data.counts)` (zero entries dropped, `validation.js:90-96`) against raw `serverEvidence.counts`; web legacy `createManualEntry` stores `validateCounts(counts)` **including zeros** (`registryService.js:1406, 1442`), and `ManualEntryOverlay` initialises every config to 0 (`ManualEntryOverlay.jsx:14-16`); web/Kotlin restores always send `counts` (`registryService.js:1346, 1354`; `RegistryViewModel.kt` restore payload).
**Consequence:** deleting then undoing a pre-migration web-created multi-tracker log with any zero key → `RESTORATION_TAMPERED`, despite identical counts. Emulator tombstones all have zero-free counts.
**Fix:** normalize both sides (`sanitizeCounts(evidenceCounts)`).

### D12 [P3 — bounds parity] Trusted boundary allows 25 trackers/snapshots; rules and clients allow 8
`validation.js:12-14` (`MAX_DAY_TRACKERS = 25`), `functions/index.js:230-231`; `firestore.rules:205-229` (`validSnapshotMap` ≤8), `firestore.rules:238-267` (`validDayCountMap` ≤25); clients `MAX_TRACKERS = 8` (`registryService.js:184`). Configs can be created up to any count via rules (no collection cap), so a modified client can create 9+ configs and drive 9+ trackers through the callable; the resulting day/ledger docs have >8 snapshots and (a) cannot be written/updated by any client under rules, (b) break after rollback, (c) exceed `validSnapshotValue` size only after D2's `__` keys. Align server cap with 8 (or document and enforce both bounds).

### D13 [P3 — malformed stored counts] No validation of existing stored counts; coercion can inflate or silently zero
`validation.js:74-88` accepts `Number(v)` (booleans/arrays/numeric strings/hex strings); `financial.js:412-419` `applyDelta` concatenates numeric strings: probe `applyDelta({cig:'2'},{cig:1}) → {cig:'21'}`; `financial.js:346-364` can produce a **resolved** zero for `'abc'` (NaN swallowed by `roundMoney`, `unresolved` false) or `null` (counts as 0, saved full allowance). Probes:
`{"cig":"abc"} → credit {saved:0,...}, unresolved all false`; `{"cig":true} → 1`; `{"cig":null} → 0`.
Only out-of-band/malformed stored data reaches this (rules enforce numeric counts on client writes), but the trusted Admin path should validate/normalize stored counts before arithmetic.

### D14 [P3 — day-doc consistency] `HISTORICAL_DAY_UPDATE` does not update `days/{date}.aggregateCredit` or `rev`
`functions/index.js:400-423` updates only `counts` and `updatedAt`; legacy `updateHistoricalDay` updates `aggregateCredit` and `rev` (`registryService.js:1151-1152`). The day doc then disagrees with the ledger (e.g., emulator 10: day credit stays `saved:15` while ledger is `saved:8`). Not used by the Option B read model, but it corrupts legacy parity, export/day inspection, and rollback (legacy later uses day.aggregateCredit as old credit). Also contributes to stale rev (D10).

### D15 [P3 — validation/contract] Manual ops accept unknown tracker ids; `allowUnresolved` unused
`functions/index.js:260-294, 295-324` do not require counted tracker ids to exist in configs (legacy web rejects `INVALID_TRACKER`, `registryService.js:1426-1428`); such entries become unresolved/missingConfig rather than a clear error. `allowUnresolved` is only in the fingerprint (`index.js:123`), never read, so it has no effect (and creates conflicts if toggled on a retry).

### D16 [P3 — date bounds] Legacy future-dated logs remain editable/deletable/restorable
`requireTrackingDate` allows up to UTC+14 (`validation.js:36-41`); DOM-06 added a tracking-date check only to `MANUAL_CREATE` (`index.js:197-199`). `MANUAL_UPDATE`, `MANUAL_DELETE`, `MANUAL_RESTORE` and `HISTORICAL_DAY_UPDATE` only require the target to exist; a pre-existing legacy future-dated log/day (within UTC+14) can be restored/edited. Not reachable from current clients creating new entries.

### D17 [P3 — coverage] No emulator test for DOM-06; functions tests don't consume `moneyRounding` fixtures
See test matrix.

---

## Disproven / hypotheses checked and not confirmed

- **"Option B callers currently set `committedRev` from a missing rev"** — disproven: web reads `result?.rev` from the callable envelope (undefined → `null`), Android explicitly returns `null`. No dead op today.
- **"Callable writes violate day/ledger key allowlists"** — day/ledger top-level keys are within rules allowlists; only D2's persisted `__` snapshot fields and the >8 snapshot count (D12) fall outside rules shapes.
- **"A migrated account can silently return to LEGACY and get rev-bearing writes under old code"** — disproven for code paths: mode transitions are one-way (`transitionMode`, `migrateAccount:659-661`; rules block `financialMode` diffs). Only the documented manual rollback can; rev compatibility after rollback is fine, log shapes are not (D9).
- **"Old clients can write an OPTION_B account directly"** — disproven: all financial collections check `!financialLocked`; config/settings/meta writes are intentionally allowed (except config delete → TRACKER_DELETE). Emulator rules tests confirm (only gap: config write + DOM-02 day write, which fails as D4).
- **"Receipts can be forged/confused across namespaces"** — disproven (AUD-016 fixes verified; mode guard before receipt; emulator 6b/6c; receipts immutable; no client read of trusted namespace).
- **"Concurrent migration double-applies deltas"** — disproven by code (`migratedFromLegacy` check + per-date transaction) and emulator test 9; rollback-after-partial is refused (`PARTIAL_MIGRATION_UNRESOLVED`). (Open-day accounting bug D1 is separate.)
- **"DOM-06 still allows future manual create"** — disproven for `MANUAL_CREATE` (server uses user tracking date; unit-tested; emulator lacks a case).
- **"QA-03 rounding still divergent"** — disproven in formula/probes; only test-fixture consumption gap.
- **"Option B routing missing for manual ops/close/historical/delete"** — disproven; only tracker edit (D4) is missing. `updateProtocol` is the only financial-ish mutation not guarded/routed.
- **"Rules allow a locked account to drop financialMode via deletion tombstone"** — disproven: `validDeletionUpdate` preserves mode; client profile delete denied when locked; post-wipe tombstone defaults to LEGACY but `accountWritable` blocks all writes.
- **"Callable returns rate-limit/validation state incorrectly"** — replay before limiter, failed ops write nothing, concurrent same-id applies once (emulator 6d/27). No defect found.
- **"OFFLINE/edge pending ops"** — web `requireOnline` blocks; Android blocks; not Option B-specific.

---

## Accepted residual risks (documented or intentionally accepted; do not treat as blockers unless product changes)

1. Owner self-forgery on Spark (R1) and no App Check (R2) — Option B parked; requires Blaze/product approval.
2. DOM-04 client-side Option B dry-run differs from server derivation (multi-tracker/snapshot logs) — deferred; server remains authoritative. Never use client dry-run for migration decisions.
3. DOM-08/DOM-05 export parity/consistency edges; DOM-09 LEGACY non-idempotent manual/counter retries; R4 locked-account wipe depends on undeployed `deleteAccountData`; R6 Android process death loses in-flight overlay; R7 offline web tracker edit + immediate close.
4. §27 architecture divergences: OPTION_B rejects taps on closed days, open-day history edits, and past-date counter/undo beyond `COUNTER_GRACE_MS` (5 min); LEGACY allows late writes. Consequence is shown to the user; product sign-off required.
5. Migration `smokingUnits` floor at 0 on net-negative correction (`nextLifetimeSmokingUnits`); legitimate per docs `financial.js:42-57`.
6. Per-day vs per-log rounding policy (Option B day-level allowance once) is intentional.
7. Client counter/manual retries after a lost response use a new operationId, so user-driven retry can double-apply even in OPTION_B (receipts only protect same-ID retries; prior DOM-09 class).
8. L-01 old-client full-replace/rev-reset compatibility is being hardened in the working tree (grace timer + `resetObserved` + rules malformed-prior-rev handling); re-verify after merge.
9. Dead client-side legacy writers `dailyLedger.js` (`webApp/src/services/dailyLedger.js`) and Kotlin `*Atomic` repository methods remain but are unreferenced by production flows (verified). They write client `financialOperations` receipts/ledgers; keep them unreferenced (or delete) before Option B activation.

---

## Prioritized pre-activation checklist

**P0 — must fix before any account is migrated (money correctness):**
1. **D1 migration open-day credit:** count only folded day credits in `migrationPlan` legacy (or explicitly fold open days and credit them); surface open/unfolded days in dry-run; add unit + emulator migration tests with open/current and closed-unfolded days; verify invariant `lifetime = Σ folded ledgers + logs`.
2. **D2 `__fromConfig` persistence:** persist clean dated snapshots for current-day manual entries / live-config fills, and never let a persisted config fill become UNKNOWN on later recompute; strip `__` fields; add cross-day tests (manual-only, mixed A-tapped+B-manual, same-day close then next-day history edit, next-day manual update).
3. **D3 TRACKER_DELETE + manual log:** retain log-derived snapshots for remaining manual logs (or reject deletion while logs reference the tracker) and make current-vs-past closing deterministic; test.
4. **D4 tracker edit:** implement `TRACKER_UPDATE` (restamp open day + recompute ledger/lifetime + receipt) or equivalent routing on both clients; test OPTION_B edit, including DOM-02 semantics.
5. **D5 empty open day:** choose and implement one policy (delete day doc on last-tracker delete; or persist an explicit zero/eligible:false ledger; or read-model treat an empty day with no ledger as no activity; or allow Option B close of an ineligible day); align reconcile and both clients; test.
6. **D6 manual-only folding:** define a fold trigger for log-only dates (e.g., rollover reconcile closes log-only ledgers, or rework read-model lifetime to canonical totals); test lifetime across rollover.
7. **D7 tombstone race:** reject `deleting:true` in `executeFinancialOperation` (and `migrateAccount`); test concurrent callable vs wipe.
8. **D8 migration ledger hygiene:** deny client writes to `dailyFinancials` in every mode (no deployed client writes them) or have migration clear/validate all pre-existing ledgers and stop trusting client-writable `migratedFromLegacy`; test stray/forged ledger cases.
9. **D9 rollback runbook:** add Option B log fields to allowed shapes or define a cleanup step; delete non-migrated ledgers/trusted receipts/tombstones/rate limits; test rollback → legacy edit/restore and optional re-migration.
10. **Flag/deploy order:** deploy Functions (region `europe-west1`) + Hosting CSP for cloudfunctions + web built with `VITE_OPTION_B_LEDGER=1` before migrating any account; verify Android Koin route; add a preflight assertion/runbook check.

**P1 — contract/consistency (fix before activation or explicitly accept with doc update):**
11. **D10 rev contract:** decide: bump+return `rev` from callable on every day write (top-level response and bump) and make both clients consume it; update `03_DOMAIN_INVARIANTS` I10, docs §24, tests. If deferred, document Option B heuristic + residual dead-op risk and add concurrency tests for the Option B overlay path.
12. **D12 tracker/snapshot cap:** align callable with rules/clients (8) or revise rules/clients; test 9th tracker via trusted payload.
13. **D13 stored-count validation:** validate/normalize existing day/log counts (reject non-integers/strings), never `Number()`-coerce untrusted payload types; add malformed-data tests.
14. **D14:** update `days/{date}.aggregateCredit` (and rev) on `HISTORICAL_DAY_UPDATE` or document it as non-authoritative and remove legacy dependency.
15. **D11 zero-key restore:** normalize evidence counts in tamper check; test legacy web log with zero keys.

**P2 — cleanup/verification:**
16. **D15/D16:** reject unknown tracker ids on `MANUAL_CREATE` (parity with legacy) or document unresolved behavior; remove/implement `allowUnresolved`; add backfill-bound validation to restore/update for future-dated legacy logs.
17. **Tests:** add emulator cases for DOM-06 future `MANUAL_CREATE`; migration with open day; TRACKER_DELETE + manual log; next-day close/edit; empty day read model; `deleting` race; stray ledger; rollback; Option B `updateProtocol`; Option B manual restore with zero keys; add `moneyRounding` fixture loop to functions tests.
18. **Client coverage:** add web hook test for OPTION_B increment (asserts heuristics/overlay), OPTION_B routing tests for `createManualEntry`/`deleteLog`/`restoreLog`/`updateHistoricalLog`, and updateProtocol; add Android VM tests for decrement/undo/create/delete/restore under OPTION_B and `updateTracker`.
19. **Docs:** correct `functions/index.js` header comment ("financialOperations receipt" → `trustedOperations`), `migrateAccount` doc to cover open days, and `docs/financial-semantics.md` §24/§27 folding behavior for manual-only dates; record D1–D9 in the finding registry.
20. **Product sign-off** on §27 divergences and Option B activation (Blaze, App Check decision, rollback ownership).

---

## Test coverage matrix (what exists / gaps)

| Area | Existing coverage | Gaps relevant to this audit |
|---|---|---|
| Functions unit (`financial.test.js`, 77) | day credit + fixtures, migration A/D/C, rounding, manualUpdateCredit, resolveHistoricalDayEdit, empty-day policy, nextLifetimeSmokingUnits | open/unfolded migration, `__fromConfig` persistence/cross-day, TRACKER_DELETE+manual-log, malformed stored counts, snapshot cap, `moneyRounding` fixtures (hard-coded instead) |
| Functions unit (`validation.test.js`) | date shape/future, DOM-06 requireBackfillDate, tz/DST/grace, rate limits, ids, counts bounds, recent login | type coercion parity (`"2"`/`true`/array), >8 tracker cap |
| Emulator integration (`functions/emulator.integration.mjs`, 30 suites) | idempotency/conflicts, AUD-016 namespaces, migration A/D/resume/concurrency/rollback, historical close/edit, TRACKER_DELETE cleanup, tz policy, deleteAccountData, rate limits, multi-tracker pruning, emptied-day close rejection | DOM-06 future create, migration with open day, manual-log + tracker delete, next-day close/edit, delete-vs-callable race, stray/forged ledger, rollback→legacy, >8 trackers |
| Rules tests (`webApp/src/firestore.rules.test.js`, compat rules) | rev create/update/null/full-replace, Option B locks, ledger/receipt shapes, wipe | Option B log shape after rollback, >8 snapshot via Admin not applicable; pre-migration ledger writes |
| Web unit (`closeDayRouting`, `registryService.test`, `useRegistry.test`, read-model/export tests) | close/reconcile/deleteProtocol/updateHistoricalDay/tz routing; DOM-02 (LEGACY); canonical read model (MISSING_LEDGER); rev overlay/grace; moneyRounding | `updateProtocol` under OPTION_B; successful routing for counter/manual ops; OPTION_B increment overlay; empty-day-after-tracker-delete read model; manual-only lifetime/folding; past log-only lifetime |
| Android tests (unit + instrumentation) | Option B routing subset, callable testL/M, DOM-02 testQ (LEGACY), rev testO, read-model/export, rules | `updateTracker`/`updateConfig` under OPTION_B; Option B counter ack/heuristic; empty-day read model; migration open-day; rollback |
| Contract fixtures (`shared-tests/domain-fixtures.json`, 96) | dayCredit 7, moneyRounding 7, trackingDate, etc.; web/Kotlin parity | functions only consumes dayCredit + lifetimeSmokingUnits; no Option B ledger/migration vector shared by all three |

---

## Evidence indices

- Pure-Node probes (import `functions/financial.js`): migration open-day plan/lifetime; current-day manual-only ledger snapshot; next-day close collapse; mixed A-counter + B-manual next-day close; TRACKER_DELETE manual-log current-vs-past; malformed-count coercion/NaN. All commands were read-only; repo untouched.
- No emulators, devices, commits, or production access used.
