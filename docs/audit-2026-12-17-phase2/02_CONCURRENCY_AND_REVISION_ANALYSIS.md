# 02 — Concurrency and revision analysis (Phase 2 adversarial review)

Base `f83c11a` (v1.0.24) → Phase 1 `3126a49` → Phase 2 working tree.
Auditor: lead. Evidence: `evidence/`, `webApp/src/hooks/useRegistry.test.jsx`,
`shared/src/commonTest/kotlin/com/tabakpp/app/viewmodels/RegistryViewModelTest.kt`,
`webApp/src/services/registryService.emulator.test.js`,
`webApp/src/firestore.compat.rules.test.js`, `shared-tests/rules/firestore.rules.v1.0.24`.

## 1. The previous contract and its hidden assumption

Phase 1 replaced the target-count acknowledgement heuristic with a day-document
`rev` (`rev >= committedRev`). The written compatibility contract explicitly
allowed legacy clients to omit `rev` (or write `rev: null`). The Phase 1 report
also asserted, without testing every old release, that "old clients never send
the field and update other fields in place, so it stays untouched".

That assumption is **false for two released Android versions**.

### Actual released client write shapes (inspected at every tag)

| Client / tag | Day writes on an existing doc | Removes `rev`? |
|---|---|---|
| Android v1.0.0–v1.0.5 | No dated `days` documents (profile `activeCounts` only) | n/a |
| **Android v1.0.6–v1.0.7** | **Unconditional `set(dayRef, day.copy(...))`** in `updateLiveCounter`, `closeDay`, `updateHistoricalDay`, `deleteConfig` (and migration paths). `DayDocument` has no `rev` and no `updatedTrackerId`; GitLive decode drops unknown fields and re-encodes only its known fields. | **YES** (drops `rev`, `updatedTrackerId`, any newer field) |
| Android v1.0.8 | `set(dayRef, DayDocument(...))` only when transaction read `existing == null`; otherwise `updateFields(...)` | No (field update preserves `rev`) |
| Android v1.0.9–v1.0.24 | `updateFields(...)` on existing day; `set` only for new day | No |
| Web v1.0.0–v1.0.5 | No dated `days` writes (v1.0.5 has no `dayRef` writes) | n/a |
| Web v1.0.6–v1.0.24 | `tx.update(dayRef, payload)` when existing; `tx.set(dayRef, ...)` only when creating | No |
| Functions (parked Option B) | Admin writes day docs without `rev` (rules bypassed); only OPTION_B accounts | Not applicable to LEGACY days |

Evidence: `git show <tag>:shared/src/commonMain/kotlin/com/tabakpp/app/data/FirebaseRegistryRepository.kt`
(v1.0.6 lines 132–175, 176–204, 228–258, 570–596; v1.0.7 same pattern;
v1.0.8 lines 255–325; v1.0.24 lines 388–522) and the same scan over
`webApp/src/services/registryService.js`. The extraction is reproducible with
`evidence/released-write-shapes.txt`.

Consequence: the hypothetical sequence in the Phase 2 brief **is reachable**:

1. Day has `count=5, rev=10`.
2. Current client commits `+1` → `count=6, rev=11`; its transaction resolves
   with `committedRev=11`; the listener has not yet delivered `rev=11`.
3. An installed **Android v1.0.6/v1.0.7** user taps `+1` (or closes/edits the
   day). Its transaction decodes the doc (ignoring `rev`), writes
   `set(dayRef, DayDocument(...))` with no `rev`. Server state now has no `rev`.
4. A current client writes again: `dayRev(absent)=0 → rev=1`.
5. The pending op from step 2 expects `rev >= 11`. Every later snapshot carries
   `rev=1,2,…`, so it is never acknowledged by the old rule. Its delta stays in
   the overlay forever, and later snapshots stack on top of it.

Variants that are also reachable:
- The legacy replace happens before the listener ever delivers `rev=11`, so the
  client never observes a regression (unseen-rev reset).
- The legacy replace lands while the current op is in flight; the old-epoch
  commit may or may not be included in the legacy payload (v1.0.6 read-modify-
  write may include it), and the promise can resolve after the reset snapshot.
- Rev reuse/ABA: after a reset, the new epoch reuses 1,2,…; a stale pending op
  with `committedRev=N` can be satisfied by an unrelated new-epoch snapshot at
  `rev=N`.
- Multiple tabs/devices: each tab keeps its own ledger; the reset is visible to
  all, but a lagging tab may hold an op from the old epoch.

The server data itself remains legacy last-write-wins; the defect is client
overlay correctness (stuck/dead ops, double-counted optimistic deltas).

