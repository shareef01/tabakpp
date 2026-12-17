# Deployment runbook — human-owned (Spark / LEGACY, proposed v1.0.25)

**This audit did not execute any production step.** All commands below are for
the authorised human release operator. Repository facts used: default Firebase
project `tabakpp-ff036` (`.firebaserc`), rules `firestore.rules` and hosting
`webApp/dist` (`firebase.json`), Android release workflow
`.github/workflows/release-android.yml` (manual `workflow_dispatch`, protected
`release` environment), acceptance workflows `ci.yml` and
`android-integration.yml`, release notes convention
`.github/release-notes/v<version>.md`, distribution of Android via GitHub
Releases APK + checksum (no Play Store / staged-rollout infrastructure in the
repository).

## 1. Candidate identity and prerequisites

- Proposed version: **1.0.25**; derived Android `versionCode 10025`; tag
  `v1.0.25` does **not** exist at preparation time. Confirm availability again
  before release:
  ```bash
  git tag -l 'v1.0.25'            # must print nothing
  git ls-remote --tags origin 'refs/tags/v1.0.25'   # must print nothing
  gh release view v1.0.25          # must not exist
  ```
- Candidate content commit: recorded in `CANDIDATE_COMMIT.txt` / `evidence/git-log.txt`
  (branch `audit/2026-12-17`). The release workflow must run from **`main`**
  (workflow_dispatch is sourced from the default branch and validates `main`
  HEAD).
- Local evidence: `FINAL_RELEASE_VERDICT.md`, `FINAL_VERIFICATION_MATRIX.md`,
  `RELEASE_CANDIDATE_CHECKLIST.md`, `evidence/`.
- No production access was used by the audit.

## 2. Production configuration checks (human operator, before merge)

Run with authorised operator credentials (do not paste secrets or user data into
tickets/logs):

1. **Option B web flag is unset** for the hosting build environment
   (`VITE_OPTION_B_LEDGER` must be unset or not `1`). Check existing hosting
   build secrets/CI and, after deploy, that the served bundle has Option B
   disabled. The repository CI sets no such flag; `.env.example` leaves it
   commented; local `.env.local` has it unset.
2. **No account is MIGRATING/OPTION_B** in production. Rules default to LEGACY
   and lock clients to LEGACY; verify via the existing operator tooling/Console
   that no user profile has `financialMode` MIGRATING/OPTION_B (do not export
   user data). If any exist, stop: Option B activation is out of scope.
3. **Spark plan, no Cloud Functions, no App Check enforcement**: Console →
   project `tabakpp-ff036`; Functions list empty; App Check not enforcing.
4. **Rules currently deployed** match the repository's pre-release rules
   (`firebase deploy --only firestore:rules --dry-run` shows only expected
   revision-compatible changes; verify in Console after deploy).
5. **Backup config**: production Android build must keep `allowBackup=false` and
   `dataExtractionRules` exclusions (source verified). Confirm the built APK
   manifest matches (`aapt2 dump xmltree` or `apkanalyzer`) before rollout.
6. **Signing/secrets**: release signing only via protected `release` environment
   in `release-android.yml`; never sign or handle keys locally.

Record the result of these checks in the release ticket. If any check fails,
stop and escalate.

## 3. Required sequence

1. **Product decision recorded** — `PRODUCT_DECISION_IR02.md` (IR-02-A,
   APPROVED, 2026-12-17) is part of the candidate.
2. **Final implementation and notice verified** — Phase 4 tests + real upgrade
   rerun evidence are in the candidate (`FINAL_VERIFICATION_MATRIX.md`).
3. **Complete local verification matrix green** — executed on the candidate;
   see matrix (or CI after push).
4. **Human review of final diff and candidate** — review
   `final-qualification.diff` (`8a081bc..candidate`),
   `complete-remediation.diff` (`f83c11a..candidate`), release notes and
   residual risks (`ACCEPTED_RESIDUAL_RISKS.md`).
5. **Authorised push of the candidate branch** — e.g. open a PR from
   `audit/2026-12-17` to `main` (no push was done by the audit).
6. **GitHub CI green on the exact candidate commit** — both main acceptance
   workflows must succeed for the pushed candidate SHA:
   `ci.yml` and `android-integration.yml` (release workflow's
   `check-release-ci.py` enforces this for push-to-main runs). Confirm:
   ```bash
   gh run list --workflow ci.yml --branch main --limit 5
   gh run list --workflow android-integration.yml --branch main --limit 5
   ```
   Instrumentation must run on an emulator/managed device, never a physical
   device (`ANDROID_SERIAL`/managed device).
