# Final release verdicts — Phase 4 / proposed v1.0.25

Decision ID for the accepted trade-off: **IR-02-A (APPROVED 2026-12-17)** —
privacy-priority deletion; see `PRODUCT_DECISION_IR02.md`. This approval
**replaces the Phase 3 BLOCKED condition** for IR-02 pending legacy mutations,
which is now **ACCEPTED RESIDUAL RISK**. The accepted data loss is never
classified FIXED AND VERIFIED or data preservation. The privacy cleanup itself
is **FIXED AND VERIFIED, subject to the supplied verification scope**.
Phase 3 records are preserved with a traceable transition note.

## A. LOCAL RELEASE-CANDIDATE QUALIFICATION: **GO**

The **corrected candidate content commit** (recorded in `CANDIDATE_COMMIT.txt` /
`evidence/git-log.txt`; supersedes initial candidate `80a39ce`; final metadata
commit adds that file and generated diffs) is locally qualified for
release-candidate review:

- IR-02-A is implemented as approved: explicit `NONE`/`DETECTED`/`UNKNOWN`
  inspection (never treating unknown as zero; confirmed detection and incomplete
  inspection preserved per database), `NOTHING_TO_DO`/`REMOVED`/`INCOMPLETE`
  outcomes confirmed by filesystem re-scan, retry-on-next-start failure handling
  that never blocks launch, privacy-safe logging, three-boolean notice state,
  and a one-time accessible localized Android upgrade notice (retry variant,
  interrupted-upgrade persistence, one-time acknowledgement).
- Phase 1–3 fixes preserved; no importer/recovery DB/outbox/downgrade cache;
  persistence remains memory-only; no unrelated databases/files/prefs/auth
  deleted; synchronized server data preserved.
- Complete local verification matrix green on the final implementation:
  - Web: lint 0/0; unit **709/709**; contract **96/96**; rules+emulator
    **257/257** (final JUnit 257); coverage **72.18/65.79/66.36/75.57**; build
    OK; PWA **27/27**; a11y **0** violations; prod audit **0**.
  - Functions: unit **77/77**; emulator integration **30/30**; 0 high/critical,
    7 moderate (`npm audit fix` available, not applied).
  - Kotlin/Android: shared host **291/291** (RC re-run), compose host **90/90**,
    androidApp **2/2**; lint 0 errors/8 warnings; debug + release APK compiled;
    iOS klib compile OK (unchanged common code; compile only, not iOS
    qualification).
  - Android instrumentation: **54/54**, failures/errors/skips 0,
    **GATE: PASS** on `emulator-5554` (`ANDROID_SERIAL` pinned; no physical
    device; AVD killed and verified gone).
  - **RC-01/RC-02 corrections verified:** synchronous `commit()` pre-deletion
    marker with disk-persisted interruption test and explicit persistence-failure
    handling; failed directory listing distinguished from confirmed absence and
    reported `INCOMPLETE`/retry/notice, never `NOTHING_TO_DO`/`REMOVED`. The
    approved IR-02-A deletion policy is unchanged; no new feature/architecture.
  - Real emulator-only v1.0.24 upgrade scenarios repeated: pending-write loss
    reproduced (3 queued rows, intentionally removed), **notice shown**;
    synchronized clean upgrade **no notice**; read-only-dir failure →
    **INCOMPLETE** + retry notice → retry **REMOVED** and no repeat notice;
    offline startup clean; DB/sidecars removed; server data preserved; new
    writes kept `databases/` empty.
  - Release notes + pre-upgrade advisory prepared (`.github/release-notes/v1.0.25.md`,
    `RELEASE_NOTES.md`); version proposed **1.0.25** / versionCode **10025**
    (tag not present).
  - CI helper self-tests, 28 action pins, lockfile, release-note file,
    `git diff --check` pass; working tree clean; diffs recorded.
- No active-path P0/P1 defect was found. Remaining items are documented
  limitations or separate human approvals (`ACCEPTED_RESIDUAL_RISKS.md`).

If any active-path P0/P1 is discovered in review/CI, or the approved IR-02-A
policy is not reflected in the candidate, this becomes **NO-GO** for the
candidate until fixed.

## B. PRODUCTION DEPLOYMENT: **CONDITIONAL GO**

Production rollout of the proposed v1.0.25 is **CONDITIONAL GO**, not an
unconditional GO. Conditions (all required; `DEPLOYMENT_RUNBOOK.md`):