## 2. Other revocation/ordering paths checked

- **Rules allow removing/nullifying `rev` deliberately** for v1.0.6/v1.0.7
  compatibility. A current client cannot lower a present `rev`; it can remove it
  only via full `set`/`deleteField` (used by old full-replace clients and the
  documented rollback scrub).
- **`rev` is compacted to an integer**; no wraparound (rules bound ≤1e9; realistic
  write volume far below).
- **All current-client day writes** were re-audited and bump `rev` from a read
  taken **inside** the same Firestore transaction:
  web `adjustCounter` (new + late), `closeDay` (both branches), `updateProtocol`,
  `updateHistoricalDay`, `deleteProtocol`, `migrateLegacyActiveCounts`,
  `backfillDayStatus`, `migrateSmokingUnits`; Kotlin `updateLiveCounter`
  (new + late), `closeDay`, `updateConfig`, `updateHistoricalDay`, `deleteProtocol`,
  `migrateLegacyActiveCounts`, `backfillDayStatus`, `migrateSmokingUnits`.
  Grep lists are in `evidence/day-write-audit.txt`. No day write was found that
  omits `rev` or computes it outside the transaction.
- **Concurrent writes**: Firestore serialises transactions per document; rules
  reject a changed `rev` that does not increase. A transaction whose read is
  invalidated retries and recomputes `rev`.
- **Cached vs server snapshots**: web previously processed any snapshot for rev
  bookkeeping. A cached stale snapshot can predate a committed write. Web now
  passes `{fromCache, hasPendingWrites}` from `subscribeToDay` and only orders
  `rev` on server-confirmed snapshots (`fromCache !== true`); mocked tests
  without metadata are treated as server truth. Android Koin persistence is
  disabled (memory cache), and the ViewModel's day flow uses the SDK snapshot
  stream; no persistent stale snapshot exists. (Kotlin metadata parity is a
  residual improvement; see R-07.)
- **Listener reconnection / offline→online**: counter mutations are online-only
  (`requireOnline`); on re-subscribe the ViewModel/hook reset `latestServerRev`
  to 0 and keep only today's ops. A server snapshot with a lower rev afterwards
  is handled by the same reset rules.
- **Midnight/timezone/day-start rollover**: ops are keyed by explicit
  `trackingDate`; rollover drops other dates' ops and clears their timers. A
  mutation reloads the day-start/zone at tap time (Phase 1 QA-01 fix intact).
- **Auth change / unmount**: pending ops, timers and jobs are cleared; grace
  timers are cancelled (web `clearPendingOps`/`discardPendingOps`; Kotlin
  `clearPendingOps`/`discardPendingOpsExcept`; timer callback guards identity).
- **End Day**: both clients wait for in-flight counter promises/mutex before
  closing; settled-but-unconfirmed ops are acknowledged by the close snapshot's
  higher `rev`, or by the grace timer if the day is superseded.

## 3. Smallest reliable alternative implemented

Revision monotonicity **cannot** be guaranteed while released v1.0.6/v1.0.7
clients are allowed to write (no field in their `DayDocument` survives their
full replace). Removing rev-removal permission would break those clients; a
side-document counter would add a new path/schema and still not remove the need
to handle legacy full replacement state. The minimal compatible design keeps
`rev` and makes the client **reset-tolerant and bounded**:

### Revised acknowledgement contract (I10′)

For a pending op with `committedRev = R` (returned by its transaction):

1. **Listener (server snapshot, rev `S`)**:
   - `S >= R` → acknowledge (snapshot contains the write; may contain later writes).
   - `S < R` **and** the op is already settled → acknowledge/drop (this snapshot is
     after commit and does not contain the write: revision reset by a legacy
     full replace, or a stale response). Later snapshots remain authoritative.
   - in flight → keep; if the snapshot shows a **regression** (`S < previous S`),
     mark the op `resetObserved` so settlement handles it immediately.
2. **On transaction settlement**:
   - `latestServerRev >= R` or `resetObserved` → acknowledge now.
   - otherwise → keep the delta and wait for a confirming snapshot, bounded by a
     **grace timer** (`COUNTER_ACK_GRACE_MS = 1500 ms`). Timer expiry acknowledges
     the op (its write was superseded/reset or the listener is badly lagging; the
     server snapshot is authoritative, and a later snapshot that does include the
     write simply updates the count).
3. **Purge/overlay**:
   - Versioned ops are **never** acknowledged or paired by the legacy target-count
     heuristic; that heuristic remains only for unversioned ops (in-flight before
     settlement and the parked OPTION_B callable route).
   - Overlay = latest server counts + deltas of unacknowledged ops for today.
   - Timers/jobs are cleared whenever an op is acked, removed, dropped on
     rollover, or on account change/unmount.

