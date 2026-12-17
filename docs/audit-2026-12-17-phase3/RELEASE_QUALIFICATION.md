# Phase 3 — Final release qualification (Spark / LEGACY)

> **Phase 4 status transition (2026-12-17) — supersedes the status/condition below:** the product owner explicitly approved **IR-02-A (privacy-priority deletion)** on 2026-12-17 (`../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`). Phase 3's historical record is preserved; the IR-02 pending-legacy-mutations item transitions **BLOCKED → ACCEPTED RESIDUAL RISK** and the IR-02 privacy cleanup is **FIXED AND VERIFIED** in the Phase 4 release candidate, subject to the Phase 4 verification scope (`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`, `FINAL_RELEASE_VERDICT.md` in `../audit-2026-12-17-phase4/`). The accepted data-loss trade-off is never classified as FIXED AND VERIFIED. The Phase 4 release candidate adds detection semantics, failure/retry reporting and a localized one-time Android upgrade notice. The Phase 3 verdict is superseded by the Phase 4 verdict.

Repository: `tabakpp` · baseline `f83c11a` (v1.0.24) · Phase 2 reviewed HEAD
`6234930` · branch `audit/2026-12-17` · Phase 3 commits on top of `6234930`
(see `evidence/git-log.txt`; final HEAD recorded there). Nothing pushed, merged,
tagged, released or deployed. No production access. No Blaze, App Check,
Functions deployment or Option B activation.

## 1. Scope and approach

This is a targeted release qualification, not a new full audit. It resolves the
five independent-review findings IR-01…IR-05, re-checks release configuration
(Option B unreachable under intended production settings), and reruns the full
verification matrix after the functional changes. Phase 2's dormant Option B
backlog (OB-1…OB-17) was **not** remediated and remains an activation blocker.

## 2. Independent-review findings

| IR | Result | Summary |
|---|---|---|
| IR-01 | **FIXED AND VERIFIED** (with bounded-fallback residuals) | Real SDK proves `includeMetadataChanges` is required for metadata-only server confirmation, and `fromCache:false` can still be a local pending snapshot. Web now requests metadata changes and requires `fromCache === false && hasPendingWrites === false`; Kotlin uses `snapshots(true)` + `DaySnapshot` and ignores cache/pending. Real-SDK emulator tests + Android instrumentation verify pending → server confirmation; cached/pending ignored; delayed confirmation falls back to the last server snapshot (no 1500 ms freshness claim). |
| IR-02 | **BLOCKED** (pending-write product decision); real cache/upgrade aspects **FIXED AND VERIFIED** | Emulator-only v1.0.24 build generated a real Firestore SQLite cache; clean/pending/failure/retry upgrades, sign-out, account switch, deletion and offline restart were exercised on the AVD. Pending plain offline writes are reachable (3 observed in `document_mutations`), cannot be replayed by the new client, and are deleted with the legacy DB (privacy priority). Cleanup now detects/logs the pending count; the exact trade-off and options require product sign-off. |
| IR-03 | **FIXED AND VERIFIED** | Strict revision contract shared by Web/Kotlin/rules: only actual whole numbers 1…1e9 valid; numeric strings/booleans/fractions/≤0/>1e9 normalise to 0/repair to 1; ceiling wraps to 1; Kotlin Int/Long overflow safe. Verified through real mutation methods on emulator (web 15, Android 11+2 cases), rules tests, Kotlin unit tests. No migration. |
| IR-04 | **FIXED AND VERIFIED** | Replaced the mislabelled test with genuine reverse-order completion (asserts intermediate 8, final 7, pending-ledger cleanup and follow-up decrement); added overcount and undercount transient decrement tests. |
| IR-05 | **FIXED AND VERIFIED** | Final JUnit XML 257 tests; stale README/JUnit/700/coverage-regression/functions-audit claims corrected; Phase 2 evidence updated; final evidence archived. |

Detailed evidence: `IR_FINDINGS_RESOLUTION.md`,
`ANDROID_REAL_UPGRADE_VERIFICATION.md`, `FINAL_VERIFICATION_MATRIX.md`.

## 3. Release configuration

- **Web Option B gate:** `VITE_OPTION_B_LEDGER` is unset in `.env.local`, no CI
  workflow sets it, `.env.example`/`.env.staging.example` leave it unset/commented;
  `isLedgerEnabled()`/`isTrustedWriteEnabled()` require the literal value `1`;
  server `financialMode` must also be `OPTION_B` (checked by server/caller).
