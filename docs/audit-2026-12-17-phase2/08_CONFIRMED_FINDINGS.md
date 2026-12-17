# 08 — Confirmed findings (Phase 2 adversarial review)

Base `f83c11a` → Phase 1 `3126a49` → Phase 2 working tree. Evidence statuses use
the Phase 2 vocabulary: CONFIRMED, HYPOTHESIS, DISPROVEN, FIXED AND VERIFIED,
FIXED BUT NOT VERIFIED, BLOCKED, ACCEPTED RESIDUAL RISK. "Platform" and file
lines refer to the tree in which the defect was found; Phase 2 fixes are in the
working tree/commits described in 09.

Severity is for the path on which the defect is reachable. Option B findings are
**dormant** on Spark/LEGACY (reachable only if Option B is activated with Blaze +
deployed Functions + operator-set `financialMode`); they are classified P1/P2 as
**activation blockers** in 06.

## A. Active (Spark / LEGACY) findings

### P2-01 — P1 — Revision reset from released Android v1.0.6/v1.0.7 leaves optimistic ops stuck (Phase 1 defect)

- **Evidence status:** CONFIRMED → **FIXED AND VERIFIED**.
- **Platforms:** Web `useRegistry.js`, Android `RegistryViewModel.kt`; triggered
  by released Android v1.0.6/v1.0.7 full-replace writes.
- **Location (Phase 1):** `useRegistry.js` listener reconcile / `purgeAcknowledgedOrCanceledOps`
  / `increment`/`decrement`; `RegistryViewModel.kt` equivalents; `firestore.rules`
  rev allowance (allows removal).
- **Root cause:** Phase 1 assumed old clients never full-replace a day. Released
  v1.0.6/v1.0.7 Android use unconditional `set(dayRef, day.copy(...))` with a
  `DayDocument` that has no `rev` (evidence: released write shapes). Such a write
  removes `rev`; a current client re-initializes `rev=1`, so a pending op with
  `committedRev=11` never sees `snapshotRev >= 11`. Count heuristic in purge
  sometimes masked/sometimes preserved the dead op; reset/ABA/stale-snapshot
  variants were unhandled.
- **Reproduction:** emulator/raw legacy full replace after current commit; unit
  tests (`Phase 2 — revision resets…` web ×7, Kotlin VM ×4); compat rules tests
  with exact v1.0.6/v1.0.7 payloads.
- **Expected:** overlay returns to server state after a legacy overwrite; no
  permanent stale delta; new-epoch writes ack normally.
- **Observed (before fix):** committed op never acknowledged; overlay stayed
  server+delta; decrements could be blocked/duplicated; ABA/rev reuse unhandled.
- **User/data impact:** display/guard wrong after mixed-version use; server data
  legacy-LWW (no server corruption). User could see wrong count until reload.
- **Remediation:** bounded reset-tolerant acknowledgement (I10′ in 02): settled
  op + snapshot `rev < committedRev` → drop; reset observed while in flight ⇒
  ack on settlement; otherwise grace `1500 ms`; versioned ops excluded from
  target heuristic/pairing; cache-only snapshots ignored (web); timers/jobs
  cleaned; rules malformed-before-rev repair (P2-02).
- **Regression tests:** web hook 7, Kotlin VM 4, rules/emulator compat 17,
  existing L-01 tests, instrumentation testO + full 38/38. **Fail-before:** the
  new reset/D4 web tests run against Phase 1 code (`3126a49`) fail 5/9
  (`evidence/pre-fix-regressions/`).
- **Compatibility:** retains v1.0.6/v1.0.7 writes (rules allow removal); v1.0.8+
  and current clients unaffected; rev reuse safe by bounded drop/ack.
- **Remaining risk:** up to 1.5 s transient under/over-count in race; no server
  monotonic guarantee while v1.0.6/v1.0.7 write; Option B still unversioned.

### P2-02 — P2 — Malformed historical `rev` causes rules evaluation error, permanently blocking updates

- **Evidence status:** CONFIRMED → **FIXED AND VERIFIED**.
- **Platforms:** Firestore rules; web/Kotlin clients affected by blocked updates.
- **Location:** `firestore.rules` `validDayUpdate` rev condition (Phase 1).
- **Root cause:** `d.rev > before.rev` evaluated for non-numeric `before.rev`
  (string/object) → rules type error / evaluation error; every update denied.
- **Reproduction:** compat tests seed `rev` as `'not-a-number'`, `1.5`, `0`,
  `-7`, `{n:1}`, `null`, then current-client update with `rev:1`; base rules
  produced evaluation error / deny.