Web: `webApp/src/hooks/useRegistry.js` (`acknowledgeOp`, `clearPendingOps`,
`discardPendingOps`, `scheduleAckGrace`, `settleCounterOp`, listener reconcile).
Kotlin: `RegistryViewModel.kt` (`clearAckJob`, `acknowledgeOp`, `scheduleAckGrace`,
`settleCounterOp`, collector reconcile, purge). `COUNTER_ACK_GRACE_MS` is
exported/top-level so tests pin it.

### Why this remains correct under concurrency

- **No permanently delayed op**: every committed versioned op either matches a
  server snapshot `rev >= R`, is dropped by a later snapshot `S < R`, is acked
  immediately on an observed reset, or expires after the bounded grace window.
- **No permanent duplication**: an op contributes only while it is in flight or
  while no server snapshot has shown its write within the grace window. If a
  legacy full replace preserved the op's effect in its count, the op is dropped
  as soon as the reset snapshot/settlement is processed (web immediately when
  settled; Android on resetObserved/grace), at worst 1.5 s transient double
  count; no permanent overcount.
- **No false permanent acknowledgement**: dropping an op never changes server
  data. If its write was lost, the server count is the truth; if it was merely
  lagging, the next snapshot updates the display to include it.
- **Transient trade-offs** (documented, not data loss): a stale pre-commit
  snapshot arriving after settlement can drop an op's optimistic delta before
  its confirming snapshot arrives (brief undercount); an in-flight op during a
  reset can show up to the grace window of overcount if the legacy payload
  already included it. Both self-heal on the next snapshot / timer.
- **ABA/rev reuse**: a reused rev can only make an old op acknowledge (drop) —
  the overlay then equals the server state, which is correct whether the old
  write was lost or preserved; an old op can never be *kept* because of reuse
  beyond the grace bound.
- **Ordering/out-of-order promises**: each op has its own `committedRev`/timer;
  coalesced snapshots ack by max rev; delayed promises ack at settlement if the
  last snapshot already covers them, else wait (bounded). Existing L-01 test
  scenarios (concurrent opposite writes, coalesced bursts, out-of-order
  settlement) all pass.

### Rules hardening (Phase 2)

`validDayUpdate` previously compared `d.rev > before.rev` without checking
`before.rev`'s type. A malformed historical value (string/object/float/0) caused
a **rules evaluation error** on every new-client update, permanently blocking
that day. Phase 2 treats missing/null/non-whole/non-positive `before.rev` as 0
(repairable) while still requiring a present, positive, strictly increasing
integer when changed. `validDayShape` continues to accept `rev: null` for old
GitLive clients. Covered in `firestore.compat.rules.test.js`.

## 4. Regression tests and evidence

| Test | Layer | Result |
|---|---|---|
| 7 new hook tests (`Phase 2 — revision resets…`): settled op + legacy reset; reset while in flight; unseen-rev reset released by grace; rev reuse/ABA; coalesced reset+new-epoch snapshot; out-of-order promise settlement; cache-only snapshot ignored | Web unit (mock service, real hook/timers) | **PASS** (702/702 final; 700 at the time of the first run) |
| 4 new ViewModel tests: legacy reset after commit; reset observed in flight; unseen-rev grace timer; rev reuse/ABA | Kotlin host VM tests | **PASS** (see 10) |
| `firestore.compat.rules.test.js` (17 tests, old + new rules against emulator): old full-replace shapes from v1.0.6/v1.0.7, v1.0.8+ updates, malformed rev repair, rev null/removal, rollback scrub | Emulator + real rules | **PASS** (17/17) |
| Existing rev rules/emulator/hook/VM tests + instrumentation rev test O | rules/emulator/hook/VM/device | **PASS** (instrumentation run, see 07/10) |
| Released write-shape extraction across v1.0.0–v1.0.24 | git evidence | `evidence/released-write-shapes.txt` |
| **Fail-before reproduction**: new reset/D4 tests run against Phase 1 code (`3126a49` in a temp worktree) | web unit | **5 failed / 4 passed before fix**; 77/77 after (`evidence/pre-fix-regressions/`) |

Residuals after the fix: 1.5 s transient under/over-count on a legacy
full-replace race; no server-side guarantee of monotonic rev while v1.0.6/v1.0.7
clients write; Option B callable still unversioned (dormant; pre-activation
blocker, see 06); Kotlin does not distinguish `fromCache` snapshots (memory-only
cache makes this low risk). Tracked in `13_RESIDUAL_RISKS.md`.
