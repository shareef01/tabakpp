# 06 — Dormant Option B / trusted Functions contract review

Independent read-only audit (subagent `optionb-audit`, full report with probes and
line refs in `evidence/subagents/optionb-audit-report.md`). Option B was **not
activated, deployed, or modified** by this audit except for the client-side D4
guard described below. Spark/LEGACY behaviour is unaffected.

## 1. Direct answers

1. **`rev` in the trusted boundary:** none. The callable never adds/bumps/returns
   `rev` on day docs (`functions/index.js:238-258, 422, 435, 480-500`); its result
   is `{canonicalCredit, counts}` (`:558, :565`); ledgers have no `rev`; migration
   never touches it. Rev-aware clients in OPTION_B fall back to the target-count
   heuristic for counters (web reads `result?.rev` from the callable envelope,
   but the actual payload is nested under `.result`; `trustedFinancial.js:68-72`;
   Android hardcodes `committedRev = null`). No dead op today, but L-01's
   dead-op/phantom-overlay class remains reachable for OPTION_B, and migrated
   LEGACY days keep a frozen pre-cutover `rev` while counts change. No automatic
   OPTION_B→LEGACY fallback (one-way rules); only the documented operator
   rollback can restore LEGACY, and rev alone survives it (absent=0) — log shapes
   do not (D9).
2. **Acknowledgement consistency:** only counter ± use `committedRev`. LEGACY
   returns rev; OPTION_B returns none. Close/historical/manual/delete/restore/
   undo do not use rev and route correctly. `endDay` waits on in-flight counters
   on both clients. Tracker edit was not routed (D4).
3. **Idempotency/conflict:** receipts live only in server-only
   `trustedOperations`; mode guard precedes receipt; legacy receipts cannot
   replay/forge; concurrent same op applies once; fingerprints canonical and
   semantic. Weaknesses: `sanitizeCounts` uses `Number(v)` so `"2"` and `2` are
   the same mutation with different fingerprints; zero keys affect fingerprints
   though dropped; `allowUnresolved` is fingerprinted but unused.
4. **Date/rounding parity:** DOM-06 works; QA-03 formulas match web/Kotlin/
   functions. Remaining gaps are malformed stored count coercion, current-day
   config fills (D2), tracker-delete + manual log (D3), 8-vs-25 cap (D12),
   legacy future-dated update/restore (D16), documented §27 open/closed-day
   product divergences.
5. **Silent breakage when enabled:** yes — D1–D8 are silent/partial failures, not
   fail-closed. Web fails every financial write if `VITE_OPTION_B_LEDGER` is off
   on an OPTION_B account; Android Koin route is always on.

## 2. Confirmed defects (all dormant/Option-B-only)

| ID | Sev | Defect | Evidence (file:line) | Phase 2 action |
|---|---|---|---|---|
| **D1** | P1 (activation) | Migration counts an open/unfolded day's `aggregateCredit` as already in lifetime, marks ledger folded; open/current-day credit permanently lost (probe: expected 18, lifetime 10; later `DAY_CLOSE` returns 10) | `financial.js:483-508`; `index.js:702-737, 501-506` | **Not fixed** — activation blocker |
| **D2** | P1 (activation) | Current-day config snapshots persist internal `__fromConfig/__has*` keys; later non-current recompute treats them UNKNOWN → next-day close/edit zeroes/prunes that tracker's credit | `financial.js:162-172, 272-304, 308-332, 367-374`; `index.js:70, 260-294` | **Not fixed** — activation blocker |
| **D3** | P1/P2 (activation) | `TRACKER_DELETE` on an open day drops credit of remaining manual logs for that tracker; close today vs next day differs; folded migrated lifetime can decrease | `index.js:424-459`; `financial.js:272-304` | **Not fixed** — activation blocker |
| **D4** | P2 (regression from Phase 1 DOM-02) | Tracker edit not routed for OPTION_B; DOM-02 day restamp write is denied by `financialLocked`, so editing a stamped open-day tracker fails permission-denied on both clients; no `TRACKER_UPDATE` op | `registryService.js:539-579`; `FirebaseRegistryRepository.kt:1449-1485`; `RegistryViewModel.kt:1167-1190`; `firestore.rules:306-309, 811, 830-834` | **Mitigated**: web `updateProtocol` and Android `updateTracker` skip the day restamp when account is MIGRATING/OPTION_B; config edit now succeeds again (dormant parity). Full `TRACKER_UPDATE` callable remains a pre-activation item. |
| **D5** | P2 (activation) | Deleting last tracker leaves empty open day + deletes ledger; read model reports `MISSING_CANONICAL_LEDGER` forever; reconcile retries `DAY_CLOSE` which rejects `NOTHING_TO_ARCHIVE` | `index.js:430-458, 533-549, 472-474`; `financialReadModel.js:71-75`; `useRegistry.js:680-686, 722-755`; `RegistryViewModel.kt:708-711` | **Not fixed** |
| **D6** | P2 (activation) | Manual-only days (no day doc) never fold; reconcile only sees open day docs; End Day hidden; lifetime misses them after rollover | `index.js:260-294, 469-532`; `useRegistry.js:662, 746-748`; `RegistryViewModel.kt:744-752` | **Not fixed** |
| **D7** | P2 (activation) | `executeFinancialOperation` ignores `profile.deleting`; during `deleteAccountData` fence→recursiveDelete→overwrite window trusted calls can recreate orphan docs | `index.js:136-141, 764-781` | **Not fixed** (documented) |
| **D8** | P2 (activation) | Pre-cutover client-writable `dailyFinancials` / `migratedFromLegacy` trusted by migration; stray/forged ledgers survive cutover; forged marker skips delta | `firestore.rules:864-869`; `index.js:703-737`; `financialReadModel.js:45-63` | **Not fixed** |
| **D9** | P2 (rollback) | Option B log fields outside `validLogEntry` (`createdAt/updatedAt/unresolvedEconomics/restorationMode`) break documented rollback to LEGACY edit/restore; stale ledgers/receipts remain | `index.js:276-292, 315-322, 380-396`; `firestore.rules:507-525`; `docs/migration-and-recovery.md:139-160` | **Not fixed** (rollback runbook caveat) |
| **D10** | P2 latent | No rev in callable; L-01 residual for OPTION_B + frozen legacy rev; envelope nesting means receipt-level rev would be ignored | Q1 above; `findings/lead.md:44-55`; `03_DOMAIN_INVARIANTS.md:128-150` | **Documented** (I10 note); activation decision required |
| **D11** | P3 | `MANUAL_RESTORE` tamper check compares zero-stripped client counts with raw evidence; legacy web logs hold zero keys → `RESTORATION_TAMPERED` | `index.js:366-375`; `validation.js:90-96`; `registryService.js:1406, 1442, 1346` | Not fixed |
| **D12** | P3 | Callable allows 25 trackers/snapshots vs rules/clients 8; hand-crafted path writes docs rules would reject | `validation.js:12-14`; `index.js:230-231`; `firestore.rules:205-229`; `registryService.js:184` | Not fixed |
| **D13** | P3 | Stored counts not validated; `applyDelta` concatenates numeric strings (`"2"+1→"21"`), coercion/NaN | `validation.js:74-88`; `financial.js:346-364, 412-419` | Not fixed |
| **D14** | P3 | `HISTORICAL_DAY_UPDATE` doesn't update day `aggregateCredit`/`rev` | `index.js:400-423`; `registryService.js:1151-1152` | Not fixed |
| **D15** | P3 | Unknown tracker ids accepted on manual create; `allowUnresolved` unused | see report | Not fixed |
| **D16** | P3 | Legacy future-dated logs remain editable/deletable/restorable | see report | Not fixed |
| **D17** | P3 | No emulator test for DOM-06; functions tests don't consume `moneyRounding` fixtures | see report | Not fixed |