- **Expected:** malformed historical value repairable by a current client;
  legacy field updates unchanged allowed.
- **Observed before fix:** evaluation error at `validDayUpdate`; day unupdatable.
- **Impact:** only owner data, only malformed historical rev (not written by any
  released client; possible via manual/raw data or future corruption); would
  block all day edits for that date.
- **Remediation:** treat missing/null/non-whole/non-positive previous rev as 0;
  present changed value must be whole 1..1e9 and strictly increase.
- **Tests:** compat rules tests (6 malformed variants + legacy field update).
  **Fail-before:** the malformed-rev test against Phase 1 rules returns
  `PERMISSION_DENIED` (rules evaluation error) in
  `evidence/pre-fix-regressions/rules-malformed-rev-on-phase1-rules.log`.
- **Compatibility:** old clients with valid/no rev unaffected; removal/null
  still allowed; legacy field updates still skip rev validation.
- **Remaining risk:** Kotlin typed decode still refuses a malformed-rev day
  (safe refusal; web can repair).

### P2-03 — P2 — Rules rollback to v1.0.24 is unsafe for rev-bearing documents

- **Evidence status:** CONFIRMED → **mitigated by runbook; recovery tested**
  (`03`); not a code fix — restoring old rules remains unsafe.
- **Platforms:** deployment/rules.
- **Location:** v1.0.24 `firestore.rules` (`shared-tests/rules/firestore.rules.v1.0.24`)
  `validDayUpdate` allowlist lacks `rev`.
- **Root cause:** strict field allowlist; merged update result contains `rev`
  for field-level updates, so old rules deny legacy v1.0.8+ and new writes; only
  v1.0.6/v1.0.7 full replace (rev removed) succeeds.
- **Reproduction:** `firestore.compat.rules.test.js` rows 3/4/16; 17/17 pass.
- **Expected:** documented rollback sequence must not silently break clients.
- **Observed:** restoring old rules breaks day updates on any rev-bearing doc;
  some denials surface as 1000-expression budget errors.
- **Impact:** if operators restored old rules, all current/legacy-v1.0.8+ day
  edits for rev-bearing days fail; no unauthorized access created.
- **Remediation:** forward-only rules (updated rules are a superset for old
  clients); flush clients + scrub `rev` via allowed owner/admin before any old
  rules restore; verify zero rev docs; keep updated rules copy for rollback.
- **Tests:** compat rows 3/4/16; scrub via `deleteField` tested under updated
  rules; old rules accept rev-less after scrub.
- **Compatibility:** rollback sequence in 03; `rev` removal via legacy full
  replace remains allowed (needed for v1.0.6/7).
- **Remaining risk:** operators must follow runbook; old rules cannot be safely
  rolled back once rev docs exist.

### P2-04 — P2 — Android legacy persistent Firestore cache is not erased on upgrade

- **Evidence status:** CONFIRMED → **FIXED AND VERIFIED (unit + on-device
  synthetic upgrade test)**; real old-APK upgrade **FIXED BUT NOT VERIFIED** in
  this environment.
- **Platforms:** Android (v1.0.24 and earlier → Phase 1/2 builds).
- **Location:** `Koin.kt:31` (Phase 1 prevention only); SDK
  `SQLitePersistence.databaseName`/`clearPersistence`; `TabakApp.kt`.
- **Root cause:** `persistenceEnabled=false` selects memory persistence but
  never deletes pre-existing `firestore.<app>.<project>.<db>` (+ sidecars) under
  `<dataDir>/databases/`; old sign-out/deletion cannot clear unused files.
- **Reproduction:** bytecode inspection; on-device test creates real
  `firestore.*` files + sidecars and a decoy DB, invokes cleanup, asserts legacy
  files deleted and decoy kept; 5 host tests + 1 instrumentation test.
- **Expected:** upgrade from a persistent-cache build leaves no legacy account
  history on disk; unrelated files untouched; future writes memory-only.
- **Observed before fix:** legacy cache files persist after upgrade/sign-out/
  deletion; logical local-erasure claim weakened.
- **Impact:** privacy/erasure (local app-private storage; device encryption still
  applies); no cross-user/sandbox exposure.
- **Remediation:** `LegacyFirestoreCacheCleanup` at `TabakApp.onCreate` after
  Firebase init and before Koin; sweep all `firestore.*` + `-journal/-wal/-shm`
  under databases dir + SDK list; secondary `clearPersistence()`; one count log;
  best-effort; Koin prevention unchanged.
