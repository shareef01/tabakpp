# 09 — Phase 2 remediation changelog

Branch `audit/2026-12-17`; base `f83c11a`; Phase 1 commits `bb374a7`, `299499d`,
`1347c06`, `b00ef56`, `3126a49`; Phase 2 commits listed below. Nothing pushed,
merged, tagged, released or deployed. Evidence directory is intentionally left
outside git (`evidence/`), packaged in the Phase 2 ZIP.

## Commits (Phase 2, on top of `3126a49`)

| # | Commit | Message | Scope |
|---|---|---|---|
| P2-1 | `bcbcaf2` | `fix(rules): make rev repair malformed historical values and add compat matrix` | `firestore.rules` (malformed `before.rev` treated as 0), `shared-tests/rules/firestore.rules.v1.0.24`, `webApp/src/firestore.compat.rules.test.js` (17 emulator tests) |
| P2-2 | `b4caf9a` | `fix(web): reset-tolerant counter ack, cache-aware rev ordering and locked-account edit guard` | `webApp/src/hooks/useRegistry.js` (bounded reset/grace ack, cache metadata, versioned ops excluded from heuristic, locked edit guard), `webApp/src/services/registryService.js` (`subscribeToDay` metadata), `useRegistry.test.jsx` (+9 tests), `App.test` unchanged |
| P2-3 | `8a4c0db` | `fix(android): reset-tolerant ack, legacy cache cleanup and locked-account edit guard` | `RegistryViewModel.kt` (+4 tests), `LegacyFirestoreCacheCleanup.kt` + host test + instrumentation test, `TabakApp.kt`, `RegistryViewModelTest.kt` (+D4 guard test), `FirebaseRegistryRepositoryTest.kt` (remove nothing; diagnostic reverted) |
| P2-4 | `d1178b6`* | `docs(audit): phase 2 adversarial review, corrections and evidence package` | `docs/audit-2026-12-17-phase2/**`, corrections in `docs/audit-2026-12-17/**` (README, 03, 08, 10; optional 01/04/07/11), evidence (untracked raw artifacts) |

* The docs commit hash is the pre-amend value; the final hash is in `git log` / `evidence/git-log.txt` (a docs-only amend changes only that commit).

## Code changes in detail

### 1. Rules (`firestore.rules`, P2-1)

- `validDayUpdate` rev rule:
  `(!('rev' in before) || !isWholeNumber(before.rev) || before.rev < 1 || d.rev > before.rev)`.
  Fixes evaluation error for malformed historical `rev`; still requires present
  changed `rev` to be whole 1..1e9 and strictly increasing; `null`/removal still
  allowed for v1.0.6/v1.0.7 compatibility.
- New fixture `shared-tests/rules/firestore.rules.v1.0.24` (verbatim base rules)
  and `webApp/src/firestore.compat.rules.test.js` (17 tests, old + new rules).
- No other rule changed.

### 2. Web (`useRegistry.js`, `registryService.js`, P2-2)

- `COUNTER_ACK_GRACE_MS = 1500`; `clearAckTimer`, `acknowledgeOp`,
  `clearPendingOps`, `discardPendingOps`, `scheduleAckGrace`, `settleCounterOp`.
- Listener: only server-confirmed snapshots (`fromCache !== true`) order rev;
  regression marks in-flight ops `resetObserved`; versioned op acked when
  `snapshotRev >= committedRev` or settled with lower rev; unversioned heuristic
  retained only for no-rev route/in-flight.
- Settlement: ack immediately if `latestServerRev >= committedRev` or
  `resetObserved`; else bounded grace timer (cleared on ack/removal/rollover/
  unmount).
- Purge: versioned settled ops excluded from target heuristic/pairing; timers
  cleaned for removed ops.
- `subscribeToDay` passes `{fromCache, hasPendingWrites}` metadata.
- D4 guard: `updateProtocol` skips restamp (`trackingDate=null`) for
  MIGRATING/OPTION_B accounts; LEGACY unchanged.
- Tests: +7 reset/ABA/out-of-order/cache tests, +2 D4 guard tests → web unit
  702; rules/compat 235.

### 3. Android/KMP (`RegistryViewModel.kt`, `LegacyFirestoreCacheCleanup.kt`,
`TabakApp.kt`, P2-3)

- `COUNTER_ACK_GRACE_MS = 1500L`; `PendingOp.resetObserved`/`ackJob`; jobs/timers
  cleared on ack/removal/day change/account sign-out (`clearAckJob`,
  `clearPendingOps`, `discardPendingOpsExcept`, `scheduleAckGrace`,
  `settleCounterOp`).
- Collector mirrors web reset/grace/settled rules; purge excludes versioned ops
  from heuristic/pairing.
- D4 guard: `updateTracker` skips restamp when `financialLocked(uid)`.
- `LegacyFirestoreCacheCleanup` + `TabakApp.onCreate` wiring after
  `FirebaseApp.initializeApp` and before `initKoin`; pure predicate + sweep of all
  `firestore.*` DB/sidecars under databases dir + `databaseList`;
  secondary `clearPersistence()`; count-only log.
- Tests: +4 VM reset tests, +1 VM D4 guard, +5 cache cleanup host tests, new
  `LegacyFirestoreCacheCleanupInstrumentedTest` → shared host 254, compose 86,
  androidApp 2; instrumentation 38/38 OK.
- Existing `ProductionFirestoreSettingsTest`, `AccountWipeCoverageTest` kept.

### 4. Docs/corrections (P2-4)

- New Phase 2 package: `00`–`14`, `evidence/`, `complete-remediation.diff`,
  `phase2-uncommitted.diff`/status (see evidence README).
- Phase 1 corrections: `README.md`, `08_VERIFICATION_REPORT.md`,
  `10_RESIDUAL_RISK_REGISTER.md` updated; `01_BASELINE`, `03`, `04`, `07`
  cross-referenced. Phase 1 findings/evidence retained as historical record.

## Verification mapping

See `10_VERIFICATION_MATRIX.md` for commands/results and `evidence/` for raw
artifacts. Summary: web 702 unit, 96 contract, 235 rules/emulator, 27 PWA, 0 axe,
build OK, prod audit 0; functions 77 + 30/30; Kotlin host 254, compose 86,
androidApp 2, lint 0/8, debug+release APK, iOS compile; instrumentation 38/38;
CI helpers pass; git diff check clean.

## Local artifacts / cleanup

- Temp `firebase.phase2.json`, local emulators/proxy/AVD stopped/removed.
- Local ignored `androidApp/src/debug/google-services.json` was used with the CI
  demo project for the Android lane and then restored from the local root
  placeholder copy (`tabakpp-ci-placeholder`). The original ignored debug file's
  `/tmp` backup was removed by external `/tmp` cleanup during the run; the real
  production `androidApp/google-services.json` (ignored) was not modified. No
  tracked credentials/config changed.
- Raw evidence files are generated artifacts (logs/XML); no production data was
  touched.
