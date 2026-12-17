# 03 — Canonical domain invariants (normative)

Audit 2026-12-17 · base `f83c11a` · after remediation (branch `audit/2026-12-17`).

This specification is derived from the code and tests, not from product copy. It states the
contracts every client (web JS, Kotlin common, and the parked Functions boundary) must keep,
and names where each is enforced or tested. `docs/financial-semantics.md` remains the longer
decision record; this file is the concise normative set the audit used to judge defects.
Cross-platform vectors live in `shared-tests/domain-fixtures.json` (now 92 vectors; 83 at base).

## I1 — Tracking date is decided at write time, in one agreed time zone

- Every count belongs to an explicit `YYYY-MM-DD` tracking date computed from the wall clock
  **at the mutation**, the profile `dayStartHour`, and one time zone: the stored
  `profile.timeZone` when present (set by the trusted Option-B boundary), else the device's
  local zone. A time before `dayStartHour` belongs to the previous local calendar date.
- There is no mutable "current session" bucket. `days/{date}.date` and `logs/{id}.logDate` are
  immutable; dates are calendar-valid (leap-aware, `YYYY-MM-DD`).
- Backfill/manual entries may target today or earlier, never a future tracking day — enforced by
  `isBackfillDateAllowed` on both clients and (since DOM-06) `requireBackfillDate` on the trusted
  boundary against the server-resolved tracking day.
- **Cross-platform enforcement:** `SmokingCalculator.getTrackingDate` (JS/Kotlin), web
  `resolveTrackingDateForMutation`, Android `trackingDateForMutation`, `functions/validation.js`
  `resolveUserTrackingDate`/`requireValidation`. Tests: contract `trackingDate` vectors, both
  `SmokingCalculatorTest`s (DST/offset zones), `closeDayRouting.test.js` stored-zone case,
  `useRegistry.test.jsx` QA-01 case.

## I2 — Day credit formula (day-level, snapshot-valued)

For a date with counts `c_t` and stamped snapshots `s_t`:

- `wasted = Σ c_t · price_t`
- `saved = Σ max(0, target_t − c_t) · price_t`
- `baselineSaved = Σ max(0, baseline_t − c_t) · price_t`
- `smokingUnits = Σ c_t` for smoking types only (`CIGARETTE`, `RYO_ROLL`, `JOINT_KING`)
- Money is non-negative and rounded half-away-from-zero to cents at every boundary.

Only stamped snapshots value a day — never the live tracker config. A tracker absent from the
day's stamps contributes 0 (never a fabricated price). A stamped tracker with an unusable price
refuses amount changes (`HISTORICAL_PRICE_UNAVAILABLE`) rather than borrowing today's price.
**Enforcement:** `computeDayCredit` (JS/Kotlin/Functions), `requireHistoricalPrices`.

## I3 — Snapshot provenance and immutability

- `trackerSnapshots` record the tracker's economics at the moment a record is written: live config
  for the open current day / manual entry; frozen once the day is closed. Closed-day snapshots are
  rules-enforced immutable (`validDayUpdate`); the only late change allowed is adding the first
  stamp of a not-yet-stamped tracker on a closed day (TABAK-001).
- Editing, repricing, retyping, renaming or deleting a tracker cannot change a closed day's money
  or units. That is why the 8-tracker cap (`MAX_TRACKERS = 8`) exists — it is a rules-expression
  budget, not a product opinion.
- **DOM-02 fix:** while the current day is open, editing a tracker restamps that tracker's snapshot
  on the open day in the same transaction (web `updateProtocol`, Android `updateConfig`) and
  recomputes `aggregateCredit` + `rev`. An open day's dashboard valuation (live configs) therefore
  matches the credit that close/reconcile folds. Closed or historical days are never restamped.
  Offline-queued web edits (no tracking date) keep the queueable plain config update; the
  open-day reconciliation gap for that edge is recorded in `10_RESIDUAL_RISK_REGISTER.md`.

## I4 — Open vs closed day mutation matrix