- **Tests:** host 5 (selection/mechanism/ordering), instrumentation 1 (real
  files), production guards still pass; full Kotlin suite.
- **Compatibility:** old debug/QA/project caches swept; unrelated DB/prefs left;
  fresh install no-op; staging package separate data dir unaffected.
- **Remaining risk:** logical deletion not secure erase; real old-APK upgrade not
  executed locally; deletion failure retried next launch.

### P2-05 — P2 (dormant regression) — Phase 1 DOM-02 broke tracker edit under OPTION_B lock

- **Evidence status:** CONFIRMED (Option B dormant path) → **FIXED AND VERIFIED**
  (web hook ×2 + Kotlin VM ×1 tests); full Option B `TRACKER_UPDATE` remains an
  activation blocker (D4 in 06).
- **Platforms:** Web `useRegistry.js`/`registryService.js`; Android
  `RegistryViewModel.kt`/`FirebaseRegistryRepository.kt`.
- **Root cause:** Phase 1 made tracker edit a config+day transaction (DOM-02);
  locked MIGRATING/OPTION_B accounts are denied any `days` write by rules, so
  the whole edit transaction fails. Before DOM-02 the config edit succeeded.
- **Reproduction:** Option B profile mode + stamped open-day tracker; edit
  tracker; day write denied → permission error (dormant; VITE_OPTION_B_LEDGER /
  financialMode required).
- **Expected:** config edit succeeds; no direct day write while locked.
- **Remediation:** web hook skips trackingDate when `financialMode`
  MIGRATING/OPTION_B; Android `updateTracker` skips restamp when
  `financialLocked(uid)`; LEGACY path unchanged.
- **Tests:** web 2 (OPTION_B → `null`; LEGACY → today), Kotlin 1 (OPTION_B →
  `null`), existing LEGACY tests (`updateTracker_passesCurrentTrackingDate…`).
- **Remaining risk:** no trusted `TRACKER_UPDATE`; open-day snapshot stays stale
  until next Option B callable recompute; activation blocker D4.

### P2-06 — P2 (verification) — Phase 1 Android instrumentation misdiagnosis

- **Evidence status:** CONFIRMED (reporting/verification defect) → **FIXED AND
  VERIFIED** (38/38 instrumentation, 38 tests, 59.4 s; see 07).
- **Root cause:** audit harness started emulators with Functions-integration
  project ID `demo-takabpp-test` while the Android lane uses `demo-tabakpp-test`;
  Functions emulator returned 404/NOT_FOUND; Firestore emulator tolerated the
  mismatch with a warning. Phase 1 then described it as device→Functions
  connectivity and left testL/M "must be confirmed in CI".
- **Impact:** two valid tests were reported failed/unverified; a real harness
  misconfiguration was misclassified as environment limitation.
- **Remediation:** corrected project/harness; rebuilt APKs; full 38/38 pass;
  report corrected (07; Phase 1 docs amended). Dual demo IDs remain a P3 tooling
  footgun (`13_RESIDUAL_RISKS`).
- **Tests:** `evidence/android-instrumentation-adb.txt` (`OK (38 tests)`),
  `project-mismatch-repro.txt`, proxy/emulator logs.

### P2-07 — P3 — Coverage baseline misstated; no coverage regression

- **Evidence status:** CONFIRMED → **FIXED (documentation)**.
- **Detail:** Phase 1 compared against an unverified 72.73/66.24 baseline. Base
  `f83c11a` measured 71.94% stmts / 65.25% branch / 68.76% funcs / 74.85% lines;
  Phase 2 is 72.16/65.75/66.36/75.54. Function-coverage aggregate fell because
  `App.jsx`/`useMediaQuery.js` entered the measured set (38→40 files); every
  previously measured file improved. See 11.

### P2-08 — P3 — Two near-identical demo project IDs (tooling footgun)

- **Evidence status:** CONFIRMED; **ACCEPTED RESIDUAL RISK** (CI unchanged to
  avoid churn; documented).
- **Detail:** Android lane uses `demo-tabakpp-test`; Functions-integration
  script/`ci.yml` uses `demo-takabpp-test`; migration allowlist permits both.
  Each lane is internally consistent; mixing them yields Functions 404 and
  Firestore-only success. Recommendation: unify IDs and/or preflight check.

### P2-09 — P3 — Grace-window transients after legacy reset/stale snapshot

