# 01 — Challenge to the previous audit (2026-12-17 Phase 1)

Phase 2 was instructed not to assume Phase 1's findings, fixes or conclusions.
Every significant Phase 1 remediation was challenged against source, released
client versions, rules and executable tests. This file records what was
**disproven**, what was **incomplete**, what **held up**, and what was corrected
in the Phase 1 reports.

## 1. Challenges that succeeded (previous report wrong or incomplete)

| # | Phase 1 claim | Challenge result | Phase 2 correction |
|---|---|---|---|
| C1 | "Old clients never send `rev` and update other fields in place, so it stays untouched" (`findings/lead.md`, 03 I10) | **False** for released Android v1.0.6/v1.0.7: unconditional `set(dayRef, day.copy(...))` on existing days; no `rev` field; drops it. | P2-01: rev reset reachable; reset-tolerant acknowledgement implemented (02). |
| C2 | "Versioned ops are acknowledged only by `rev >= committedRev`; count heuristic only for unversioned" | **Incomplete**: `purgeAcknowledgedOrCanceledOps` still acked versioned ops by target count; reset/unseen-rev/ABA paths left ops stuck. | P2-01: versioned ops excluded from heuristic; bounded grace; reset observed; tests. |
| C3 | "Android instrumentation 35/37; two pre-existing callable tests failed for device→Functions-emulator connectivity; unchanged code; must be confirmed in CI" | **Wrong root cause.** Audit harness started emulators under the Functions-lane project ID `demo-takabpp-test` while the Android lane uses `demo-tabakpp-test`. Functions returned 404/NOT_FOUND; Firestore tolerated the mismatch with a warning. | P2-06 / 07: corrected harness; **38/38 instrumentation pass**, including testL/testM. |
| C4 | "Phase 1 fixed Android cache privacy (SEC-01)" | **Partial**: disabling persistence prevents new SQLite writes but does not erase existing v1.0.24 `firestore.*` cache files. | P2-04: startup cleanup added; host + instrumentation tests; real old-APK upgrade still a device/CI check. |
| C5 | "Rules rollback: roll back clients first, then rules" | **Unsafe** as stated: old v1.0.24 rules reject field updates on rev-bearing docs (legacy v1.0.8+ and current clients) and reject current writes; only old v1.0.6/v1.0.7 full-replace succeeds. | P2-03 / 03: forward-only rules; tested scrub-then-revert recovery; rollback sequence in 12. |
| C6 | "Rules `rev` validation handles malformed/historical data" | **False** for malformed `before.rev`: `d.rev > before.rev` caused rules evaluation error and permanently blocked updates. | P2-02: treat invalid previous as 0 (repair); 6 malformed cases tested. |
| C7 | "Coverage fell 72.73→71.77% stmts / 66.24→65.37% branch due to defensive branches" | **Baseline wrong.** Base `f83c11a` measured **71.94 / 65.25 / 68.76 funcs / 74.85 lines**. Phase 2 is **72.04 / 65.58 / 66.11 / 75.40**; function aggregate fell because `App.jsx`/`useMediaQuery.js` entered coverage (38→40 files). | P2-07 / 11: reconciled with raw logs/clover. |
| C8 | "Android release build / iOS compile not re-run; prior baseline passed" | Must be executed, not assumed. | Phase 2 executed `:androidApp:assembleRelease` **BUILD SUCCESSFUL** (unsigned 4.13 MB) and iOS klib compile (see 10). |
| C9 | "Phase 1 fixes introduced no secondary regressions" | **False** in dormant Option B path: DOM-02 day restamp made tracker edit fail under financial lock. | P2-05: locked-account restamp guard (web+Android) + tests; full Option B `TRACKER_UPDATE` remains activation blocker (06). |
| C10 | "Option B consistency covered; dormant code compatible" | **Incomplete**: callable still has no `rev`; web reads `result?.rev` from wrong nesting level; OPTION_B keeps count heuristic; plus P1/P2 dormant defects D1–D10. | 06: documented as activation blockers; not deployed; D4 guard only. |
| C11 | "Source-code inspection scope: 135 direct files; all tracked files listed" | Phase 1's manifest was conservative but several claims (old-client shapes, iOS/release, instrumentation) were not backed by execution. Phase 2 adds released-tag extraction and executable matrices. | `02_FILE_COVERAGE_MANIFEST.md` of Phase 1 retained; Phase 2 evidence lists new inspection (`03`, `04`, `06`, `07`). |
| C12 | "Raw evidence packaged" | Phase 1 evidence directory was empty; reports had narrative outputs only. | Phase 2 `evidence/` contains raw logs, JUnit XML, clover XML, emulator/proxy logs, test output, environment, git state, diff. |