| Mutation | Open day (today) | Closed day | Historical (not-today) |
|---|---|---|---|
| Counter ±1 | allowed, restamps touched tracker | allowed only for stamped trackers; credit delta moves folded lifetime by `new − old` | same as closed |
| Edit counts (History) | n/a (not shown as closed row) | allowed; snapshots frozen; moves lifetime by delta | allowed |
| Edit tracker config | restamps open-day snapshot + credit (DOM-02) | config only; closed snapshots frozen | config only |
| Delete tracker | removes tracker from today's open day + config | config only; frozen snapshot stays | config only |
| Close day | folds credit once (`foldedIntoLifetime` one-way) | idempotent no-op (status flip only if needed) | reconcile closes stale days |
| Delete day | denied by rules (only during an account wipe, tombstoned profile) | same | same |
| Day doc `rev` | strictly increasing on every count/status/snapshot write | same | same |

OPTION B (parked, not deployed) rejects closed-day counters and open-day historical edits; that
documented divergence is preserved.

## I5 — Lifetime rollup

- `lifetimeAggregates = Σ credit(day where foldedIntoLifetime) + Σ credit(log)` where each credit
  is the record's stamped absolute `aggregateCredit`.
- Closing folds once; late writes and historical edits move lifetime by exact `new − old` credit;
  `smokingUnits` is floored at 0, money fields are not floored; values are bounded by rules
  (`|money| ≤ 1e8`, `0 ≤ units ≤ 1e8`).
- The one-time `smokingUnits` back-fill runs under a rules-enforced 120 s lease
  (`smokingMigrationLeaseId/Until`) that denies every other client write that could move units
  between its scan and commit (verified by emulator test; DOM-03 is therefore not reachable under
  the deployed rules). The final write still checks lease ownership + `deleting`.
- **Invariant:** for a stable account, `expectedLifetimeAggregates(days, logs)` (pure repair
  primitive) equals the stored `lifetimeAggregates` once the legacy migration has run.

## I6 — Missing day vs zero-consumption day

- No record for a date = **untracked**: `null` in the velocity series, excluded from tracked-day
  averages, breaks both streaks.
- A persisted zero/empty-count record = **tracked zero**: 0 units, counts as a tracked day, and
  when closed can still carry target-based `saved` (zero-target-safe).
- A recorded zero is never conflated with missing data (projection preserves the date key).

## I7 — Goal status, streaks and baseline

- Goal status is per-tracker three-state (`under`/`at`/`over`); a zero target is valid, never a
  percentage; aggregate uses the worst state (smoking-first, else primary-tracked trackers).
- Goal streak = consecutive days where every participating tracker's count ≤ that day's effective
  target (snapshot target when present, live fallback only for unstamped legacy days); tracking
  streak = consecutive tracked days regardless of target; both capped at 366 days; today counts as
  within target while in progress.
- Baseline/reduction/savings use baseline-vs-actual only, never target. No baseline ⇒ no claim
  (`null`/fallback copy).

## I8 — Historical health estimate (DOM-01)

- `lifeLost = archived smokingUnits (+ unfolded today) × 11 min`, driven by the stored aggregate
  stamp so deleting/retyping a tracker does not erase history.
- `recovered` (target-adherence estimate) covers **all recorded days** — legacy `logs` and dated
  `days/{date}` — and values each past day with that day's stamped targets (a tracker added later
  does not inflate old days; a later target edit does not revalue history). Legacy days without
  stamps keep the documented live-target fallback. Today stays live.
- Both figures are population-level estimates with disclaimers on both clients.

## I9 — Money precision and rounding

- Monetary results are half-away-from-zero to 2 decimals, deterministic across Web / Kotlin /
  Functions at every sum boundary; totals are sums of already-rounded credits.
- **QA-03 fix:** the pre-rounding tolerance scales with magnitude
  (`max(1e-12, |shifted| · double_epsilon · 4)`) so exact decimal half-cent ties at realistic
  magnitudes (3-decimal/PACK-derived prices × integer counts) round up as stated; genuine non-ties
  (≥ 0.01 in shifted space for 4-decimal prices) are unaffected. Pinned by contract fixtures
  (`moneyRounding`, `formatCurrency` large-tie vectors) and per-platform tests.
- Currency is fixed EUR until an explicit currency contract exists (A30 documented limitation).

## I10 — Daily-document write revision (`rev`) and optimistic counter operations (L-01)

