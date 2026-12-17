# 11 — Commit summary and pull-request description

Branch: `audit/2026-12-17` (local; not pushed, no PR opened, no merge, no tag, no release, no
deploy). Base: `f83c11a` (`main`, v1.0.24). Working tree was clean before the audit; ignored local
files (`androidApp/google-services.json`, `androidApp/src/debug/google-services.json`,
`webApp/.env.local`, `webApp/.env.staging.local`) were left as found (the debug google-services was
temporarily swapped for the CI demo config for the instrumentation APK build and restored).

## Commits (dependency order)

| # | Commit | Message | Scope |
|---|---|---|---|
| 1 | `bb374a7` | `fix(rules): accept optional monotonic day write revision` | `firestore.rules` + 6 rules tests (`rev` shape/bounds/monotonic/old-client/`rev:null`/old full-replace/closed-freeze) |
| 2 | `299499d` | `fix(web): version counter ops, restamp open-day edits and harden lifecycle` | `registryService.js`, `useRegistry.js`, `App.jsx`, `AuthContext.jsx`, `smokingCalculator.js`, `ExportBuilder.js`, `errorHandlers.js`, `test-pwa.mjs`, `package-lock.json` (`protobufjs` 7.6.6), tests incl. new `App.test.jsx`; JS contract runner support for new fixture ops |
| 3 | `1347c06` | `fix(android): mirror day rev, open-day restamp, tombstone guards and in-memory cache` | Kotlin `Models`, `RegistryRepository`, `FirebaseRegistryRepository`, `RegistryViewModel`, `SmokingCalculator`, `Koin`, `SmokingCalculatorTest`, `RegistryViewModelTest`, `DomainContractFixturesTest`, `ExportIntegrationTest`, `HistoryScreenTest`, `FirebaseRegistryRepositoryTest` (4 new instrumentation tests), new `ProductionFirestoreSettingsTest`; `shared-tests/domain-fixtures.json` (+`moneyRounding`, +`recoveryMinutes`, 83→96) |
| 4 | `b00ef56` | `fix(functions): reject future-dated manual entries and align rounding` | `functions/index.js`, `validation.js`, `financial.js`, tests |
| 5 | `HEAD` (this commit) | `docs(audit): 2026-12-17 audit, invariants, finding registry and verification` | `docs/audit-2026-12-17/**`, `CONTRIBUTING.md` |

All five commits are on `audit/2026-12-17`, based on `f83c11a`; working tree clean. No commit was
pushed. Each commit is independently reviewable; the rules change must deploy before the client
changes (see `07_MIGRATION_COMPATIBILITY.md`). No stored data is rewritten.

## Pull-request description (ready to paste)

### Title
`fix: audit 2026-12-17 — day rev ordering, account-switch isolation, tombstone/analytics/parity fixes`

### What this changes
- **Rules:** optional monotonic `rev` on `days/{date}` (create + update), backward compatible with
  clients that never send it (`rev: null` and full-replace removal are treated as no revision;
  found by on-device instrumentation `testD3b`).
- **Web:** counter ops acknowledged by committed `rev` (fixes persistent overlay miscounts under
  concurrent/coalesced writes); `endDay` waits for in-flight writes; tombstoned profiles skip
  migrations/backfill; mutation/close dates use the stored profile timezone; editing a tracker
  restamps today's open-day snapshot+credit; "Est. Recovered" covers day docs with stamped
  targets; magnitude-scaled half-away-from-zero rounding; export includes `profile.timeZone` and
  `rev`; stricter count coercion; error-mapping parity; session tree keyed by uid + state reset +
  edit-owner guard (fixes cross-account modal leakage); PWA browser discovery; `protobufjs`
  lockfile update (prod audit 0).
- **Android/KMP:** same `rev` contract in `DayDocument`/repository/ViewModel; `updateConfig`
  restamps the open day; tombstone guards in migrations/backfill/reconcile; recovery/rounding
  parity; `restoreLog` validates stored counts; Firestore uses an in-memory cache (no persistent
  local history after delete/sign-out); 10 new unit/host tests + 4 instrumentation tests.
- **Functions (parked, not deployed):** `requireBackfillDate` for MANUAL_CREATE; rounding parity.
- **Docs:** full audit directory `docs/audit-2026-12-17/` with invariants, finding registry,
  security/privacy assessment, migration/compat, performance, residual risks and verification.

### Findings fixed
L-01 (P1), L-02 (P2), L-03 (P2), QA-01 (P2/P3 latent), QA-02/SEC-02 (P2), QA-03 (P3),
QA-04/SEC-03 (P3), DOM-01 (P2), DOM-02 (P2), DOM-06 (P3 latent), DOM-07 (P3), SEC-01 (P3),
DEP-01 (P3), OPS-01 (P3), CNT-01/ERR-01 (P3). **DOM-03 was refuted** (rules lease fences all
other writers; emulator assertions added). Deferred P3: SEC-04/DOM-05, DOM-04, DOM-08, DOM-09,
QA-O1 — see `10_RESIDUAL_RISK_REGISTER.md`.

### Verification (all locally runnable gates)
- Web: lint 0/0 · unit 693/693 (42 files) · contract 96/96 · coverage exit 0 · rules+emulator
  218/218 · build OK · PWA 27/27 without env · axe 0 violations · prod audit 0.
- Functions: unit 77/77 · emulator integration 30/30.
- Kotlin/Android JVM: shared host 244/244 · compose host 86/86 · androidApp 2/2 · lint 0 errors /
  8 warnings (unchanged) · BUILD SUCCESSFUL · test APKs built.
- Android instrumentation: **executed locally, 35/37** — all 4 new tests pass; `testD3b` passes
  after the rules compat fix; the 2 pre-existing callable tests (`testL`/`testM`) failed with
  `NOT_FOUND` and zero Functions-emulator executions (device→5001 connectivity; unchanged code)
  and must be confirmed green in CI. See `08_VERIFICATION_REPORT.md` §4.
- No test weakened/skipped; `npm ci` used; no production access/deploy.

### Invariants touched (PR template)
- Day write revision + optimistic-op order; open-day snapshot restamp; tracking-date timezone
  precedence; recovery estimate uses stamped day history; magnitude-scaled rounding; account
  state isolation; tombstone no-op migrations; in-memory Android cache. Rows added to
  `CONTRIBUTING.md`.

### Rollout / rollback
Deploy rules → web → Android. Rollback clients first, then rules. No data migration/repair.
Details: `docs/audit-2026-12-17/07_MIGRATION_COMPATIBILITY.md`.

### Risk
Accepted Spark residual (owner self-forgery, no App Check), permanent tombstone, no durable
offline outbox, deferred P3 parity items, and the unexecuted local instrumentation run remain.
Not claimed secure/production-ready/defect-free.
