# Lead findings (base `f83c11a`, audit/2026-12-17)
> **Phase 2 note:** this file is the contemporaneous Phase 1 pre-fix evidence and is retained as historical record. Phase 2 corrected two claims: released Android v1.0.6/v1.0.7 full-replace days and reset `rev` (original L-01 assumption was incomplete; reset-tolerant bounded ack added), and testL/testM were a harness project-ID mismatch (38/38 pass). See `../audit-2026-12-17-phase2/`.


These two findings were reproduced directly by the lead before specialist reports arrived.

## L-01 — Optimistic counter overlay mis-reconciles under concurrent/coalesced snapshots

- **Severity:** P1 (high) — user-visible count is persistently wrong; can block a legitimate decrement.
- **Classification:** confirmed defect.
- **Confidence:** high (4/4 reproduced scenarios fail on base).
- **Platforms:** Web (`webApp/src/hooks/useRegistry.js`) and Android/KMP
  (`shared/src/commonMain/kotlin/com/tabakpp/app/viewmodels/RegistryViewModel.kt`); identical algorithm.
- **Location (base):**
  - `webApp/src/hooks/useRegistry.js` `purgeAcknowledgedOrCanceledOps` (L399-448), day-snapshot reconcile
    loop (L465-490), `increment` (L646-690), `decrement` (L728-767), `publishCounterOverlay` (L127-151).
  - `shared/.../viewmodels/RegistryViewModel.kt` `pendingOps` / `purgeAcknowledgedOrCanceledOps`
    (L190-283), day collector reconcile (L478-507), `increment` (L740-811), `decrement` (L840-900).
- **Root cause:** the optimistic-operation ledger has no server-side version to decide whether a listener
  snapshot already contains a committed write. It infers acknowledgement from `currentServer == targetCount`
  and "re-targets" an operation when the server count crossed the expected value:
  - increment: `currentServer > targetCount` ⇒ `targetCount = currentServer + delta` (L476-478 / L487-488);
  - decrement: `currentServer < targetCount` ⇒ `targetCount = max(0, currentServer + delta)` (L482-484 / L493-494).
  Both rules assume the server state is a simple serialisation of *our* ops. A concurrent write from another
  device, or two committed writes delivered in one coalesced snapshot, breaks the assumption and leaves an op
  permanently unacknowledged (or retargeted to an unreachable value). The overlay then keeps adding the dead
  op's delta to every future snapshot: it never self-heals until reload / day change / account change.
- **Preconditions:** a tap and a server snapshot that do not follow "one op = one serial snapshot at exactly
  `base + delta`". Reachable with (a) two devices editing the same counter within seconds, (b) a fast
  double-tap whose two commits coalesce into one listener event, (c) mobile backgrounding/network batching.
- **Reproduction (scratch Vitest harness using the existing `useRegistry.test.jsx` mocks; all four failed on
  base):**
  1. `server = 5`; user taps `−1` (overlay 4); another device increments to 6 (snapshot 6); our transaction
     writes 5; snapshot 5 ⇒ overlay shows **4** (expected 5) and stays wrong.
  2. `server = 1`; user taps `−1` (target 0); other device increments to 2; our tx writes 1; snapshot 1 ⇒
     overlay shows **0**; the `activeCountsRef <= 0` guard then refuses the next legitimate decrement even
     though the server has 1.
  3. `server = 5`; two rapid `+1` taps; commits produce 6 then 7 and the listener delivers only 7 ⇒ overlay
     shows **8** (expected 7), op retargeted to 8 and never acknowledged.
  4. `server = 5`; two rapid `−1` taps; listener delivers only 3 ⇒ overlay shows **2** (expected 3).
- **Expected:** overlay = last server snapshot + deltas of operations not yet reflected in that snapshot;
  once a snapshot includes a committed op it is acknowledged and stops contributing.
- **Observed:** as above; stored data in Firestore is correct — only the client display/guard is wrong.
- **User impact:** counters/today totals/goal status can be off by one or more after normal multi-device use
  or fast tapping; decrement may be blocked at a displayed 0; a reload temporarily hides it. No data loss.
- **Proposed solution:** give the day document a monotonic write revision (`rev`) bumped by every
  count-mutating write, and have the transaction return it. Track the latest snapshot `rev`; an op is
  acknowledged exactly when a snapshot arrives with `rev >= op.committedRev`; overlay adds only ops whose
  commit is not yet reflected. Transactional writes are serialised per document by Firestore, so `rev` is a
  true version order. Keep the legacy target heuristic only for the parked OPTION_B callable route (or return
  `rev` from the callable too). Requires:
  - `firestore.rules`: allow optional `rev` in `validDayShape`/`validDayUpdate` (backward compatible; old
    clients never send it and preserve it);
  - web `adjustCounter`/`applyLateCounterWrite`/day-mutating writes bump + return `rev`;
  - Kotlin `DayDocument.rev`, every day write, `updateLiveCounter` returns `rev`, ViewModel uses it;
  - rules + unit + emulator + viewmodel regression tests;
  - functions Option B consistency (bump `rev` in `days` writes/result) and compatibility notes.
  - **Compatibility check done:** GitLive `FirebaseClassDecoder.decodeElementIndex` iterates only descriptor
    fields, so old Android clients ignore an unknown `rev` field (verified in
    `firebase-common-internal-android` 2.8.0 bytecode); old web clients ignore it too.
- **Alternatives considered:** (a) fix only the two retarget rules — cannot distinguish "snapshot before my
  commit" from "snapshot after an external counter-move", so it remains unsound; (b) extra `getDoc` after
  each write — still unbounded ordering race and doubles reads; (c) drop optimistic overlay — UX regression.
  `rev` is the minimal sound contract.