> **Phase 2 revision (authoritative):** released Android v1.0.6/v1.0.7 full-replace days and remove
> `rev`, so `rev` is not globally monotonic. The acknowledgement contract is now reset-tolerant and
> bounded: a settled op is acked on `snapshotRev >= committedRev`, dropped on a later snapshot with
> lower rev, or expires after a 1.5 s grace; an observed regression acks in-flight ops on
> settlement; versioned ops never use the target heuristic; cache-only snapshots are ignored (web).
> Malformed previous rev is treated as 0 (repair) in rules. See
> `../audit-2026-12-17-phase2/02_CONCURRENCY_AND_REVISION_ANALYSIS.md`. The text below describes the
> Phase 1 intent and remains in force only where consistent with that revision.

- Every count/status/snapshot mutation of `days/{date}` writes a strictly increasing integer
  `rev` (absent on legacy documents = 0). `firestore.rules` accepts an optional positive integer
  `rev`; when a write changes a present value, it must increase (`d.rev > before.rev`). Old clients
  never send it and may update other fields in place, which leaves `rev` untouched — verified by
  rules tests. **Compatibility:** an old Kotlin `DayDocument` serializes `rev: null`, and an old
  client's full `set()` may omit `rev` entirely; rules treat `null`/removed as "no revision"
  (while rejecting non-integer/zero/decreasing values), so old clients can still create and
  replace days. Confirmed by rules tests and on-device instrumentation (`testD3b` failed before
  this allowance and passed after).
- A counter transaction returns its committed `rev`. The client maintains a pending-operation
  ledger: an op contributes its optimistic delta to the overlay until a day snapshot with
  `snapshot.rev ≥ committedRev` arrives; then it is acknowledged and stops contributing. This is
  correct under concurrent opposite-direction writes and coalesced snapshots, unlike the removed
  target-count heuristic (retained only for the unversioned OPTION_B callable route).
- A day-mutating transaction that changes no counts still returns the current `rev` (no-op;
  e.g. minus tap on an unstamped closed tracker).
- `endDay` waits for every in-flight counter write before closing (Android already serialised via
  `counterWriteMutex`; L-03 added the web wait).
- Compatibility: old clients decode unknown fields by ignoring them (GitLive decoder iterates only
  descriptor fields; verified in 2.8.0 bytecode), so an older APK reading a rev-bearing day is
  unaffected. Deploy rules before clients.

## I11 — Atomicity, idempotency and concurrency

- Every mutation that moves counts/money/archives is one Firestore transaction covering the source
  document and the lifetime rollup; close/restore/delete/historical-set are idempotent.
- OPTION_B logical operations are request-idempotent via immutable receipts in `trustedOperations`
  (client receipts in `financialOperations` are never trusted by the callable). LEGACY manual
  create and counter deltas have no request receipt (DOM-09, accepted limitation: no automatic
  retry; UI acknowledgement follows commit).
- Two devices editing the same whole-record form are last-write-wins by design; counter deltas,
  folds, historical edits and migration claims serialize on the day/profile documents.
- The 8-tracker cap is single-flight in the client; a cross-device race can exceed it and fails
  closed at the next day write (accepted).

## I12 — Tracker lifecycle and identity

- Tracker IDs are generated once (Firestore auto-ID / `cfg_<millis><rand>`); recreation after
  delete gets a new ID and cannot collide with old history. Deletion scrubs the tracker from the
  current open day only; closed days keep frozen snapshots. Renaming/retyping never rewrites old
  days; `TrackerSnapshot` preserves old name/type/target/baseline/price.

## I13 — Account ownership and deletion

- Every document lives under `/users/{uid}/…` and every rule path requires
  `request.auth.uid == userId`; catch-all denies; `trustedOperations`, `trustedDeletedLogs`,
  `trustedRateLimits` are server-only (explicit deny). `financialMode` is client-immutable.
- Account deletion: tombstone the profile first, wipe all six client-writable subcollections
  (configs, logs, days, meta, dailyFinancials, financialOperations), retain the minimal tombstone,
  then delete the Auth user (with re-auth/retry). Interruption at any step is resumable; a
  tombstoned account rejects every non-deleting write, so stale tokens cannot recreate data.
  Recovery/migration paths are no-ops on a tombstone (L-02 fix). Android runs Firestore with an
  in-memory cache so deleted/signed-out history is not left in local SQLite (SEC-01 fix).
- The permanent UID tombstone is disclosed (`PRIVACY.md`) and accepted; locked (MIGRATING/OPTION_B)
  deletion depends on the undeployed trusted `deleteAccountData` (documented limitation).