## 3. Disproven / checked

- No current dead op from missing rev; callable top-level day/ledger shapes are
  rule-valid (only D2 internal fields and D12 count exceed).
- No automatic OPTION_B→LEGACY path; old clients cannot write locked accounts.
- Receipt namespaces/forgery/replay/concurrency sound.
- Concurrent migration/resume/rollback refusal sound.
- DOM-06 fixed for `MANUAL_CREATE`; QA-03 rounding matches across platforms.
- All financial mutations except tracker edit are routed; locked-profile deletion/
  tombstone defence holds; rules fail-closed on post-wipe writes.

## 4. Why this does not break the current Spark/LEGACY release

- Option B requires: Blaze (Functions deployment), an operator setting
  `financialMode` server-side (clients cannot set it; rules make it one-way),
  the web build flag `VITE_OPTION_B_LEDGER=1`, and a migration/cutover. None of
  that exists on Spark/production, and this audit did not deploy or enable it.
- Current LEGACY accounts never enter the callable or ledger paths; the only
  shared code touched is the D4 guard, which leaves LEGACY behaviour unchanged
  (`financialMode` LEGACY/null → restamp still happens).
- However, these are **real P1/P2 defects in dormant code** and must be treated
  as **Option B activation blockers**, not dismissed as environment issues.
  D1–D3 alone make Option B unsafe to activate.

## 5. Pre-activation checklist (must all be closed before enabling)

P0/pre-activation: fix D1 migration open-day accounting + dry-run warning/tests;
fix D2 persisted `__fromConfig` snapshots + cross-day tests; fix D3
tracker-delete/manual-log; add `TRACKER_UPDATE` callable and route tracker edits
on both clients (D4 full fix); settle empty-day policy D5; define manual-only
folding D6; add `deleting` guard to callable/migration D7; migration ledger
hygiene/deny client ledger writes D8; rollback runbook + log-shape cleanup D9;
deploy Functions + CSP + web with `VITE_OPTION_B_LEDGER=1` before cutover
(preflight check).

P1: rev contract decision (bump+return top-level, or document heuristic + Option B
concurrency tests) D10 + update I10; align 8-tracker cap D12; validate stored
counts/no coercion D13; update day `aggregateCredit`/rev on history edit D14;
normalize evidence counts in restore tamper check D11.

P2: unknown-tracker/`allowUnresolved`/legacy-future-date cleanup D15/D16; add
emulator cases (DOM-06, open-day migration, tracker-delete+log, next-day close,
empty day, deleting race, stray ledger, rollback, >8 trackers) D17; add client
Option B routing tests; product sign-off on §27/Blaze.

## 6. Test gaps

Migration tests all use closed/folded days and never assert fold flags; emulator
operations run same-day (D2 never crosses rollover); no test deletes a tracker
while its manual log remains; DOM-02 tests are LEGACY-only; Option B
`updateTracker`/empty-day read model/manual-only lifetime/rollback have no
coverage; `registryService.emulator.test.js` only checks flag-on fail-closed for
counter/manual, not successful routing.
