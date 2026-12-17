# 13 — Residual risks (Phase 2)

Only risks remaining after Phase 2 are listed. Phase 2 closed the Phase 1
revision-reset, malformed-rev, rules-rollback, Android legacy-cache and
instrumentation-misdiagnosis items; it did not attempt Option B activation.

## Active (Spark / LEGACY) release

| # | Risk | Sev | Status | Evidence / mitigation | Next step |
|---|---|---|---|---|---|
| R-01 | **Owner self-forgery on Spark** — modified client can rewrite own totals; rules cannot recompute money | Medium | Accepted residual | `SECURITY.md`; unchanged; cross-user isolation holds | Option B (Blaze) or trusted boundary; product decision |
| R-02 | **No App Check / API-key-only abuse resistance** | Medium | Accepted residual | Deliberate; enabling would break current/sideloaded clients | Revisit only with forced-update strategy |
| R-03 | **Permanent UID tombstone**; locked-account deletion needs undeployed callable | Low | Accepted/documented | `PRIVACY.md`; no locked production accounts | Option B activation item |
| R-04 | **No durable offline outbox**; process death loses unacknowledged optimistic taps; web offline config edits in-memory | Medium | Accepted product limit | README/SECURITY; Android cache now memory-only | Product decision |
| R-05 | **Revision-reset transient** — up to 1.5 s under/over-count when legacy v1.0.6/v1.0.7 overwrites a day or a stale snapshot arrives after settlement | Low | Accepted trade-off (bounded) | 02; tests pin convergence; server authoritative | Could lower grace or add server metadata in future |
| R-06 | **No server-side monotonic rev** while v1.0.6/v1.0.7 write; rules allow null/removal for compatibility | Low | Accepted compatibility limit | 02/03; current client tolerates reset | Drop support for v1.0.6/v1.0.7 only with product sign-off |
| R-07 | **Kotlin does not use `fromCache` metadata** for rev bookkeeping; malformed `rev` day decode refuses | Low | Accepted (memory-only cache; no released producer of malformed rev) | 08 P2-10/P2-11; web repairs malformed | Optional metadata-aware flow/lenient serializer |
| R-08 | **Rules malformed-rev repair only via web/current write**; malformed `before.rev` still causes old-rules evaluation errors; some denied rev updates fail via expression budget | Low | Accepted/documented | 03/05; old rules rollback unsupported anyway | Forward-only rules |
| R-09 | **Legacy v1.0.6/v1.0.7 full replace drops newer fields** (`rev`, `updatedTrackerId`, etc.) | Low (pre-existing) | Accepted legacy LWW | 02/03; reset handled | Minimum-client-version policy if desired |
| R-10 | **Real-APK upgrade verification for Android cache cleanup** not executed locally (synthetic on-device test passes; Gradle instrumentation + JUnit gate pass 38/38) | Low | FIXED BUT NOT VERIFIED (upgrade path) | 04/10; cleanup runs before Koin; real files test passes | Run on a device/CI with seeded v1.0.24 cache |
| R-11 | **Logical deletion ≠ secure erase**; cache/file deletion does not sanitise flash/backups | Info | Documented limitation | 04; matches SDK semantics; OS file-based encryption | Document in PRIVACY if desired |
| R-12 | **Two demo project IDs** (`demo-takabpp-test` in functions-lane script/`ci.yml` vs `demo-tabakpp-test` in the Android lane) — mixing yields a Functions 404 while Firestore still serves data | Low (tooling) | Accepted residual (documented) | 07; `firestore-debug.log` warning; migration allowlist both | Unify IDs / preflight check |
| R-13 | **Coverage non-gating**; UI root partially covered; Option B paths largely uncovered | Low | Accepted; improved vs base | 11; recommend targeted thresholds | Add targeted coverage thresholds |
| R-14 | **Spark quota worst case** (~1,620 reads/cold start with 1200 logs/400 days) | Low–Medium | Accepted | Phase 1 09 | Reduce windows if quota pressure |
| R-15 | **No on-device startup/render profiling**; no TalkBack/VoiceOver/real Safari; PWA suite Chromium-only | Low | Verification limit | 10 | Manual/device pass |
| R-16 | **Single-flight tracker cap**; cross-device 9th tracker fails closed at next day write | Low | Accepted | Rules/client | Product |
| R-17 | **CSV Unicode/BOM neutralization**; tiny-price scientific CSV; malformed-date ordering; JSON edge parity (Phase 1 DOM-08/QA-O1) | Info | Deferred improvement | Phase 1 10/13 | Shared formatter/hardening |
| R-18 | **LEGACY manual create/counter retry idempotency** (DOM-09) | Low | Accepted; no auto-retry | Phase 1 | Receipts only if needed |
| R-19 | **Web console logs SDK error objects** (devtools only) | Info | Accepted/documented | Phase 1 A28 | Redacting logger |
| R-20 | **Android `clearLocalCache()` remains best-effort** (can't clear running client); startup sweep is the real erasure layer | Info | Documented | 04 | Fine |
| R-21 | **Option B activation blockers** OB-1…OB-17 (incl. P1 migration/open-day, `__fromConfig`, tracker-delete/manual-log, D4 full callable, deleting guard, rollback shapes) | P1/P2 dormant | **Unresolved; activation forbidden** | 06, 08B | Close all blockers before any Option B activation |
| R-22 | **Pre-existing item DOM-04 client Option B dry-run divergence; DOM-05 Android export consistency; SEC-04** | Low/P3 | Deferred Phase 1 | Phase 1 10 | Before Option B / next pass |
| R-23 | **iOS not a release target** (klib compiles; no Xcode link/runtime) | Info | Documented | 10; CI | Keep consistent |

## Statement

No P0 or active-path P1 defect remains open after Phase 2. The release is
**conditionally ready** for the Spark/LEGACY scope subject to the verification
conditions in 14; it is **not** ready for Option B activation, and it is not
claimed "secure", "defect-free" or "production-ready" in an absolute sense.
