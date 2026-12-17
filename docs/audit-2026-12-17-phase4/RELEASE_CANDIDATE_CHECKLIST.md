# Release candidate checklist — proposed v1.0.25 (Spark / LEGACY)

| Field | Value |
|---|---|
| Proposed version | **1.0.25** (Android `versionName 1.0.25`, derived `versionCode 10025`) |
| Tag availability | `v1.0.25` not present at preparation; human operator must re-confirm before release |
| Candidate commit | **Superseded candidate:** `80a39ce` (Phase 4 initial). **Corrected candidate:** recorded in `CANDIDATE_COMMIT.txt` / `evidence/git-log.txt` (final content commit after RC-01/RC-02; metadata commit adds the recorded hash). |
| Branch | `audit/2026-12-17` (local only; not pushed) |
| Baseline | `f83c11a`; Phase 3 final `8a081bc`; Phase 4 commits on top |
| Release notes | `.github/release-notes/v1.0.25.md` + `RELEASE_NOTES.md` (advisory included) |
| Product decision | `PRODUCT_DECISION_IR02.md` — IR-02-A APPROVED 2026-12-17 |

## 1. Functional / implementation gates

- [x] Approved IR-02-A privacy-priority deletion implemented; no importer,
      recovery DB, offline outbox, downgrade cache or persistence re-enabled.
- [x] Explicit pending-mutation inspection `NONE`/`DETECTED`/`UNKNOWN`; unknown
      never treated as zero; multi-DB confirmed-vs-incomplete preserved; no
      payload/path/UID/email read or logged; rows are diagnostic only.
- [x] Cleanup result distinguishes `NOTHING_TO_DO`/`REMOVED`/`INCOMPLETE`;
      removal confirmed by filesystem re-scan; `clearPersistence` secondary;
      failure leaves `INCOMPLETE`, never blocks launch, retries next startup;
      retry verified on-device.
- [x] One-time Android upgrade notice: shown for DETECTED/UNKNOWN, failures and
      interrupted upgrades; retry copy when files remain; no notice on clean
      install/synchronized clean upgrades; persisted across restart; OK
      acknowledges; one-time; never changes cleanup policy; English resources
      (only supported language); Robolectric UI tests.
- [x] **RC-01:** pre-deletion notice marker persisted with synchronous
      `commit()` before destructive cleanup; persistence failure explicitly
      reported and deletion policy preserved; no in-memory durability claim;
      interruption-window and persistence-failure tests.
- [x] **RC-02:** failed directory/framework listing distinguished from confirmed
      absence; incomplete scan yields `INCOMPLETE`/retry/notice, never
      `NOTHING_TO_DO` or `REMOVED`; pure + on-device regression tests.
- [x] Cleanup before normal Firestore client init (`TabakApp` order verified).
- [x] Backup/restore config checked: `allowBackup=false`,
      `fullBackupContent=false`, data extraction excludes root/sharedpref/
      database/file; restored matching cache handled by same startup cleanup.
- [x] Phase 3 statuses updated with traceable BLOCKED → ACCEPTED RESIDUAL RISK;
      historical records preserved; data loss never classified FIXED AND
      VERIFIED.
- [x] Release notes and pre-upgrade advisory prepared; no promises that updates
      can be prevented or sync guaranteed.
- [x] Release config: Option B unreachable in intended production config (web
      flag unset; server financialMode locked LEGACY by rules; no functions/
      Blaze/App Check). OB-1…OB-17 untouched.
- [x] No production access, push, merge, tag, release, deployment or production
      signing performed.

## 2. Verification matrix (final implementation)

- [x] Web lint clean; unit **709/709**; contract **96/96**; rules+emulator
      **257/257** (JUnit 257); coverage (result in matrix); build OK; PWA
      **27/27**; a11y **0** violations; prod audit **0**.
- [x] Functions unit **77/77**; emulator integration **30/30**; audit 0
      high/critical, 7 moderate (`npm audit fix` available, not applied).
- [x] Shared host **291/291** (+13 RC tests); compose host **90/90**; androidApp
      **2/2**; Android lint 0 errors/8 warnings + debug/release builds; iOS klib
      compile OK (18 s; unchanged common code) (see matrix).
- [x] Android instrumentation **54/54**, failures/errors/skips 0,
      **GATE: PASS**, pinned to `emulator-5554` (no physical device).
- [x] Real emulator-only v1.0.24 upgrade rerun: pending/clean/failure/notice,
      server preservation, memory-only new writes, offline startup (evidence in
      `evidence/ir02a-*`, `legacy-*`); sign-out/account switch/deletion carried
      from Phase 3 real AVD evidence + Phase 4 prefs/auth preservation tests
      (full UI script not repeated end-to-end on Phase 4 candidate; documented).
- [x] CI helper self-tests, 28 action pins, lockfile, `git diff --check`.

## 3. Release candidate package

- [x] `PRODUCT_DECISION_IR02.md`, `FINAL_IMPLEMENTATION_SUMMARY.md`,
      `FINAL_VERIFICATION_MATRIX.md`, `RELEASE_NOTES.md`,
      `RELEASE_CANDIDATE_CHECKLIST.md`, `DEPLOYMENT_RUNBOOK.md`,
      `ROLLBACK_RUNBOOK.md`, `POST_RELEASE_MONITORING.md`,
      `ACCEPTED_RESIDUAL_RISKS.md`, `FINAL_RELEASE_VERDICT.md`.
- [x] `final-qualification.diff` (`8a081bc..candidate`),
      `complete-remediation.diff` (`f83c11a..candidate`).
- [x] Evidence: raw logs, JUnit XML, coverage, UI notice verification, real
      upgrade logs/screenshots, env/git, APK hashes, legacy build patch; no raw
      legacy cache contents, credentials, signing keys, generated APKs or
      sensitive logs committed.
- [x] Git status clean; `git diff --check` clean; local commits prepared.
- [x] ZIP built; SHA-256 recorded in final response.

## 4. Human-only gates before production (not executed)

- [ ] Production config checks (operator; `DEPLOYMENT_RUNBOOK.md` §2).
- [ ] Push candidate; CI green on exact commit; protected merge; CI on actual
      release commit.
- [ ] Publish pre-upgrade advisory through existing channels.
- [ ] Rules deploy + verification; web deploy + verification; signed Android
      release via protected workflow; staged rollout (unsupported by existing
      GitHub Releases channel — document limitation); monitoring.
- [ ] Separate approvals for residual risks not covered by IR-02-A
      (`ACCEPTED_RESIDUAL_RISKS.md`).
