# Final release verdict — Phase 3 (Spark / LEGACY)

> **Phase 4 status transition (2026-12-17) — supersedes the status/condition below:** the product owner explicitly approved **IR-02-A (privacy-priority deletion)** on 2026-12-17 (`../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`). Phase 3's historical record is preserved; the IR-02 pending-legacy-mutations item transitions **BLOCKED → ACCEPTED RESIDUAL RISK** and the IR-02 privacy cleanup is **FIXED AND VERIFIED** in the Phase 4 release candidate, subject to the Phase 4 verification scope (`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`, `FINAL_RELEASE_VERDICT.md` in `../audit-2026-12-17-phase4/`). The accepted data-loss trade-off is never classified as FIXED AND VERIFIED. The Phase 4 release candidate adds detection semantics, failure/retry reporting and a localized one-time Android upgrade notice. The Phase 3 verdict is superseded by the Phase 4 verdict.

## Recommendation: **CONDITIONAL GO**

For the **active Spark / LEGACY** web + Android release containing Phase 1 +
Phase 2 + Phase 3 changes, on branch `audit/2026-12-17`. This is **not** an
unconditional GO and does **not** cover Option B (dormant activation backlog).

## Why not GO

1. **IR-02 pending-write trade-off requires an explicit product decision
   (BLOCKED sub-item).** Real v1.0.24 offline plain writes (config/profile/
   avatar) queue in the legacy SQLite `document_mutations` table (3 observed);
   the new client cannot replay them and deletes the legacy DB for privacy.
   Cleanup now detects and warns, and the trade-off/options A–D are documented,
   but the product owner has not yet accepted privacy-priority deletion (Option
   A) or chosen retain/flush/importer. The release must not silently discard
   those edits.
2. **CI on the final pushed commit has not run** (no push in this audit).
   The complete local matrix passed — including 41/41 Android instrumentation
   with `GATE: PASS`, 257/257 rules/emulator with final JUnit XML, 709/709 web
   unit, 30/30 functions emulator integration — but the repository's CI
   workflows must reproduce it on the pushed commit.
3. Some verification limits remain (below), notably the real upgrade used an
   emulator-only patched v1.0.24 build (not a Play/real-device production APK),
   the rules-unit `disableNetwork`→`enableNetwork` reconnect cycle did not
   complete, and browser background timer throttling was not measured. These
   are documented evidence limits, not known active-path defects.

## Why CONDITIONAL GO rather than NO-GO

For the active Spark/LEGACY release, all actionable review findings are fixed
and verified; no P0 or active-path P1 defect is open:

- **IR-01 FIXED AND VERIFIED** — real SDK probes proved `includeMetadataChanges`
  is required for metadata-only confirmation and that local pending snapshots
  have `fromCache:false`; web + Android now order `rev` only on
  `!fromCache && !hasPendingWrites`; metadata flows verified on web emulator and
  Android instrumentation.
- **IR-02 core FIXED AND VERIFIED** — real v1.0.24 SDK SQLite cache was created
  on the AVD and upgraded in place (no data clear): clean, pending, failure and
  retry upgrades verified; synchronized server data preserved; DB + journal
  removed; new writes kept cache memory-only; sign-out, account switch, account
  deletion and offline restart verified. Pending-write detection/log added.
- **IR-03 FIXED AND VERIFIED** — strict shared revision contract (only actual
  whole 1…1e9; invalid → 0/repair 1; ceiling wraps to 1; Int/Long overflow
  safe), verified through actual mutation methods on emulator (web 15, Android
  11+2), rules tests and Kotlin unit tests; no migration.
- **IR-04 FIXED AND VERIFIED** — genuine reverse-order completion test with
  intermediate counts, convergence, pending-ledger cleanup and follow-up
  decrement; overcount/undercount transient tests added.
- **IR-05 FIXED AND VERIFIED** — final JUnit XML 257; stale README/JUnit/700/
  coverage-regression/functions-audit claims corrected; Phase 2 evidence
  reconciled.
- Release configuration: Option B unreachable under intended production config
  (web flag unset; server `financialMode` locked to LEGACY for clients; no
  Functions/Blaze deploy); OB-1…OB-17 kept as a separate activation backlog.
- Local full matrix green (web, functions, Kotlin/Android host, lint/builds, iOS
  klib, 41/41 instrumentation + gate, PWA 27/27, a11y 0, audits, CI helpers).
- The remaining items are a product acceptance decision and CI reproduction,
  not open engineering defects; hence CONDITIONAL GO rather than NO-GO.

## Conditions (all required for the conditional GO to hold)

1. **IR-02 product decision:** explicitly accept Option A (privacy-priority
   deletion of unsynchronised legacy offline edits, with detection log and
   user-facing release note) and record the decision; or choose Option B/C/D and
   fund/verify that alternative before release. Without this decision the
   pending-write sub-item remains BLOCKED and the release must not ship as-is.
2. **CI green on the final pushed commit:** web lint/unit/contract/rules+emulator
   (JUnit 257)/PWA/a11y/build; functions unit + 30/30; Kotlin/Android host +
   lint + debug/release; iOS compile; Android instrumentation + JUnit gate
   (41/41 locally, `GATE: PASS`). CI must not run instrumentation against a
   physical device: set `ANDROID_SERIAL`/managed device (our first unpinned
   local run enumerated an attached Pixel 7 and failed safely on version
   downgrade).
3. **Option B remains disabled:** `VITE_OPTION_B_LEDGER` unset in production;
   no `financialMode` MIGRATING/OPTION_B accounts; no Functions/Blaze deploy;
   no OB-1…OB-17 remediation in this release. Any Option B activation is
   outside this recommendation and requires closing that backlog first.
4. **Accepted residuals acknowledged:** 1500 ms grace is a bounded overlay
   fallback, not a freshness SLA; background timer throttling may delay it;
   reconnect complete cycle not automated; owner self-forgery on Spark; no App
   Check; permanent tombstone; no durable offline outbox; real-device production
   upgrade not executed (emulator-only legacy build); coverage non-gating
   (Phase 1 statements dipped; `smokingCalculator.js` branch 82.5→82.4 with
   covered branches rising); functions 7 moderate advisories with `npm audit
   fix` available (not applied); dual demo project IDs; iOS not a release
   target; automated Chromium-only a11y/PWA.
5. **Deployment order and rollback:** rules first, then web, then Android; never
   restore v1.0.24 rules while rev-bearing docs exist (Phase 2 runbook); release
   signing only via protected workflow; human-owned tag/release.

## What would flip the verdict

- Product declines privacy-priority deletion and no alternative (B/C/D) is
  funded/verified → **NO-GO** for this release as-is.
- CI fails on the final commit → **NO-GO** until fixed/re-run.
- Any active-path P0/P1 is discovered → **NO-GO**.
- Option B is enabled without closing OB-1…OB-17 → outside this recommendation;
  must not proceed.
- If the organization requires all verification limits (real Play/real-device
  upgrade, full automated reconnect, background timer measurement) closed before
  release, treat those as additional gates; they are not claimed here.

## Evidence

`RELEASE_QUALIFICATION.md`, `IR_FINDINGS_RESOLUTION.md`,
`ANDROID_REAL_UPGRADE_VERIFICATION.md`, `FINAL_VERIFICATION_MATRIX.md`,
`FINAL_RELEASE_CHECKLIST.md`, `evidence/` (raw logs, JUnit XML, clover,
screenshots, SQLite copy, server snapshots, legacy patch/APK hashes, env/git),
`phase3-only.diff`, `complete-remediation.diff`.