- **Evidence status:** ACCEPTED residual risk (design trade-off).
- **Detail:** a settled op may be dropped before its confirming snapshot
  (brief undercount), or retained up to 1500 ms when a legacy full replace
  already included it (brief overcount). No data loss; no permanent wrong
  state; bounded by grace/snapshot. Tests pin the convergence.

### P2-10 — P3 — Kotlin does not order `rev` on `fromCache` metadata

- **Evidence status:** ACCEPTED residual risk (low: Android persistence disabled,
  memory cache only). Web ignores `fromCache` for rev bookkeeping.
- **Detail:** a cached snapshot on Android could prematurely/delayed-ack an op;
  bounded by the same grace/reset rules; no persistent cache to be stale after
  upgrade cleanup.

### P2-11 — P3 — Kotlin typed decode refuses malformed `rev` day

- **Evidence status:** ACCEPTED residual risk / improvement.
- **Detail:** web repairs malformed `rev`; Kotlin `DayDocument.rev: Int?` decode
  fails → day is treated as undecodable and writes refuse safely (no overwrite,
  F-03 behavior). Not produced by any released client. A lenient serializer
  would allow repair; not required for current data.

## B. Dormant Option B / trusted Functions findings (activation blockers)

Full evidence and line references: `06_OPTION_B_CONTRACT.md` and
`evidence/subagents/optionb-audit-report.md`. None is reachable on Spark/LEGACY;
this audit did not activate/deploy Option B.

| ID | Sev | Status | Summary |
|---|---|---|---|
| OB-1 (D1) | P1 | CONFIRMED — not fixed | Migration counts open/unfolded day credit in lifetime then drops current-day credit (probe: expected 18, got 10). |
| OB-2 (D2) | P1 | CONFIRMED — not fixed | Persisted `__fromConfig/__has*` keys make later non-current recompute treat current-day snapshots UNKNOWN → credit zeroed/pruned. |
| OB-3 (D3) | P1/P2 | CONFIRMED — not fixed | `TRACKER_DELETE` on an open day drops remaining manual-log credit; close today vs next day differs. |
| OB-4 (D4) | P2 | CONFIRMED — **client guard fixed & verified**; full fix open | Tracker edit under financial lock; day restamp now skipped for locked accounts; no `TRACKER_UPDATE` callable yet. |
| OB-5 (D5) | P2 | CONFIRMED — not fixed | Deleting last tracker leaves empty open day + missing ledger state; reconcile cannot close it. |
| OB-6 (D6) | P2 | CONFIRMED — not fixed | Manual-only days never fold into lifetime after rollover. |
| OB-7 (D7) | P2 | CONFIRMED — not fixed | Callable ignores `profile.deleting`; deletion race can recreate orphan docs. |
| OB-8 (D8) | P2 | CONFIRMED — not fixed | Migration trusts pre-cutover client-writable ledger / `migratedFromLegacy` markers. |
| OB-9 (D9) | P2 | CONFIRMED — not fixed | Option B log fields outside `validLogEntry` break documented rollback to LEGACY. |
| OB-10 (D10) | P2 latent | CONFIRMED — documented | No `rev` in callable/ledger; OPTION_B counters use heuristic; frozen legacy rev; envelope nesting. |
| OB-11..17 (D11–D17) | P3 | CONFIRMED — not fixed | Restore tamper with zero keys; 8-vs-25 cap; stored-count coercion; historical day aggregate/rev; unknown tracker/`allowUnresolved`; legacy future dates; test gaps. |

## C. Disproven / not reproduced

- **"Firestore rules allow cross-user access after Phase 1"** — no evidence; 142
  rules tests + 17 compat tests pass; owner gating unchanged.
- **"Phase 1 rev contract breaks old clients on normal field updates"** — false
  for v1.0.8–v1.0.24 (field updates preserve rev) and old rules/updated rules
  tested; only old *rules* rollback breaks them (P2-03).
- **"testL/testM are flaky/environment-only"** — no; deterministic project-ID
  mismatch, pass 38/38 with correct harness (P2-06).
- **"Coverage really dropped"** — no; baseline was misstated (P2-07).
- **"Previous audit's DOM-03 claim"** — already refuted in Phase 1; not re-opened.
- **"Phase 1 fixes introduced active-path regressions other than P2-01/P2-02"** —
  reaudit of L-02, L-03, QA-01..04, DOM-01/02/06/07, SEC-01, rounding,
  dependencies found no additional active-path defect; see 10 and 13.
