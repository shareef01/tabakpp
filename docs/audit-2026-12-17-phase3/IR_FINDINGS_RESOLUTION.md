# IR findings resolution (Phase 3)

> **Phase 4 status transition (2026-12-17) — supersedes the status/condition below:** the product owner explicitly approved **IR-02-A (privacy-priority deletion)** on 2026-12-17 (`../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`). Phase 3's historical record is preserved; the IR-02 pending-legacy-mutations item transitions **BLOCKED → ACCEPTED RESIDUAL RISK** and the IR-02 privacy cleanup is **FIXED AND VERIFIED** in the Phase 4 release candidate, subject to the Phase 4 verification scope (`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`, `FINAL_RELEASE_VERDICT.md` in `../audit-2026-12-17-phase4/`). The accepted data-loss trade-off is never classified as FIXED AND VERIFIED. The Phase 4 release candidate adds detection semantics, failure/retry reporting and a localized one-time Android upgrade notice. The Phase 3 verdict is superseded by the Phase 4 verdict.

Statuses use exactly: **FIXED AND VERIFIED**, **DISPROVEN**, **ACCEPTED RESIDUAL
RISK**, **BLOCKED**. Verification means real-SDK/emulator/device or executable
tests, not compilation or mocked callbacks alone. Phase 2 reviewed HEAD was
`6234930`; Phase 3 changes are listed in `phase3-only.diff` and committed on
`audit/2026-12-17` (hashes in `evidence/git-log.txt`).

| IR | Subject | Status |
|---|---|---|
| IR-01 | Firestore snapshot acknowledgement / metadata | **FIXED AND VERIFIED** (with bounded-fallback residuals below) |
| IR-02 | Real Android upgrade + pending-write preservation | **BLOCKED at Phase 3 → ACCEPTED RESIDUAL RISK (Phase 4, IR-02-A approved 2026-12-17)** for unsynchronised legacy mutations (privacy cleanup intentionally deletes them; product owner approved). IR-02 privacy cleanup: **FIXED AND VERIFIED** (Phase 3 mechanics; Phase 4 adds explicit NONE/DETECTED/UNKNOWN classification, filesystem-verified removal, retry reporting and the one-time notice). Pending writes were proven reachable (3 queued). |
| IR-03 | Malformed revision and revision ceiling | **FIXED AND VERIFIED** |
| IR-04 | Regression test correction (out-of-order completion) | **FIXED AND VERIFIED** |
| IR-05 | Evidence reconciliation | **FIXED AND VERIFIED** |

At Phase 3 time, IR-02 contained a sub-item that could not be closed by
engineering alone, so it was treated as **BLOCKED pending product decision**.
On 2026-12-17 the product owner approved IR-02-A; see the transition note above
and `../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`. Historical details
follow unchanged.

---

## IR-01 — Firestore snapshot acknowledgement

### What the real SDK actually does (measured, not mocked)

Real `@firebase/firestore` 13.4.0 rules-unit-testing probes against the
emulator (`webApp/src/services/snapshotMetadata.emulator.test.js`,
`evidence/web-rules-all.log`, `evidence/web-rules-junit-final.xml`):

- With `{ includeMetadataChanges: true }`, a plain local write emitted:
  `{rev:6, fromCache:false, hasPendingWrites:true}` **then**
  `{rev:6, fromCache:false, hasPendingWrites:false}` (metadata-only server
  confirmation). Without the option, only the local pending event was delivered —
  the metadata-only confirmation never arrived.
- A transaction (`runTransaction`) resolved **before** the listener snapshot
  was delivered in the observed run; both orderings are handled (listener-before-
  and after-settlement are covered by hook tests and the `rev >= committedRev`
  or later-snapshot rule).
- Local pending snapshots carry `fromCache:false` — so `fromCache` alone is not
  sufficient; **`hasPendingWrites` must also be false** for server confirmation.
- Legacy rev reset (`set()` without `rev`) then a current transaction produced
  server snapshots with no rev, then rev 1; reset/reuse is handled by the
  bounded reset-tolerant contract.
- Offline probe (`evidence`/session): with the network disabled, the listener
  delivered `fromCache:true, hasPendingWrites:true` for a local write; the
  rules-unit `enableNetwork()` probe did not complete within its 30 s harness
  timeout, so a truly automated reconnect cycle was **not** completed in that
  probe. Reconnect safety is established by rejecting cache/pending events and
  by hook tests (cached/pending snapshots ignored; server-confirmed snapshot
  acks). See residual.