7. **Human approval and protected merge** — merge PR to `main` via protected
   branch review. Do not fast-forward/force; keep commit SHA known.
8. **Verify CI on the actual resulting release commit if it differs from the
   candidate commit** — if merge creates a new commit (merge/squash), the exact
   `main` HEAD SHA must have both acceptance workflows green before release.
9. **Confirm production remains LEGACY and Option B disabled** (repeat §2 as
   needed; no functions deployed).
10. **Publish the pre-upgrade advisory** — before rollout, using existing
    channels where available: GitHub Release notes (draft/publish), pinned
    issue/README update, or existing user communication. Advisory text (do not
    promise automatic updates can be prevented or sync guaranteed):
    > Improved privacy protection by removing legacy locally stored Firestore data. Before updating, open tabak++ while connected to the internet and allow any offline changes to synchronize. Changes that have not synchronized before the update may be lost. Data already synchronized with your account is not deleted by this cleanup.
11. **Deploy updated revision-compatible Firestore rules** — from a clean
    checkout of the release commit with operator Firebase CLI auth:
    ```bash
    firebase use default              # tabakpp-ff036 (verify in output)
    firebase deploy --only firestore:rules
    ```
    Confirm no other targets deploy. This requires no Functions/Blaze/App Check.
12. **Verify rules deployment and approved smoke tests** — Console → Firestore →
    Rules matches `firestore.rules` at the release SHA; run the existing
    staging/emulator/owner smoke tests against production rules using a test
    account (read/write own day; cross-user denied; legacy field update with
    rev-bearing day allowed; malformed rev repair; no lock-out).
13. **Deploy updated Web/PWA client** — build with production env (Option B
    flag unset) and deploy via the existing hosting convention:
    ```bash
    cd webApp && npm ci && npm run build
    cd .. && firebase use default && firebase deploy --only hosting
    ```
    (The root `firebase.json` serves `webApp/dist`; `predeploy` runs
    `webApp/scripts/check-dist-config.mjs`.) Do not deploy Functions.
14. **Verify web functionality** — `https://tabakpp.web.app`: sign-in, counter
    increment/decrement, day rollover, export, settings; check PWA update
    behaviour; confirm no Option B/ledger UI and no callable calls.
15. **Produce signed Android release through the protected workflow** — after
    the release commit is on `main` and both acceptance workflows are green:
    GitHub Actions → **Release Android APK** → Run workflow (on `main`) with
    `version = 1.0.25`. The workflow validates the exact SHA, runs the full
    mobile suite, requires `.github/release-notes/v1.0.25.md`, signs in the
    protected environment, verifies the APK signature, generates the checksum,
    creates annotated tag `v1.0.25`, and creates the GitHub Release.
    Do **not** build/sign locally or create the tag manually.
16. **Start staged Android rollout if supported** — **limitation:** the
    repository's distribution channel is **GitHub Releases APK + checksum**;
    there is no Play Store listing or staged-rollout infrastructure in this
    repository. Staged rollout is therefore **not supported by existing
    infrastructure**. Mitigation: publish the advisory first, announce the
    release in phases if channels allow (e.g., release notes live but
    announcement delayed), and monitor before broad announcement. Do not claim
    staged rollout occurred.
17. **Monitor release health before expanding rollout** —
    `POST_RELEASE_MONITORING.md`; hold broader announcement until checks pass
    (counter sync, auth isolation, cleanup logs, crash stability, PWA update).
18. **Complete release tagging and publication through human-controlled
    workflows** — verify tag/release created by `release-android.yml`, signed
    APK + checksum attached, release notes contain the advisory. If resuming a
    partial release, use the workflow's existing resolve-release-tag resume
    path (never move/delete a tag).

## 4. Rollback

See `ROLLBACK_RUNBOOK.md`. Never restore v1.0.24 rules while rev-bearing docs
exist; never claim downgrade recovers deleted pending mutations; rolling back to
a persistence-enabled Android version may reintroduce disk-cache privacy risk.

## 5. What not to do

- No Option B/Blaze/Functions/App Check changes; no OB-1…OB-17 work.
- No schema migration, no `rev` scrub, no legacy-cache restore.
- No local production signing or credential handling.
- No direct production data edits; no production access by this audit.