## 2. Challenges that did not overturn Phase 1

| Challenge | Result |
|---|---|
| Are rules ownership/authorization weakened by `rev`? | No. Only rev allowlist/validation changed; 142 existing rules tests + 17 compat tests pass; no cross-user path. |
| Did L-02 (tombstone bootstraps), L-03 (endDay wait), QA-01 (timezone), QA-02 (account switching), QA-03 (rounding), QA-04/SEC-03 (export), DOM-01 (recovery), DOM-02 (open-day restamp), DOM-06 (future manual), DOM-07 (Android restore), SEC-01 (new persistence), DEP-01 regress? | Reviewed and re-tested; no new active-path defect found. DOM-02 introduced only the dormant locked-account edge (C9). |
| Is `rev` still needed given reset handling? | Yes: it gives exact ordering for current-client concurrent/coalesced writes and prevents the L-01 dead-op class without relying on counts; reset handling is a bounded fallback for legacy overwrites. |
| Does the 1.5 s grace cause permanent wrong counts? | No: server snapshot is authoritative; tests cover convergence; only bounded transients. |
| Is `DOM-03` really a false positive? | Not re-opened; Phase 1 lease-fence assertions remain in emulator tests; no contrary evidence found. |
| Does Android cache cleanup break auth/preferences or other DBs? | Predicate only matches `firestore.<app>.<project>.<db>` (+ sidecars) in databases dir; decoy test passes; auth prefs/other DBs untouched. |
| Was Phase 1's "testL/testM pre-existing tests" assumption right? | Tests existed at v1.0.23/v1.0.24; they pass on corrected harness; no code fix was needed. |
| Is the repo's `demo-takabpp-test` vs `demo-tabakpp-test` a bug that must be fixed? | Each CI lane is internally consistent; it is a documented tooling footgun (P2-08), not a production defect. Unifying is recommended; not changed to avoid CI churn. |

## 3. Documentation corrections applied to Phase 1 files

- `docs/audit-2026-12-17/08_VERIFICATION_REPORT.md`: instrumentation section
  replaced with corrected 38/38 result and root cause; coverage reconciliation;
  release/iOS results updated; evidence pointer to Phase 2.
- `docs/audit-2026-12-17/README.md`: findings table (L-01 note), verification
  summary, verdict updated to include Phase 2 results and Option B blockers.
- `docs/audit-2026-12-17/10_RESIDUAL_RISK_REGISTER.md`: R18 corrected
  (misdiagnosis, 38/38 pass); new residual entries for reset transients, dual
  demo IDs, old-APK upgrade check, Option B activation blockers.
- `docs/audit-2026-12-17/03_DOMAIN_INVARIANTS.md`: I10 revised for reset/grace
  contract and malformed-rev rule; legacy write-shape note corrected.
- `docs/audit-2026-12-17/01_BASELINE.md`: baseline coverage numbers clarified
  (measured base 71.94/65.25).
- `docs/audit-2026-12-17/04_FINDING_REGISTRY.md`, `07_MIGRATION_COMPATIBILITY.md`:
  cross-reference Phase 2 corrections for L-01, L-02, rollback.
- `docs/audit-2026-12-17/findings/lead.md`: historical pre-fix evidence retained
  as-is; a Phase 2 banner points to corrections (do not rewrite contemporaneous
  evidence).

Newly verified facts vs previous assumptions are marked in the Phase 2 documents
with their evidence path; nothing above is based only on a narrative summary.
