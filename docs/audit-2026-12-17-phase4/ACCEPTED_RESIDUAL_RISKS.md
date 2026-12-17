# Accepted and outstanding residual risks (Phase 4 release candidate)

The IR-02-A approval covers **only** the intentional removal of unsynchronised
legacy Android offline edits described in `PRODUCT_DECISION_IR02.md`. It is not
expanded to accept unrelated risks. Risks below are either covered by that
explicit approval or flagged as **requires separate human approval** /
**documented limitation**.

| # | Risk / limitation | Status | Notes / owner |
|---|---|---|---|
| R-01 | **Intentional loss of unsynchronised legacy Android offline edits** (tracker config, profile, avatar; any plain-write queue stored only in the legacy Firestore SQLite cache). Row counts are diagnostic only. | **ACCEPTED RESIDUAL RISK under IR-02-A (APPROVED 2026-12-17)** | Product owner explicitly approved privacy-priority deletion. Never described as data preservation or FIXED AND VERIFIED. Mitigations: pre-upgrade advisory + one-time notice + detection log. Not recoverable after deletion. |
| R-02 | **No durable offline outbox** on supported updated clients; mutations require connectivity (normal offline error/retry). | **Requires separate human approval if accepted as product policy** (existing Phase 1–3 residual, unchanged) | Memory-only persistence retained; no outbox introduced. |
| R-03 | **1500 ms optimistic overlay fallback is not a server-freshness SLA**; delayed confirmation can show the last server snapshot until it arrives; background browser timer throttling may delay the fallback. | **Requires separate human approval / accepted technical limitation** (carried from Phase 3) | Documented and tested as bounded fallback; no claim of freshness within 1500 ms. |
| R-04 | **Incomplete automated real-SDK reconnect-cycle verification** (`disableNetwork`→`enableNetwork` did not complete in the rules-unit harness); covered by cache/pending probes and hook tests. | **Documented verification limitation; requires separate human approval if a full automated reconnect gate is required** | Manual/CI browser reconnect check recommended. |
| R-05 | **Spark owner self-forgery**: a modified client can rewrite its own totals; rules cannot recompute money. | **Requires separate human approval** (pre-existing product risk; unchanged) | Only Option B trusted boundary addresses it; out of scope. |
| R-06 | **No App Check**: API-key-only abuse resistance. | **Requires separate human approval** (pre-existing; unchanged) | Enabling would break current/sideloaded clients; absent from release config. |
| R-07 | **Permanent UID tombstone**; locked-account deletion recovery requires an undeployed callable. | **Requires separate human approval** (pre-existing privacy/product trade-off; unchanged) | Documented in PRIVACY/SECURITY. |
| R-08 | **Emulator-only legacy APK qualification**: real upgrade was exercised with a minimally patched emulator-only v1.0.24 build on an AVD, not a production Play/real-device install. | **Documented verification limitation; human operator/CI device check recommended before rollout** | Legacy patch archived; real SDK cache/SQLite and old repository write paths were used. |
| R-09 | **Native iOS runtime not qualified**; only Kotlin library compilation is verified. | **Documented limitation** (iOS is not a release target; no iOS app) | Do not represent klib compile as iOS release qualification. |
| R-10 | **Functions 7 moderate dependency advisories** remain; `npm audit fix` available but not applied (unrelated upgrade prohibited in this release). | **Requires separate human approval / scheduled dependency work** | 0 high/critical; functions are not deployed in Spark release. |
| R-11 | **Accessibility/device coverage limits**: automated axe/Chromium PWA checks and Compose host UI tests only; no manual TalkBack/VoiceOver/Safari/real-device matrix. | **Documented limitation; separately approve any device-specific rollout gate** | Notice uses Material3 AlertDialog + string resources; Robolectric UI tests cover content/OK/one-time/retry. |
| R-12 | **Exceptional filesystem deletion failures** beyond a read-only databases directory (e.g., storage corruption, SELinux denial, ENOSPC, process death mid-delete) may leave matching legacy files; cleanup reports INCOMPLETE and retries on next startup, never blocks launch. | **Documented residual risk; requires separate human approval for forensic-grade erasure expectations** | Ordinary filesystem deletion is not secure erasure; flash/backups/OS copies out of scope. Only readable/expected schema was classified; unknown is never treated as zero. |
| R-13 | **Cleanup failure user notice**: if deletion fails, the notice tells the user data could not be removed yet and will be retried; retry happens silently after acknowledgement. | Accepted behaviour under IR-02-A implementation | One-time notice; acknowledgement does not change policy. |
| R-14 | **Interrupted upgrade**: provisional notice state is written before deletion; next launch shows an accurate notice (possibly base variant once cleanup completes). | Accepted behaviour; covered by state/instrumentation tests | Not a guarantee against arbitrary storage-loss/corruption. |
| R-15 | **No staged Android rollout infrastructure**: distribution is GitHub Releases APK + checksum; no Play Store staged rollout support. | **Documented release-process limitation** | Human operator must plan announcement/monitoring; app cannot be remotely staged. |
| R-16 | **PWA update propagation**: existing NetworkFirst policy; users may receive update on next load; no forced update. | **Documented behavior** | Advisory should be published before rollout. |
| R-17 | **Dormant Option B defects OB-1…OB-17** remain out of scope; Option B must stay disabled. | **Separate activation backlog; not accepted for activation** | No OB remediation in this release. |
| R-18 | **Dual demo project IDs** (`demo-tabakpp-test` Android lane vs `demo-takabpp-test` Functions lane) remain a tooling footgun. | **Documented tooling residual**; no production impact | Each CI lane internally consistent. |
| R-19 | **Coverage non-gating**, Phase 1 statement dip and `smokingCalculator.js` branch % dip (covered branches rose); tests increased in Phase 4. | **Documented residual** (Phase 3 IR-05 corrected) | Add targeted thresholds separately. |
| R-20 | **Real production configuration verification** (production remains LEGACY, Option B disabled, Spark plan, no functions/App Check deploy, backups) cannot be performed without production access. | **Assigned to human release operator** (`DEPLOYMENT_RUNBOOK.md` §2) | Audit made no production access; local/source checks only. |
| R-21 | **Cleanup does not delete non-Firestore databases or app data**; user files/prefs/auth are preserved by design. | Accepted design (invariant 8) | Tests verify unrelated files/prefs/Auth preserved. |
| R-22 | **No production signing/keys/credentials handled locally**; release APK must be built by protected workflow. | Human/CI gate | Local candidate build is unsigned debug/release for qualification only. |

## Product-owner approval status

- **IR-02-A (R-01) is approved** and is the only risk explicitly accepted by the
  supplied product-owner decision.
- All other rows remain documented limitations or **require separate human
  approval** before production rollout; none is silently accepted by this
  package.
