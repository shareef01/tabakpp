# tabak++ — engineering, security and product audit, 2026-12-17 (v1.0.24 → audit branch)

Base: `main` @ `f83c11a26c2aa2212b8588f1ba9993e6d7b2d3a6` (merge of PR #209, release `v1.0.24`).
Audit branch: `audit/2026-12-17` (local only). Phase 2 corrections are marked and detailed in `../audit-2026-12-17-phase2/`.
> **Phase 2 audit (2026-12-17, second pass) corrections:** this report was challenged by an independent Phase 2 review. The Android instrumentation result was a harness project-ID misconfiguration (corrected run: **38/38 pass**); the coverage baseline was misstated (measured base 71.94% stmts / 65.25% branch; Phase 2 72.04% / 65.58%); rules rollback to v1.0.24 is unsafe for rev-bearing docs; released Android v1.0.6/v1.0.7 full-replace resets `rev` (reset-tolerant handling added); legacy Android cache files are now erased on upgrade; release build and iOS compile were executed and pass; dormant Option B has unresolved P1/P2 activation blockers. See `../audit-2026-12-17-phase2/` (especially `01_PREVIOUS_AUDIT_CHALLENGE.md`, `07_INSTRUMENTATION_ROOT_CAUSE.md`, `11_COVERAGE_ANALYSIS.md`, `14_FINAL_RELEASE_VERDICT.md`).
 **Nothing was pushed, tagged, released, deployed or
migrated.** Production was not touched; no paid services or App Check were enabled.
Previous audits: [2026-12-08](../audit-2026-12-08/README.md),
[2026-11-25](../audit-2026-11-25.md), [2026-11-12 master](../audit-2026-11-12/TABAKPP_MASTER_AUDIT.md),
[2026-10-26](../audit-2026-10-26.md), [product audit](../audits/PRODUCT_AUDIT.md).

## 1. Executive summary

The repository was already in strong shape: the rules are default-deny and owner-scoped, the
domain maths is hand-mirrored with shared fixtures, and every base suite passed. This audit
re-verified the prior conclusions and still found **real, reproducible defects in the most
sensitive areas**, then fixed them with regression tests:

- **P1 — optimistic counter overlay** (web + Android): the target-count acknowledgement
  heuristic left the on-screen count permanently wrong after concurrent opposite-direction writes
  or coalesced snapshots (4/4 scenarios reproduced). Fixed with a monotonic day write revision
  (`rev`) contract across rules, web and Kotlin; the transaction returns the committed rev and an
  op is acknowledged only when the listener snapshot is at or after it. On-device instrumentation
  then caught that old Kotlin `DayDocument` models serialize `rev: null` and old clients may
  full-replace days without `rev`; rules now treat null/removed `rev` as "no revision" so old
  clients remain writable while a present value must still strictly increase.
- **P2 — account-switch UI leakage** (web): a History edit overlay opened by account A stayed
  open for account B and could save A's record into B's account. Fixed by keying the session tree
  by uid, resetting account-scoped state, owner-tagging edit targets and clearing delete errors.
- **P2 — web `endDay` race**: closing a day did not wait for in-flight counter writes, so a tap
  followed by "End day" could fail with "Nothing to archive yet." or fold a partial day. Fixed to
  match Android's serialisation.
- **P2 — tombstone bootstrap noise** (web + Android): after a wipe whose Auth deletion failed, the
  recovery sign-in attempted rules-denied migration/backfill writes and showed a misleading
  "Could not prepare your profile" error. Fixed: migrations/backfill no-op on a tombstoned profile.
- **P2 — analytics honesty**: "Est. Recovered" ignored all `days/{date}` history and revalued
  legacy history from live targets; fixed to project day docs and use each day's stamped targets.
- **P2 — mid-day tracker edits**: editing a tracker then closing the open day without another tap
  folded the pre-edit snapshot (dashboard ≠ Insights ≠ lifetime). Fixed: an online edit restamps
  the open day's snapshot and credit transactionally; closed days stay frozen.
- **P2/P3 — time-zone split** (latent, Option B): web derived mutation dates from the device zone
  while the server/Android use the stored profile zone. Fixed to one precedence everywhere.
- **P3 — Android local erasure**: Firestore's default persistent SQLite cache survived
  deletion/sign-out (clearPersistence cannot run on a live client; the error was swallowed). Fixed
  with an in-memory cache (web parity) and a source guard.
- **P3 — rounding at magnitude**, **export parity** (`profile.timeZone`, `rev`), **input
  coercion**, **web error-mapping parity**, **trusted future-dated manual entries**, **Android
  malformed restore**, **PWA browser discovery**, **one moderate prod advisory**: fixed.
- **Refuted**: the reported `smokingUnits` migration overwrite race is unreachable under the
  deployed rules — the 120 s lease denies every other writer; new emulator assertions prove it.
- **Deferred (P3, recorded)**: Android export consistency check, dormant client Option-B dry-run
  divergence, minor CSV/JSON serialization edges, LEGACY retry idempotency, BOM/NBSP CSV hardening.

Verdict: **improved and verified, but not claimed production-ready or secure**. The accepted
Spark residual (owner self-forgery, no App Check), the unmeasured on-device Android run (AVD
crashed in this environment), and the deferred P3 items remain (see `10_RESIDUAL_RISK_REGISTER.md`).

## 2. Independent evidence and process

- Seven specialist agents were spawned; a **provider account-quota failure (HTTP 402)** killed all
  seven mid-investigation before any report was written. The work was recovered by the lead and a
  second wave of three independent read-only specialists:
  - `findings/security.md` (`sec-audit`, task-1) — A01–A05/A23/A26/A28/A29, SEC-01…04.
  - `findings/integrity.md` (`domain-audit`, task-2) — domain parity, DOM-01…09, 15 invariants.
  - `findings/qa.md` (`qa-audit`, task-7) — test-gap audit, QA-01…04, verification plan.
  - `findings/lead.md` — L-01/L-02/L-03 reproduced by the lead before fixes.
- Each specialist verified findings against base `f83c11a` via `git show` (the tree was being
  modified concurrently). The lead reproduced L-01/L-02/L-03 and the QA/domain probes before
  changing code, and re-ran the full verification plan afterwards.
- Coverage limits are stated honestly in `02_FILE_COVERAGE_MANIFEST.md`; parts of the Android
  Compose UI, historical docs and binary assets were covered by suites/prior audits rather than
  re-read line-by-line. No adversarial payload was run against production; all runtime tests used
  the Firestore/Auth/Functions emulators and synthetic accounts.

## 3. Baseline (before any change)

Full detail in `01_BASELINE.md`. Summary: clean `main` @ `f83c11a`; web lint 0; web unit 650/650;
contract 83/83; rules+emulator 205/205; functions unit 76/76 and emulator integration 30/30;
production audit 1 moderate (`protobufjs`); build OK (45 precache / 2287.07 KiB); Kotlin/Android
JVM baseline recorded (host-test results are the authoritative counts — see `08_VERIFICATION_REPORT.md`).

## 4. Findings and dispositions

Full registry: `04_FINDING_REGISTRY.md` (IDs, severity, class, base locations, fixes, tests,
A01–A32 dispositions). Highlights:

| ID | Sev | Finding | Status |
|---|---|---|---|
| L-01 | P1 | Counter overlay mis-acknowledges (concurrent/coalesced) | **Fixed** (`rev` contract, rules+web+Kotlin, 17 new tests; `rev: null`/old full-replace compat added after instrumentation) |
| L-02 | P2 | Tombstoned profile triggers denied migrations/backfill | **Fixed** (web+Kotlin+emulator+instrumentation tests) |
| L-03 | P2 | Web `endDay` races in-flight counter writes | **Fixed** (hook test) |
| QA-01 | P2/P3 | Device-TZ vs stored-TZ split in web trusted route | **Fixed** (hook + route tests) |
| QA-02/SEC-02 | P2 | App modal state survives account switch | **Fixed** (AppShell key + resets + owner guard + App tests) |
| QA-03 | P3 | Half-cent ties misround at magnitude | **Fixed** (JS/Kotlin/Functions + fixtures) |
| QA-04/SEC-03 | P3 | Web export omits `profile.timeZone` | **Fixed** (+ `rev` parity) |
| DOM-01 | P2 | Recovery estimate ignores day docs / revalues history | **Fixed** (JS/Kotlin + fixtures) |
| DOM-02 | P2 | Mid-day edit + close folds pre-edit snapshot | **Fixed** (restamp on edit, web+Kotlin+tests) |
| DOM-03 | claimed P2 | `smokingUnits` migration overwrite race | **False positive** (rules lease fences writers; emulator proof) |
| DOM-06 | P3 latent | Trusted manual entry accepted future dates | **Fixed** (`requireBackfillDate`) |
| DOM-07 | P3 | Android restore filters malformed counts vs web rejects | **Fixed** (`validateCounts`) |
| SEC-01 | P3 | Android persistent cache survived deletion/sign-out | **Fixed** (in-memory cache + guard) |
| DEP-01 | P3 | `protobufjs ≤7.6.5` moderate prod advisory | **Fixed** (lockfile 7.6.6; audit prod 0) |
| OPS-01 | P3 | `test-pwa` browser discovery missed Linux Playwright cache | **Fixed** |
| CNT-01/ERR-01 | P3 | `validateCounts` numeric coercion; error-mapping parity | **Fixed** |
| SEC-04/DOM-05, DOM-04, DOM-08, DOM-09, QA-O1 | P3/Info | Android export consistency; dormant dry-run parity; serialization edges; LEGACY retry; CSV Unicode | **Deferred/accepted** (residual register) |

No P0 was found. Every confirmed P1/P2 was fixed with a failing-before/passing-after regression
test or a rules/emulator assertion; every P3 is fixed or explicitly recorded with rationale.

## 5. Domain invariants

`03_DOMAIN_INVARIANTS.md` states the canonical contracts (I1–I16): write-time tracking date and
one time-zone precedence; day-credit formula and snapshot freeze; open/closed mutation matrix;
lifetime rollup and lease fence; missing vs zero day; streak/goal/baseline semantics; recovery
estimate using stamped history; magnitude-scaled half-away-from-zero rounding; the `rev`
version contract for optimistic ops; atomicity/idempotency; tracker identity; ownership/deletion;
complete deterministic export; backward compatibility; analytics honesty. Cross-platform vectors
in `shared-tests/domain-fixtures.json` grew 83 → 96 (`moneyRounding`, `recoveryMinutes`).

## 6. Fixes implemented (file summary)

- **Rules:** optional monotonic `rev` on day create/update (`firestore.rules`), 5 new tests.
- **Web:** `rev` bump/return in all day writes; rev-based overlay ack + `endDay` wait; tombstone
  guards + reconcile stop; stored-TZ mutation/completion dates; open-day restamp on tracker edit;
  recovery over day docs; magnitude-scaled rounding; export `timeZone`/`rev`; stricter count
  coercion; error-map parity; keyed session tree + state resets + delete-error clear; PWA browser
  discovery; protobufjs lockfile.
- **Android/KMP:** `DayDocument.rev`; rev in all day writes; transaction returns rev; ViewModel
  rev ack; `updateConfig` restamp; tombstone guards in migrations/backfill/reconcile; recovery
  mirror; rounding mirror; `restoreLog` validation; Koin in-memory Firestore; `validateCounts`
  parity; 10 new unit/host tests + 4 instrumentation tests (compiled, see verification).
- **Functions:** `requireBackfillDate` on MANUAL_CREATE; rounding mirror; tests.
- **Tests:** +33 web unit (650→693, 42 files), +13 contract (83→96), +6 rules (136→142), +13
  emulator (205→218), +10 Kotlin shared host (234→244), functions 76→77; new `App.test.jsx`;
  4 new instrumentation tests. No test was weakened, skipped or disabled.
- **Docs:** this directory + `CONTRIBUTING.md` invariant rows.

## 7. Verification highlights

Full commands, counts and timings: `08_VERIFICATION_REPORT.md`.

| Gate | Result |
|---|---|
| Web lint / unit / contract / build | **PASS** — lint 0/0; 693/693 tests; 96/96 fixtures; build OK |
| Web coverage | **PASS** (exit 0; 71.77% stmts / 65.37% branch, non-gating; no tests failed). Phase 2 corrected baseline: base 71.94/65.25, Phase 2 72.04/65.58 |
| Rules + Firestore emulator | **PASS** — 218/218 (rules 142, registry emulator 59, ledger 15, offline 2) |
| PWA regression | **PASS** — 27 scenarios, Chromium 159, 0 worker/console errors (no env var needed) |
| Accessibility (axe) | **PASS** — 0 violations, 16 view/viewport combos, 10 accents, 200% reflow |
| Functions unit + emulator integration | **PASS** — 77/77; 30/30 integration suites |
| Kotlin/Android JVM | **PASS** — shared host 244/244, compose host 86/86, androidApp 2/2, lint 0 errors/8 warnings |
| Production dependency audit | **PASS** — 0 vulnerabilities (was 1 moderate); functions 0 high/critical (7 moderate transitive, upstream) |
| CI helper self-tests / action pins / lockfile | **PASS** — all script self-tests, pin validation, lockfile validator |
| Android instrumentation | **Corrected in Phase 2 — 38/38 OK**: the Phase 1 35/37 and `NOT_FOUND` were an audit-harness project-ID mismatch (`demo-takabpp-test` vs `demo-tabakpp-test`), not connectivity; testD3b rev-compat fix verified; raw output in Phase 2 evidence |
| Functions emulator integration | **PASS** (recorded above) |
| Android release build / iOS compile | **Phase 2: verified** — `:androidApp:assembleRelease` BUILD SUCCESSFUL (unsigned 4.13 MB); iOS klib compile BUILD SUCCESSFUL in 58 s; lint 0 errors/8 warnings |

## 8. Deliverables and further reading

| File | Contents |
|---|---|
| `00_CONTEXT.md` / `00_CANDIDATE_REGISTRY.md` | Audit context and A01–A32 candidate list |
| `01_BASELINE.md` | Exact base SHA, environment, baseline commands/results |
| `02_FILE_COVERAGE_MANIFEST.md` | Every tracked file with review depth + uninspected items |
| `03_DOMAIN_INVARIANTS.md` | Canonical invariant specification (I1–I16) + enforcement map |
| `04_FINDING_REGISTRY.md` | Evidence-based findings, dispositions, A01–A32 table, rejected claims |
| `05_SECURITY_PRIVACY_ASSESSMENT.md` | Threat model, authorization map, deletion, caches, supply chain |
| `06_REMEDIATION_DEPENDENCY_GRAPH.md` | Dependency graph, integration order, rollback, ownership |
| `07_MIGRATION_COMPATIBILITY.md` | Schema delta, mixed-version matrix, rollout/rollback, repair |
| `08_VERIFICATION_REPORT.md` | Before/after commands, exit codes, counts, timings, limitations |
| `09_PERFORMANCE.md` | Bundle, Firestore reads/writes, quota, Android timings |
| `10_RESIDUAL_RISK_REGISTER.md` | R1–R20 remaining risks and next steps |
| `11_COMMIT_SUMMARY_AND_PR.md` | Atomic commits and pull-request description |
| `findings/{lead,security,integrity,qa}.md` | Specialist/lead evidence reports (base-SHA citations) |

## 9. Explicit non-actions

No production Firestore/Auth records were read or written; no staging or production deploy; no
rules deployment; no functions deployment (Blaze not enabled); no App Check; no iOS release; no
data migration/repair executed on real accounts; no force-push/tag/release; no rewrite of the
application. Pre-existing ignored local config files were preserved (`androidApp/src/debug/google-services.json`
restored after the instrumentation attempt; `androidApp/google-services.json`, `webApp/.env.local`
untouched).

## 10. Verdict

**PASS with documented residual risk**: baseline + new regression suites pass; all confirmed active-path
P1/P2 defects are fixed and independently reviewable; P3 items are fixed or explicitly deferred.
Phase 2 corrected the instrumentation result to **38/38 OK**, found and fixed a released-client
`rev` reset defect and a malformed-rev rules error, added Android legacy-cache erasure, and
documented dormant Option B activation blockers (P1/P2) plus the unsafe old-rules rollback. Passing
tests do not make this repository "secure" or "production-ready": the Spark owner-self-forgery
residual, missing App Check, permanent tombstone, no durable offline outbox, dormant Option B
defects, and deferred P3 items remain and are documented.