- **Android Option B gate:** `optionBLedgerEnabled = true` does **not** activate
  Option B alone — `optionBActive(uid)` requires server
  `financialMode == "OPTION_B"`. `financialMode` is locked by rules: profiles are
  created `LEGACY` only, clients cannot change it (Admin SDK/trusted migration
  only), and MIGRATING/OPTION_B accounts are denied direct financial writes.
- **Deployment state:** no Functions deployment, no Blaze, no App Check, no
  production access; without the trusted migration/Admin write, no account can
  reach MIGRATING/OPTION_B, so dormant Option B code is **unreachable** in the
  intended Spark/LEGACY production configuration.
- **Residual:** if an operator later runs the trusted migration
  (Admin SDK) and deploys Functions/Blaze, the dormant OB-1…OB-17 defects become
  reachable. Option B must remain disabled; this is an activation backlog, not a
  release blocker for the Spark/LEGACY release.

## 4. Verification matrix (high level)

Full table: `FINAL_VERIFICATION_MATRIX.md`. All executed on the final tree.

- Web: lint clean; unit **709/709**; contract 96/96; rules+emulator **257/257**
  with final JUnit XML; coverage **72.18/65.79/66.36/75.57**; build
  45 precache/2291 KiB; PWA **27/27** (clean retry after a Chromium launch
  timeout); a11y 0 violations/16 combos; prod audit 0.
- Functions: unit **77/77**; emulator integration **30/30**; audit 0
  high/critical, 7 moderate with `npm audit fix` available (not applied).
- Android/Kotlin: shared host **262/262**, compose **86/86**, androidApp **2/2**;
  lint 0 errors/8 warnings; debug + release APK built; iOS klib compile
  **BUILD SUCCESSFUL**; Android instrumentation **41/41** with **GATE: PASS**.
- IR-02: real legacy v1.0.24 emulator build; real SQLite cache; clean, pending,
  failure and retry upgrades; sign-out/switch/delete/offline-restart; new write
  keeps cache memory-only.
- CI helper self-tests, action pins, lockfile, whitespace checks: pass.

## 5. What is new vs Phase 2

- Web: `includeMetadataChanges` + strict server-confirmed predicate; strict
  revision normalisation/ceiling; corrected/added regression tests.
- Kotlin: `DaySnapshot` metadata flow + `snapshots(true)`; raw-value lenient
  rev serializer + shared ceiling/overflow helpers; new unit/instrumentation
  tests; dependency added only for the internal raw decoder value
  (`firebase-common-internal`, same pinned GitLive version).
- Android: `LegacyFirestoreCacheCleanup` now counts and logs pending legacy
  mutations before deletion (privacy-priority trade-off documented).
- Tests/evidence: 7 new web unit tests, 22 new rules/emulator tests, 3 new
  Android instrumentation tests, 2 new Kotlin VM tests, 6 rev unit tests;
  corrected Phase 2 evidence claims; real upgrade evidence.

## 6. Conditions for release

1. **Product decision on IR-02 pending writes** — explicitly accept
   privacy-priority deletion of unsynchronised legacy edits (Option A), with
   release-note/user notice, or choose an alternative (B/C/D) before shipping.
2. **CI green on the final pushed commit** (local full matrix passed; branch not
   pushed). CI must run rules/emulator, Android instrumentation + JUnit gate,
   mobile task, iOS compile, web/PWA/a11y and functions suites.
3. **Option B remains disabled** (`VITE_OPTION_B_LEDGER` unset; no
   `financialMode=OPTION_B` accounts; no Functions/Blaze deploy). OB-1…OB-17
   remain a separate activation backlog.
4. **Accepted residuals acknowledged:** bounded grace fallback (not freshness
   SLA; background timer throttling), reconnect probe limitation, owner
   self-forgery on Spark, no App Check, permanent tombstone, no durable offline
   outbox, phase-2 dormant `rev` residuals, non-gating coverage, dual demo IDs,
   iOS not a release target, PWA/chromium-only a11y.
5. **Deploy rules first, then web, then Android; never restore v1.0.24 rules
   while rev-bearing documents exist** (Phase 2 runbook, unchanged).
6. **Release signing via protected workflow**; version/tag/release human-owned.

## 7. Deliverables

`RELEASE_QUALIFICATION.md`, `IR_FINDINGS_RESOLUTION.md`,
`ANDROID_REAL_UPGRADE_VERIFICATION.md`, `FINAL_VERIFICATION_MATRIX.md`,
`FINAL_RELEASE_CHECKLIST.md`, `FINAL_RELEASE_VERDICT.md`, `phase3-only.diff`,
`complete-remediation.diff`, `evidence/` (raw logs, JUnit XML, clover,
screenshots, SQLite copy, server snapshots, legacy patch/APK hashes, env/git),
plus the Phase 3 ZIP.