- Android memory-cache metadata (`testS1_daySnapshotMetadata_memoryCachePendingThenServerConfirmed`,
  `evidence/android-instrumentation-junit.xml`, `android-ir01-logcat.txt`):
  initial server snapshot rev1 `fromCache=false,pending=false`; plain local
  write → rev2 `fromCache=false,pending=true`; then rev2
  `fromCache=false,pending=false`. GitLive `snapshots(true)` delivers the
  metadata events; the ViewModel ignores pending/cache and acks only server.

### Changes

- **Web** (`webApp/src/services/registryService.js`, `webApp/src/hooks/useRegistry.js`):
  subscribe with `{ includeMetadataChanges: true }`; pass
  `{fromCache, hasPendingWrites}`; `isServer = fromCache === false &&
  hasPendingWrites === false` (mocks without metadata default to server truth);
  non-server snapshots are ignored for counts baseline, rev ordering and ack.
- **Kotlin** (`Models.kt` `DaySnapshot`, `RegistryRepository.subscribeToDaySnapshots`,
  `FirebaseRegistryRepository`, `RegistryViewModel`): `snapshots(true)`;
  default interface method keeps existing fakes server-confirmed; ViewModel
  ignores `!isServerConfirmed`.
- Tests: web hook +3 (pending/local, cached/reconnect, delayed grace); web
  real-SDK emulator +4; Kotlin VM +2; Kotlin `DaySnapshot` unit; Android
  instrumentation +1. Existing reset/ABA/out-of-order tests still pass.

### Residuals (not claims of freshness)

- The **1500 ms grace timer is a bounded overlay fallback, not a freshness
  guarantee**. If confirmation is delayed beyond it, the optimistic delta is
  dropped and the UI falls back to the last server snapshot (possibly stale)
  until the real snapshot arrives; this is tested (`delayed confirmation beyond
  grace`) and explicitly documented. It does **not** claim fresh server state
  within 1500 ms.
- Background-tab timer throttling can delay the fallback while the op stays
  optimistic; a server snapshot still acks immediately when it arrives. Not
  exercised in a real backgrounded browser in this pass (residual).
- A full `disableNetwork`→`enableNetwork` reconnect cycle could not be completed
  in the automated rules-unit harness (claimed SDK hang/timeout); covered by
  cached/pending event probes and hook tests. Real reconnect still deserves a
  manual/CI browser check if considered release-critical.
- Requirement “listener reconnection” therefore: **partially verified** (cache
  vs server metadata, offline pending events, hook-level reconnect); not a
  complete real-SDK reconnect cycle. This does not block the bounded contract;
  it is an evidence limitation.

---

## IR-02 — Real Android upgrade and pending-write preservation

Full report: **`ANDROID_REAL_UPGRADE_VERIFICATION.md`**.

- Real emulator-only build of **v1.0.24** (minimal bootstrap patch; released
  repository code + released persistence default) generated a real
  `firestore.%5BDEFAULT%5D.demo-tabakpp-test.%28default%29` SQLite cache
  (`document_mutations=0`, `remote_documents=7`).
- Clean synchronized upgrade: `matched=2 deleted=2 failed=0 pendingMutations=0`;
  server data preserved; DB/sidecars gone; new write kept `databases/` empty.
- **Pending writes are reachable:** offline plain `updateConfig` /
  `updateProfileSettings` / `updateAvatar` queue in `document_mutations` (3
  observed); the transaction failed `UNAVAILABLE` and did not queue. Upgrading
  with those pending writes: cleanup logged the count and warning, deleted the
  DB (privacy priority), pending edits were not on the server and cannot be
  replayed by the new client. **This is the exact conflict**; preserving them
  requires unsupported mutation import or retaining the legacy DB (privacy
  regression). Detection/logging was added so it is not silent.
- Failure handling: read-only `databases/` → `failed=2`, app still launches;
  after restoring permissions + relaunch → retry deletes (`matched=2
  deleted=2`).
- Sign-out, account switching, account deletion, offline restart: all verified
  with no persistent cache recreated; second-user isolation confirmed; account
  deletion removed the Auth emulator account (`EMAIL_NOT_FOUND`).
- Async `clearPersistence`: ordering + runtime verified (`sdkClearAttempted=true`,
  no SQLite recreation, no crash); artificial worst-case scheduling not injected.
- **Status of pending-write sub-item: BLOCKED** — product owner must explicitly
  accept privacy-priority deletion (Option A) or choose retain/flush/importer
  (B/C/D) in `ANDROID_REAL_UPGRADE_VERIFICATION.md` §4.

---

## IR-03 — Malformed revision and revision ceiling

**FIXED AND VERIFIED.** One contract across Web, Kotlin and rules:

- A revision is valid only as an actual finite whole number in `[1, 1e9]`.
  Missing/null/numeric strings (`'10'`)/booleans/fractions/≤0/>1e9/objects are
  invalid → 0 (“no revision”), never coerced.
