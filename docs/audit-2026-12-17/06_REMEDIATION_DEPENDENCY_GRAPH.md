# 06 — Remediation dependency graph and integration order

Base `f83c11a` · branch `audit/2026-12-17` (local only; nothing pushed, tagged or deployed).

## Dependency graph

```
[base f83c11a]
   │
   ├─(0) Audit evidence: findings/lead.md, security.md, integrity.md, qa.md
   │
   ├─(1) Data contract: day-doc rev (L-01)
   │        firestore.rules ──► web registryService/useRegistry ──► Kotlin Models/Repository/ViewModel
   │            │                          │                                │
   │            └─ rules rev tests         ├─ adjustCounter/applyLate/close/updateHistorical/deleteProtocol/migration
   │                                       ├─ useRegistry rev ack + overlay
   │                                       └─ web hook/emulator tests
   │
   ├─(2) Account/lifecycle safety (independent of 1 except same files)
   │        L-02 tombstone guards (web registryService + App; Kotlin repo + VM) ──► tests
   │        QA-02/SEC-02 App keyed reset + owner guard + AuthContext deleteError clear ──► App.test.jsx
   │        SEC-01 Koin in-memory Firestore + clearLocalCache doc + guard test
   │
   ├─(3) Cross-platform domain parity (independent of 1/2 except SmokingCalculator)
   │        QA-03 magnitude-scaled rounding: JS + Kotlin + Functions + fixtures/tests
   │        DOM-01 recovery minutes: JS + Kotlin + fixtures/tests
   │        QA-01 stored profile timezone: web useRegistry/App + tests
   │        DOM-02 open-day restamp: web updateProtocol/hook + Kotlin updateConfig/VM + tests
   │        DOM-06 trusted backfill date + DOM-07 Android restore validation
   │        QA-04/SEC-03 export timeZone + rev export parity + tests
   │        ERR-01/CNT-01 input/error hardening + tests
   │
   ├─(4) Tooling/dependency hygiene
   │        OPS-01 test-pwa browser discovery
   │        DEP-01 protobufjs lockfile bump (prod audit 0)
   │
   └─(5) Verification (08_VERIFICATION_REPORT.md) + independent QA sign-off
```

## Integration order (matches the required wave order)

1. **Security/account isolation** — L-02, QA-02/SEC-02, SEC-01. No dependency on data-schema changes.
2. **Canonical domain contracts** — `03_DOMAIN_INVARIANTS.md` (I1–I16), including the `rev` version
   invariant (L-01) and rounding precision (QA-03). Rules deployed before clients for `rev`.
3. **Compatible migrations/persistence** — optional `rev` field (expand-and-contract), no data
   rewrite; tombstone guards; no schema migration required.
4. **Aggregate integrity** — DOM-01/DOM-02, lifetime/recovery semantics; DOM-03 refuted by lease.
5. **Synchronization/concurrency** — L-01 rev ack (web + Android), L-03 endDay wait.
6. **Application changes** — web App/hook/export/error mapping; Android repository/VM/Koin/tests.
7. **Performance/accessibility/operations** — error copy parity; PWA script; dependency bump.
8. **Optional enhancements** — none attempted beyond the above; App Check, Blaze, multi-currency,
   iOS release, offline outbox explicitly out of scope.
9. **Documentation & independent review** — this directory, `CONTRIBUTING.md` invariant row,
   `qa-audit` verification plan executed by lead, independent QA review of the final diff.

## File ownership during this pass

The original plan split work across 12 specialist agents; a provider quota failure (HTTP 402) killed
all seven investigation agents mid-run before any report was written. The audit was then completed
by the lead with two independent read-only specialists (`sec-audit`, `domain-audit`, `qa-audit`
completed) and their reports are preserved in `findings/`. To keep the work reviewable the changes
are grouped into atomic commits (see `11_COMMIT_SUMMARY_AND_PR.md`):

| Commit | Scope | Primary files |
|---|---|---|
| 1 | `fix(rules): accept optional monotonic day write revision` | `firestore.rules`, `webApp/src/firestore.rules.test.js` (+6 tests incl. null/full-replace compat) |
| 2 | `fix(data): version counter ops and harden migrations/export` | web `registryService.js`, `useRegistry.js`, `App.jsx`, `AuthContext.jsx`, `smokingCalculator.js`, `ExportBuilder.js`, `errorHandlers.js`, tests |
| 3 | `fix(android): mirror day rev, open-day restamp, tombstone guards and in-memory cache` | Kotlin `Models`, `RegistryRepository`, `FirebaseRegistryRepository`, `RegistryViewModel`, `SmokingCalculator`, `Koin`, tests + instrumentation |
| 4 | `fix(functions): reject future-dated manual entries; align rounding` | `functions/index.js`, `validation.js`, `financial.js`, tests + fixtures |
| 5 | `chore(tooling): browser discovery + lockfile advisory` | `webApp/scripts/test-pwa.mjs`, `webApp/package-lock.json` |
| 6 | `docs(audit): 2026-12-17 audit, invariants, registry, verification` | `docs/audit-2026-12-17/**`, `CONTRIBUTING.md` |

## Interface contracts coordinated across commits

- **`rev` schema:** optional integer ≥1 on `days/{date}`; strict increase when changed; old clients
  ignore/preserve it. Web `dayRev`/`nextDayRev` and Kotlin `DayDocument.rev` agree; `ExportBuilder`
  includes it when present; functions (parked) do not write day docs used by versioned clients
  (OPTION_B uses the unchanged fallback path).
- **Write ordering:** Firestore requires all reads before writes in a transaction; `updateProtocol`
  / `updateConfig` read config + day before writing (caught by the emulator DOM-02 test).
- **Rounding:** identical formula in JS, Functions, Kotlin (`max(1e-12, |shifted|·2.22e-16·4)`).
- **Recovery:** same projected-counts + snapshot-aware algorithm and fallback in JS and Kotlin,
  pinned by `recoveryMinutes` fixtures.
- **Time zone:** stored `profile.timeZone` wins over device zone on both clients for mutation
  dates and `trustedExecute`/server evaluation.

## Rollback

Each commit is independent in the sense that `rev` is optional: reverting client commits while
keeping the rules change is safe (rules only allow an unused field). Reverting the rules change
while keeping clients would deny rev-bearing writes — do not. Deploy order is rules → clients;
rollback order is clients → rules. No stored data rewrite is involved, so no data rollback is
needed. See `07_MIGRATION_COMPATIBILITY.md`.