## I14 — Export is a complete, deterministic, honest copy

- Unbounded paginated reads of profile (all fields, including `timeZone` when set), profile avatar,
  configs, days (including `rev` when set), logs, dailyFinancials; deterministic ordering; JSON
  key order stable; historical economics only from stamps (blank/`null` when unknown); CSV
  formula-neutralized; explicit schema/version.
- Web F-06 consistency: re-read profile fingerprint (`lifetimeAggregates`, `financialMode`,
  `deleting`) and retry up to 3 times; report `consistency.stable`. Android implements a single
  pass (DOM-05/SEC-04 — residual gap, see residual risk register).
- Operational metadata (`financialOperations` client receipts, `trusted*` server namespaces,
  `meta/dayStatusBackfill`, `meta/legacy_*`) is excluded by design.

## I15 — Backward compatibility

- New optional fields are ignored by old clients and non-destructive (`rev`, `timeZone`).
- Legacy shapes remain readable/writable per rules: logs without `trackerSnapshots`/
  `aggregateCredit`, `activeCounts` on profiles, absent `rev`, absent optional settings.
- Paths that cannot reconstruct a legacy record's economics refuse safely (`HISTORICAL_PRICE_UNAVAILABLE`,
  `INVALID_COUNT`) rather than fabricate. Android `restoreLog` now rejects malformed stored counts
  like web (DOM-07 fix).
- Schema changes use expand-and-contract; rules deploy before clients (see
  `07_MIGRATION_COMPATIBILITY.md`).

## I16 — Analytics honesty

- Population health estimates are labelled estimates and must not silently ignore day-document
  history or change retroactively with live settings (DOM-01 fixed).
- XP/rank rewards consistent logging, not consumption (owner decision D-01, unchanged).
- Goal/streak/insight copy states the comparison (target vs baseline; today vs yesterday; partial
  day is never coloured as an improvement).

## Invariant → enforcement map

| Invariant | Rules | Web | Kotlin | Functions | Primary tests |
|---|---|---|---|---|---|
| I1 tracking date | date shape only | `useRegistry`, `App` | `RegistryViewModel` | `validation.js` | contract `trackingDate`, DST tests, QA-01 |
| I2 day credit | bounds | `computeDayCredit` | `SmokingCalculator` | `financial.js` | contract `dayCredit`, emulator close/edit |
| I3 snapshots | closed freeze | `adjustCounter`/`updateProtocol` | `updateLiveCounter`/`updateConfig` | `stampFromConfig` | rules frozen tests, DOM-02 tests |
| I4 mutation matrix | `validDayUpdate` | `registryService` | `FirebaseRegistryRepository` | `executeFinancialOperation` | rules 142, emulator 59 |
| I5 lifetime | bounds | transactions | transactions | Admin tx | emulator totals, repair primitives |
| I6 missing/zero | — | `projectLoggedCounts` | `SmokingCalculator` | `calculateDailyFinancials` | velocity/streak tests |
| I7 streaks/goal | — | `calculateStreak` | `SmokingCalculator` | — | contract `monthlyInsights`, unit tests |
| I8 recovery (DOM-01) | — | `calculateRecoveryMinutes` | `SmokingCalculator` | — | new `recoveryMinutes` fixtures + tests |
| I9 rounding (QA-03) | — | `roundMoney`/`formatCurrency` | `roundMoney`/`formatCurrency` | `roundMoney` | `moneyRounding` + large-tie fixtures |
| I10 `rev` | `validDayShape/Update` | `adjustCounter`/`useRegistry` | `updateLiveCounter`/VM | (not used; parked) | rules rev tests, 5 hook + 5 VM tests |
| I11 atomicity | transactions | transactions | transactions | Admin tx | concurrency emulator/instrumentation |
| I13 ownership/deletion | all paths | `deleteAllUserData` | `deleteAllUserData`/Koin cache | `deleteAccountData` | rules 142, emulator wipe, SEC-01 guard |
| I14 export | — | `ExportBuilder` | `ExportBuilder` | — | ExportBuilder/ExportIntegration + QA-04 tests |
| I15 compatibility | optional fields | tolerant reads | tolerant decode | tolerant | rules legacy tests, rev compat tests |