- Next revision: 1 for invalid/absent; `rev+1` below ceiling; **controlled wrap
  to 1 at exactly 1e9**. Rules allow only that wrap; any other decrease from a
  valid rev is rejected; invalid historical `before.rev` (including >1e9) is
  repairable to 1. No data migration; additive rules change only.
- Web: strict `dayRev`/`nextDayRev` + `MAX_DAY_REV`; all 13 mutation call sites
  use the helpers.
- Kotlin: `normalizeDayRevValue`/`normalizeDayRev`/`nextDayRev`;
  `LenientDayRevSerializer` reads the raw Firestore field value so GitLive's
  coercing decoders cannot accept/truncate strings/fractions and booleans do not
  make the day undecodable; all 13 day-mutation sites use `nextDayRev`.
  Int.MAX/Long.MAX never overflow (invalid → 1).
- Rules: invalid-before repair, ceiling wrap, valid target bound unchanged;
  create still rejects >1e9.
- Verification:
  - Web unit: 2 tests (`registryService.test.js`).
  - Rules: +2 tests; compat +3 checks (malformed numeric string/boolean/above
    ceiling; wrap; repair).
  - **Real mutation emulator tests** (`dayRevMutation.emulator.test.js`, 15
    tests): seed malformed/valid historical rev via owner bypass, then call the
    actual `RegistryService.adjustCounter` transaction; all succeed with
    expected rev/count, including 1e9→1 and 1→2, decrement on `'corrupt'`.
  - **Android instrumentation** (`testS2` 11 malformed/valid cases, `testS3`
    wrap→next): real GitLive decoder + `updateLiveCounter` + real rules; all
    pass (41/41 full suite).
  - Kotlin host: `DayRevTest` covers Int/Long/Short/Byte/Float/Double,
    numeric/boolean strings, composites, Int.MAX/Long.MAX, NaN/Infinity.
- iOS runtime is not a release target (klib compile only); serializer is common.

---

## IR-04 — Regression test correction

**FIXED AND VERIFIED** (`webApp/src/hooks/useRegistry.test.jsx`):

- The old “out-of-order” test released `releases[0]` before `releases[1]`.
  Replaced with genuine reverse completion: coalesced snapshot rev5/count7
  (overlay **8**), release `releases[1]` first → intermediate **8**, release
  `releases[0]` second → **7**, same-rev snapshot → **7** (proves pending ledger
  cleaned), then follow-up decrement → **6**.
- Added **overcount transient** test: decrement during overlay 8 while server 7
  / op1 unresolved; assert optimistic 7, intermediate 6, final 6, no residual on
  later remote change.
- Added **undercount transient** test: stale rev3/count5 after settled rev4
  drops op (underlay 5); decrement pressed then optimistic 4; transaction
  commits rev5/count5; server confirmation converges to 5; no corruption.
- Web unit final: **709/709** across 42 files.

---

## IR-05 — Evidence reconciliation

**FIXED AND VERIFIED**:

| Item | Correction |
|---|---|
| Stale `web-rules-junit.xml` (218) | Regenerated final JUnit XML: **257 tests**, 0 failures/errors/skips (`evidence/web-rules-junit-final.xml`; Phase 2 evidence file replaced with the final 257-test XML). Phase 2 count was 235; Phase 3 adds 22 tests (2 rules, 4 metadata, 15 revision mutation, 1… see matrix; exact files 7). |
| Evidence README claimed no instrumentation JUnit XML | Updated: Gradle JUnit XML + `GATE: PASS` now present (`android-instrumentation-junit.xml`, 41 tests; Phase 2 38-test XML also archived). |
| Coverage report referencing 700 | Corrected to **702** for Phase 2 (final 702-test coverage 72.16/65.75/66.36/75.54); Phase 3 final is 709 tests, 72.18/65.79/66.36/75.57. |
| “Phase 1 statement coverage never decreased” | Corrected: Phase 1 statements **did** dip (71.94→71.77); Phase 2 recovered to 72.16 (Phase 3 72.18). Branch/lines improved at both. |
| “No previously measured file regressed” | Corrected: one previously measured file regressed on branch % only — `smokingCalculator.js` 82.5→82.4 (covered branches 561→571, total 680→693). All other previously measured files stayed level or improved on statements/branches/functions. |
| Functions audit “7 moderate, no fix within range” | Corrected: 7 moderate remain and **`npm audit fix` is available**; not applied (unrelated dependency upgrade; task prohibits unrelated upgrades). Full high/critical gate remains 0. |
| Phase 2 stale `700` in 10/02/README | Corrected in Phase 2 docs and evidence README. |
| Final JUnit XML | Rules+emulator: 257; web unit: 709 (log; coverage clover); Android instrumentation: 41 JUnit XML; Kotlin JUnit XML refreshed. |
