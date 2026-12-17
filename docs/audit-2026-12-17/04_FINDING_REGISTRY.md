# 04 — Evidence-based finding registry

Base `f83c11a` · audit `2026-12-17` · dispositions after remediation on branch `audit/2026-12-17`.

Severity: **P0** release blocker · **P1** high · **P2** significant · **P3** low · **Info**.
Classifications: confirmed defect · confirmed vulnerability · documented limitation · accepted
architectural trade-off · improvement opportunity · false positive · already resolved · blocked.
Every entry was reproduced or verified against base `f83c11a` (specialist reports cite base via
`git show`; the lead reproduced L-01/L-02/L-03 and the QA/domain probes before changing code).
Details and full evidence live in `findings/*.md`; line numbers here are base-SHA locations.

## A. Confirmed defects / vulnerabilities

| ID | Sev | Class | Title (base location) | Disposition | Regression coverage |
|---|---|---|---|---|---|
| **L-01** | P1 | confirmed defect (Phase 2 follow-up: released v1.0.6/v1.0.7 reset `rev`; reset-tolerant bounded ack added) | Optimistic counter overlay mis-acknowledges under concurrent/coalesced snapshots (`useRegistry.js` L399-448/465-490/646-767; `RegistryViewModel.kt` L190-283/478-507/740-900) | **FIXED** — `rev` contract on day docs; transaction returns rev; overlay acknowledges on `snapshotRev ≥ committedRev`; legacy heuristic only for unversioned callable route. Rules `validDayShape/Update` accept optional monotonic `rev`; `rev:null`/removed treated as absent for old-client compatibility (found by instrumentation `testD3b`). | 5 web hook + 4 Kotlin VM + 6 rules + 3 emulator + instrumentation testO; instrumentation D3b caught null/full-replace compat gap, fixed and re-run green |
| **L-02** | P2 | confirmed defect | Tombstoned profile triggers rules-denied migration/backfill on bootstrap (`registryService.js` L684-688; `FirebaseRegistryRepository.kt` L753-767; `App.jsx` L255-280) | **FIXED** — both migrations, avatar migration and day-status backfill no-op on `deleting:true`; reconcile stops on tombstone; VM skips when profile known. | Web unit (3) + emulator (2) + instrumentation testP |
| **L-03** | P2 | confirmed defect (parity) | Web `endDay` does not wait for in-flight counter writes; Android serialises via mutex (`useRegistry.js` L778-792; Android test L1047-1079) | **FIXED** — in-flight counter promise set; `endDay` waits via `Promise.allSettled` loop while preserving the click-time date. | Web hook test (endDay waits) |
| **QA-01** | P2 if OPTION_B on; P3 parked | confirmed defect (latent) | Web mutation/close date uses device TZ while `trustedExecute`/server/Android use stored `profile.timeZone` (`useRegistry.js` L150-158; `registryService.js` L39-45; `functions/validation.js` L209-250) | **FIXED** — profile `timeZone` exposed in `profileSettings`, used by web `today` tick and `resolveTrackingDateForMutation` (same precedence as Android/server). | Hook QA-01 test + `closeDayRouting` stored-zone test; existing DST contract vectors |
| **QA-02 / SEC-02** | P2 | confirmed defect (privacy) | App-level modal/edit state survives account switching; A's tracker/history shown to B and could target B's deterministic day IDs (`App.jsx` L204-222/631-648; `EditOverlay.jsx` L16-49) | **FIXED** — `AppShell` keys the tree by `user.uid` (remount on identity change, not token refresh); explicit reset of all account-scoped modal/error state; edit target carries owner uid and save rejects mismatch; `AuthContext.deleteError` clears on uid change. | New `App.test.jsx` (2): A→B overlay gone + no write; token refresh keeps session |
| **QA-03 / DOM rounding** | P3 | confirmed defect | Fixed `1e-12` rounding tolerance is below one ulp at realistic magnitudes; exact decimal half-cent ties (3-decimal/PACK prices × counts) round down (`smokingCalculator.js` L16-29/745-754; `SmokingCalculator.kt` L990-1017; `functions/financial.js` L24-36) | **FIXED** — magnitude-scaled tolerance `max(1e-12, |shifted|·eps·4)` in all three implementations. | New `moneyRounding` fixtures (7) + `formatCurrency` large-tie vectors (2); JS/Kotlin/Functions tests |
| **QA-04 / SEC-03** | P3 | confirmed defect (parity) | Web JSON export omits `profile.timeZone` that Android exports (`ExportBuilder.js` L135-161; `ExportBuilder.kt` L47-65) | **FIXED** — conditional `timeZone` inclusion (matching Android's non-null serialization); `rev` also exported when set (Android model would otherwise diverge). | `ExportBuilder.test.js` (timeZone + rev) |
| **DOM-01** | P2 | confirmed defect (analytics) | "Est. Recovered" ignores `days/{date}` and revalues all history from live targets (`smokingCalculator.js` L854-877/937; `SmokingCalculator.kt` L813-841/907-909) | **FIXED** — recovery projects logs + day docs; stamped past days use that day's targets (added trackers no longer inflate history); legacy unstamped days keep documented live fallback; today stays live. | New `recoveryMinutes` fixtures (4) + JS/Kotlin unit tests |
| **DOM-02** | P2 | confirmed defect | Mid-day tracker edit + close without another tap folds the pre-edit snapshot; dashboard ≠ Insights ≠ lifetime (`registryService.js` L488-493/852-856/879-925; `FirebaseRegistryRepository.kt` L1397-1399/408-410/503-517) | **FIXED** — editing a tracker restamps that tracker's snapshot on today's open day and recomputes credit+rev in the same transaction (web `updateProtocol`, Android `updateConfig`); closed days untouched; offline web edits remain queueable plain updates. | Web unit (3) + emulator (2) + instrumentation testQ + VM updateTracker tests (2) |
| **DOM-03** | P2 (claimed) | **false positive** | `migrateSmokingUnitsIfNeeded` absolute overwrite races folds/log writes (`registryService.js` L607-648; `FirebaseRegistryRepository.kt` L1508-1553) | **REFUTED** — the rules-enforced 120 s lease (`smokingLeaseHeld`) makes `accountWritable`/`accountDeletable` and the profile update rule deny every other writer between scan and commit; Firestore transactions serialise on the profile doc. New emulator assertions prove closeDay/updateHistoricalDay/createManualEntry are denied while the lease is held. The stale code comment was corrected in the report/invariants. | Emulator "fences every scan input" extended (3 new assertions) |
| **DOM-06** | P3 latent | confirmed defect (backend) | Trusted `MANUAL_CREATE` accepted entries dated after the user's tracking day (UTC+14 bound) (`functions/index.js` L161-186/255-289; `validation.js` L36-41) | **FIXED** — `requireBackfillDate(date, currentTrackingDate)` gates MANUAL_CREATE; unit-tested. | `functions/validation.test.js` new case |
| **DOM-07** | P3 | confirmed defect (parity) | Android `restoreLog` silently filtered malformed stored counts while web rejects, yet credited the full stamp (`FirebaseRegistryRepository.kt` L1356) | **FIXED** — Android now uses `validateCounts` (INVALID_COUNT), matching web. | Instrumentation testR |
| **SEC-01** | P3 | confirmed defect (local erasure) | Android Firestore persistence on by default; `clearPersistence()` cannot run on a live client and the failure was swallowed; sign-out never cleared cache (`Koin.kt` L24; `FirebaseRegistryRepository.kt` L1554-1596; `FirebaseAuthRepository.kt` L97-98) | **FIXED** — Koin injects `Firebase.firestore` with `persistenceEnabled = false` (in-memory cache, web parity); `clearLocalCache` documented best-effort; source guard added. | New `ProductionFirestoreSettingsTest` (2) |
| **ERR-01** | P3 | improvement (parity) | Web error mapper lacked Android's `aborted`, `resource-exhausted`, `unauthenticated` copy (`errorHandlers.js`) | **FIXED** — added; tests. | `errorHandlers.test.js` |
| **CNT-01** | P3 | confirmed defect (input hardening) | `validateCounts` coerced booleans/null/arrays/hex/exponent strings into counts (`Number(true)=1`, `Number('0x10')=16`) (`registryService.js` L205-216) | **FIXED** — only real numbers and plain decimal strings accepted; service-level FUTURE_DATE test added. | `registryService.test.js` (2 new) |
| **OPS-01** | P3 | improvement (tooling) | `test-pwa.mjs` browser discovery missed Playwright Linux/macOS cache and `CHROME_PATH`, unlike a11y/screenshot scripts (`scripts/test-pwa.mjs` L56-66) | **FIXED** — same precedence/layouts as the other scripts; `npm run test:pwa` now runs without env on this host. | Verified by running `npm run test:pwa` without env |
| **DEP-01** | P3 | confirmed (dependency) | One moderate production advisory at base: `protobufjs ≤7.6.5` via Firebase GRPC tooling | **FIXED** — lockfile-only update `protobufjs` 7.6.5 → 7.6.6 (no manifest range change); `npm run audit:prod` now 0 vulnerabilities. | `npm run audit:prod`; `validate-lockfile.py` |

## B. Test-gap remediation performed

| Gap | Action |
|---|---|
| No `App.test.jsx` at all (QA gap 1) | Added `webApp/src/App.test.jsx` covering account-switch modal reset and token-refresh stability. |
| Hook overlay tests only ordered snapshots; endDay mocks resolved immediately | Added 5 L-01 rev tests + 1 L-03 wait test. |
| No rev rules / emulator / concurrency coverage | 5 rules tests + 3 emulator tests (incl. 5-way parallel rev uniqueness) + 4 VM tests + instrumentation. |
| No tombstone bootstrap test | Web unit (3), emulator (2), instrumentation testP. |
| On-device run found `rev: null`/old full-replace incompatibility (testD3b) | Rules allow null/removed `rev`; 2 rules tests + instrumentation re-run (testD3b green). |
| No DOM-02 / DOM-01 / rounding-magnitude tests | Added unit/emulator/instrumentation/fixture cases (see registry). |
| `shared-tests/domain-fixtures.json` had no recovery/rounding-magnitude ops | Added `recoveryMinutes` (4) and `moneyRounding` (7) ops + runners on JS/Kotlin (92 vectors total). |
| No source guard for Android persistence | `ProductionFirestoreSettingsTest`. |

## C. Deferred / accepted / residual findings (not fixed in this pass)

| ID | Sev | Classification | Finding | Why deferred / action |
|---|---|---|---|---|
| **SEC-04 / DOM-05** | P3 | confirmed defect (parity) | Android export lacks web F-06 pre/post profile fingerprint retry & `consistency` flag (`FirebaseRegistryRepository.kt` L341-361; `RegistryViewModel.kt` L1263-1292) | Deferred: low-probability concurrent-export inconsistency, no data loss; requires model/UI/state changes on Android. Recorded in residual risk; recommended next. |
| **DOM-04** | P3 dormant | confirmed defect (latent) | Client Option-B dry-run (`calculateDailyFinancials`/`optionBDailyDryRun`) diverges from server `deriveSnapshotFromLog` for multi-tracker/per-snapshot logs (`smokingCalculator.js` L85-213; Kotlin L619-749) | Deferred: client helpers are not wired into the deployed LEGACY flow and Option B is parked. Documented as non-authoritative; port server logic before any Option-B activation. |
| **DOM-08** | P3 | confirmed defect (parity) | CSV tiny-price scientific notation & malformed-date ordering differ web vs Kotlin; JSON null/key shape differs (beyond fixed timeZone/rev) | Deferred: only affects extreme prices (<0.001) / malformed legacy dates; needs a common decimal formatter. Recorded residual. |
| **DOM-09** | P3 | documented limitation | LEGACY manual create / counter deltas have no request-idempotency receipt; a retry after commit-ack loss could duplicate (`registryService.js`; `FirebaseRegistryRepository.kt`) | Accepted: no automatic retry path; UI acknowledgement follows commit; receipts exist only on the parked trusted boundary. Documented. |
| **QA-O1** | Info | improvement opportunity (unverified) | CSV neutralizer only checks ASCII first char; leading NBSP/BOM before `=` pass through; spreadsheet exploitability unverified | Improvement: harden neutralizer to first non-whitespace/format char on both clients; recorded residual. |
| **A28 diagnostics** | Info | improvement opportunity | Raw `e.message` surfaces in bootstrap/export error copy; web console logs full SDK error objects (may include doc paths/UIDs) | Accepted for now (no analytics SDK; `PRIVACY.md` warns local logs); route through mappers / opt-in diagnostics recommended. |
| **A23 metadata hardening** | Info | improvement opportunity | Owner-only metadata (`createdAt`/`updatedAt`/`id`/`closedAt`/`updatedTrackerId`) not type-validated; snapshot entries allow extra keys within size cap | Accepted expression-budget trade-off (documented in rules); owner-only, no cross-user impact. |
| **A29 App Check** | Info | accepted trade-off / documented | No App Check provider/token/enforcement | Accepted: removed deliberately; enabling enforcement would break current/sideloaded clients and does not stop owner self-forgery. |
| **A30 multi-currency** | Info | documented limitation | Currency hardcoded EUR | Documented (`README.md` known limitations); explicit currency contract is a product/feature decision. |
| **A18 quota** | Info | accepted limitation | Spark quotas; no durable offline queue; no client-side rate limiter | Accepted architecture; bounded queries/listeners, explicit offline copy, resource-exhausted now mapped clearly; residual abuse bounded by Spark quotas/API-key restrictions. |
| **Cross-account rules matrix / a11y modals / coverage thresholds** | Info | test gaps | QA gaps 3, 12, 10: rules cross-user matrix lacks configs/LEGACY logs; axe doesn't scan modals; coverage non-gating | Recorded in `10_RESIDUAL_RISK_REGISTER.md` and QA report §(b); not required to close this audit's confirmed defects. |

## D. Candidate registry A01–A32 dispositions

| ID | Disposition | Evidence / note |
|---|---|---|
| A01 | Already resolved / no vulnerability found | Every rules path is `isOwner`-gated; catch-all deny; `trusted*` explicit deny; `financialMode`/tombstone/lease/closed-day freezes; 141 rules tests incl. unauthenticated + unknown-collection + cross-user. Residual owner self-forgery accepted (`SECURITY.md`). |
| A02 | Documented limitation + **SEC-01 fixed** + **L-02 fixed** | Client wipe covers all six subcollections, tombstone-first, resumable; permanent tombstone disclosed; locked-account wipe depends on undeployed trusted function. Android local cache now in-memory. |
| A03 | **QA-02/SEC-02 fixed**; otherwise sound | Registry state/listeners uid-keyed & cleared; web memory cache; SW no Firestore; Android cache in-memory. |
| A04 | No destructive/non-idempotent defect (**L-02 fixed**; DOM-03 refuted) | Claim fence + per-tracker markers + resumable; smoking-units lease fences writers; backfill resumes. |
| A05 | No exposure found | No tracked/past secrets; signing only in protected `release` env job; SHA-pinned actions; `apksigner` gate. |
| A06 | **DOM-01/DOM-02 fixed**; DOM-03 refuted; normal flows sound | Lifetime rollup/repair primitives verified; Option A over-credit documented limitation. |
| A07 | LEGACY limitation (DOM-09); OPTION_B idempotent | Receipts/replay tested; LEGACY no auto-retry. |
| A08 | No lost update in counters/folds; **DOM-03 refuted**; L-01 overlay fixed | Transactions serialise; whole-record forms LWW by design. |
| A09 | Documented limitation (online-only logging) | No durable outbox; deliberate per prior audits; explicit offline copy. |
| A10 | No rollover defect; **DOM-06 fixed**; QA-01 fixed | Write-time date derivation, tests/emulator; server backfill bound tightened. |
| A11 | DST arithmetic verified; **QA-01 fixed** | 19-zone probe 6,480/0 mismatches; stored-TZ precedence unified. |
| A12 | Closed snapshots frozen; **DOM-02 fixed** | Rules freeze closed snapshots; historical edits use frozen prices; legacy-unpriced edits refuse safely. |
| A13 | **QA-03 fixed** | Magnitude-scaled rounding in JS/Kotlin/Functions + fixtures; large-value divergence only ≥9.22e16 (unreachable under rules bounds). |
| A14 | No defect | Open-day scrub only; frozen history; new IDs avoid collisions. |
| A15 | Documented LEGACY↔OPTION_B divergence; **DOM-06 fixed** | Optional trusted fields outside rules shape noted for pre-activation reconciliation. |
| A16 | Backward compatible; **DOM-07 fixed**; DOM-04/DOM-08 deferred | Rules accept legacy shapes; rev optional/ignored by old clients; legacy decode notes. |
| A17 | No defect; **OPS-01 fixed** | PWA 27 scenarios pass (A/B deploy, stale cache, no reload loop, offline shell); browser discovery fixed. |
| A18 | Accepted limitation; resource-exhausted copy added | Bounded queries/listeners; no offline queue; Spark quota model documented. |
| A19 | **QA-02 fixed**; **L-01/L-03 fixed** | Subscription cleanup tested; App-level state now keyed/reset; overlay/endDay races fixed. |
| A20 | **L-01 fixed**; no coroutine/Flow leak found | Counter mutex, flows `catch`-guarded, collectors scoped; VM tests added. |
| A21 | Documented limitation + L-02 fixed | In-flight ops are in-memory; process death can lose an unacknowledged tap (no local persistence on Android after SEC-01; web memory cache); no silent server corruption. Recorded residual. |
| A22 | No defect | Live windows bounded (400 days/1200 logs); keyset pagination; unbounded reads only for explicit export/migration; audit-triggered scans bounded. |
| A23 | **CNT-01 fixed**; hardening opportunities recorded | Rules/client payload alignment verified; owner-metadata typing remains improvement. |
| A24 | **DEP-01 fixed**; supply chain verified; **OPS-01 fixed** | Actions SHA-pinned, least privilege, protected release env, predeploy guards, CI self-tests pass; prod audit now 0. |
| A25 | No confirmed defect; test gap recorded | axe 0 violations (16 combos + accents + zoom); modals not axe-scanned; Compose semantics tests pass; TalkBack partial (environment). |
| A26 | **QA-04/SEC-03 fixed**; SEC-04/DOM-05 deferred | Unbounded paginated exports; timeZone + rev now parity; Android consistency check remains residual. |
| A27 | **DOM-01 fixed**; other analytics labelled/accepted | Recovery uses day docs + stamps; life-minutes labelled population estimate; today/yesterday readout honest. |
| A28 | Improvement opportunity (recorded) | No token/password/email logging; raw error text in a few surfaces; local logs may contain IDs (`PRIVACY.md`). |
| A29 | Accepted trade-off / documented | Feasible but incompatible with current/sideloaded clients; no forced update; no authorization gain; do not enable. |
| A30 | Documented limitation | EUR-only, documented in README; no currency field. |
| A31 | Modernization complete; no action | AGP 9.5.3, Kotlin 2.5.0, Compose MP 1.13, compileSdk 37.1, Gradle 9.9.3; all builds pass. |
| A32 | Documented limitation; consistent | iOS not a target: `Main.ios.kt` unsupported gate, README/PRIVACY consistent; shared/Compose iOS compile in CI; linking needs macOS. |

## E. Rejected / false-positive claims check

- **"Cross-user access via rules"** — no path found; 141 rules tests and static cross-check of every write shape.
- **"DOM-03 lost update"** — refuted by the rules lease (new emulator assertions); stale comment in the base code was the source of the claim.
- **"Recovery minutes off-by-one / DST bug"** — 312 DST/zone vectors and 6,480 client-vs-server vectors matched; the real defect was DOM-01 semantics.
- **"Tests pass because assertions are weakened"** — review found 650 base tests; this pass added 33 web unit + 9 contract + 10 rules + 10 emulator + Kotlin tests; no test was skipped/disabled; coverage re-run recorded.
- **"App Check missing is a vulnerability"** — documented trade-off; enabling would break released/sideloaded clients and does not protect against the owner.