1. **Product decision recorded** — `PRODUCT_DECISION_IR02.md` (IR-02-A,
   APPROVED 2026-12-17) is part of the candidate; no further architectural
   decision is reopened.
2. **Final implementation and notice verified** — local matrix + real upgrade
   rerun evidence in this package; notice UI verified in Robolectric tests and
   on the AVD.
3. **Human review of the final diff/candidate** —
   `final-qualification.diff` (`8a081bc..candidate`) and
   `complete-remediation.diff` (`f83c11a..candidate`).
4. **Authorised push + CI green on the exact release commit** — both `ci.yml`
   and `android-integration.yml` must succeed on the pushed commit
   (`check-release-ci.py` enforces this; Android instrumentation must run on an
   emulator/managed device, never a physical device). After merge, verify CI on
   the actual `main` release commit if it differs from the candidate.
5. **Release notes ready and advisory published before rollout** — the
   pre-upgrade advisory must be published through existing channels where
   available; do not promise automatic updates can be prevented or sync
   guaranteed.
6. **Production configuration confirmed by the human operator** — project
   `tabakpp-ff036` remains Spark/LEGACY; `VITE_OPTION_B_LEDGER` unset/disabled
   in the hosting build; no account is `MIGRATING`/`OPTION_B`; no Cloud
   Functions deployment or App Check enforcement; backup config as verified;
   signing only through protected release environment. (Production access was
   not available to this audit.)
7. **Outstanding residual-risk approvals recorded** — only IR-02-A is approved
   by the supplied decision; rows in `ACCEPTED_RESIDUAL_RISKS.md` marked
   "requires separate human approval" must be accepted by the appropriate
   human owner or otherwise resolved before rollout (Spark owner self-forgery,
   no App Check, tombstones, no durable offline outbox, reconnect verification,
   emulator-only legacy upgrade limitation, functions advisories, accessibility/
   device coverage, exceptional filesystem failures, staged-rollout limitation).
8. **Ordered deployment and verification** — rules first → smoke tests → web →
   verify → signed Android via protected `release-android.yml` → advisory/
   monitoring → complete tagging/publication via human workflows. Rollback per
   `ROLLBACK_RUNBOOK.md`: retain revision-compatible rules; never restore
   v1.0.24 rules while rev-bearing docs exist; no `rev` scrub; no legacy cache
   restore; no claim downgrade recovers deleted pending mutations.
9. **Staged rollout limitation documented** — existing distribution is GitHub
   Releases APK + checksum; there is no Play Store/staged-rollout
   infrastructure. The operator must not claim staged rollout; mitigate with
   advisory-first publication and phased announcement/monitoring.
10. **Post-release monitoring** per `POST_RELEASE_MONITORING.md`, using existing
    authorised channels only, privacy-preserving aggregates, no new telemetry.

### Flip conditions for production

- CI fails on the exact release commit, or the acceptance workflows are missing
  for that SHA → **NO-GO** until green/re-run.
- Any active-path P0/P1 (data loss/corruption of synchronized data, account
  isolation/auth failure, startup crash spike, Option B unexpectedly active) →
  **NO-GO** / rollback assessment.
- Advisory/release notes not ready or production config not confirmed →
  **CONDITIONAL GO until completed**; do not start rollout.
- Option B activation, Functions/Blaze/App Check deployment, schema migration,
  `rev` scrub or legacy-rules restore → outside this release; must not proceed.
- If the organisation requires real Play/real-device upgrade verification,
  full automated reconnect/timer testing, or forensic secure-erasure guarantees
  before rollout, those are additional human gates; they are not claimed here
  (see `ACCEPTED_RESIDUAL_RISKS.md`).

## Evidence summary

`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`,
`RELEASE_CANDIDATE_CHECKLIST.md`, `PRODUCT_DECISION_IR02.md`,
`ACCEPTED_RESIDUAL_RISKS.md`, `DEPLOYMENT_RUNBOOK.md`, `ROLLBACK_RUNBOOK.md`,
`POST_RELEASE_MONITORING.md`, `RELEASE_NOTES.md`, `evidence/`,
`final-qualification.diff`, `complete-remediation.diff`, `CANDIDATE_COMMIT.txt`,
and the ZIP checksum reported with the package. No unexecuted test is reported
as passing; accepted data loss is not relabelled as preservation.