- **Regression tests:** four scenarios above in `useRegistry.test.jsx` (extend mocks to emit `rev`), an
  emulator concurrency test for `rev` monotonicity under parallel transactions, and viewmodel tests in
  `RegistryViewModelTest.kt`.

## L-02 — Tombstoned profile triggers a rules-denied migration on app bootstrap

- **Severity:** P2 (significant) — misleading error banner in the documented "data wiped, login removal
  failed" recovery flow; also on a second device while a wipe is in progress.
- **Classification:** confirmed defect.
- **Confidence:** high (rules analysis; reproducible in emulator).
- **Platforms:** Web (`RegistryService.migrateLegacyActiveCounts`, `App.jsx` bootstrap) and Android
  (`FirebaseRegistryRepository.migrateLegacyActiveCounts`, `RegistryViewModel` bootstrap).
- **Location (base):**
  - `webApp/src/services/registryService.js` L652-711 (esp. L685-687); `webApp/src/App.jsx` L255-280;
    `firestore.rules` L366-370 (`validDeletionUpdate`), L752-765 (update rule).
  - `shared/.../data/FirebaseRegistryRepository.kt` L718-800; `RegistryViewModel.kt` L404-435.
- **Root cause:** after a wipe, the profile is reduced to `{deleting: true}` (`deleteAllUserData` L1375 /
  Kotlin L1576) without a `schemaVersion`. If the Auth user still exists (the documented
  `DATA_WIPED_AUTH_REMAINED` state) and the user signs in again to retry deletion, bootstrap runs
  `migrateLegacyActiveCounts`, which sees `schemaVersion < 2` and tries to write
  `{schemaVersion: 2, activeCounts: deleteField(), ...}`. The rules only allow an update on a tombstoned
  profile if it is a pure `deleting` change (`validDeletionUpdate`), so the transaction is denied. The
  bootstrap catch turns it into "Could not prepare your profile: …" (web) / "Could not prepare your
  profile. Try again." (Android). The same path fires for any stale device observing an in-progress wipe of a
  pre-schema-v2 account.
- **Expected:** migrations are no-ops on a tombstoned profile; no denied write is attempted; the retry-deletion
  guidance is the only message shown.
- **Observed:** denied Firestore transaction during bootstrap + misleading error banner.
- **Proposed fix:** return early from legacy/day migrations when `profile.deleting === true` (both clients);
  optionally have bootstrap skip all migrations for tombstoned profiles. Tests: service unit test with a
  tombstoned profile asserting no update is issued; emulator test that bootstrap-style migration against a
  real tombstoned account completes without a permission error and preserves the tombstone; Kotlin viewmodel/
  repository test.
- **Alternatives considered:** relaxing the rules to permit migration writes on tombstoned profiles — rejected
  (weakens the wipe fence). Changing the minimal tombstone to keep `schemaVersion: 2` — helps only current
  accounts, not legacy ones, and mixes tombstone semantics.

## L-03 — Web `endDay` does not wait for in-flight counter writes (Android parity gap)

- **Severity:** P2 (significant) — "Close day" can fail with "Nothing to archive yet." or fold before a
  just-tapped count lands; Android explicitly waits for the same case.
- **Classification:** confirmed defect (cross-platform parity).
- **Confidence:** high (reproduced; Android has a regression test for the opposite behaviour).
- **Platforms:** Web only (`webApp/src/hooks/useRegistry.js` `endDay` L778-792).
- **Location (base):** `webApp/src/hooks/useRegistry.js` L778-792; compare
  `shared/.../viewmodels/RegistryViewModel.kt` `endDay` (L900-960) + test
  `RegistryViewModelTest.kt` `endDay_waitsForPendingWritesBeforeClosing` (L1047-1079).
- **Root cause:** `increment`/`decrement` start `RegistryService.adjustCounter` transactions and track
  optimistic ops in `pendingOpsRef`, but `endDay` calls `RegistryService.closeDay` immediately without
  awaiting those in-flight promises. Android serialises all counter writes and `closeDay` through
  `counterWriteMutex`, and its `endDay` comment documents the exact failure this avoids: "a pending
  increment causes closeDay to read stale server counts (still 0) and throw NOTHING_TO_ARCHIVE".
- **Preconditions:** user taps +/− and confirms "Close day" before the counter transaction resolves
  (slow network, quick taps, or another device's clock ahead).
- **Reproduction:** scratch Vitest using the existing `useRegistry.test.jsx` mocks: keep
  `RegistryService.adjustCounter` pending, start `endDay()`; `closeDay` is called immediately while the
  increment is still in flight (logged `1` call before `releaseInc`). Expected: `closeDay` waits.
- **Observed:** closeDay runs against the pre-tap server state. On a new day (no day doc yet) it rejects
  `NOTHING_TO_ARCHIVE` although the UI showed a count; with existing counts it can fold a partial day
  (the tap later takes the closed-day late-write path, so stored money stays consistent, but the user saw
  an error or a premature close).
- **Proposed fix:** track in-flight counter promises in a ref set inside `increment`/`decrement`
  (including `undoIncrement`'s direct write) and have `endDay` await `Promise.allSettled` on them before
  calling `closeDay` (keeping the click-time tracking date, as Android does). Add the mirror regression
  test in `useRegistry.test.jsx`.
- **Alternatives:** serialise every counter write through a mutex on web too (stronger but changes write
  latency/error handling; Android needs it because of SDK transaction scheduling). Waiting only in
  `endDay` is the minimal parity fix.
