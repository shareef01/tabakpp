# 14 — Final release verdict (Phase 2)

## Recommendation: **CONDITIONAL GO**

Conditional GO for the **Spark / LEGACY** web + Android release containing
Phase 1 + Phase 2 changes. This recommendation does **not** cover Option B:
its dormant defects OB-1…OB-17 remain activation blockers (06/08B) and Option B
must remain disabled. This is not an unconditional GO: the conditions below are
part of the recommendation.

## Why not GO

The audit rules say not to issue GO if any mandatory release gate is unverified
or any P0/P1 defect is unresolved, or if compatibility/rollback safety is not
established. Three items prevent an unconditional GO:

1. **Dormant P1 defects remain unresolved** (OB-1 migration open-day credit,
   OB-2 persisted config-snapshot keys, OB-3 tracker-delete/manual-log, plus
   P2 OB-4…OB-10). They are unreachable on Spark/LEGACY (Option B requires
   Blaze + deployed Functions + operator-set `financialMode` + web flag), but
   they are real P1/P2 defects in the repository's dormant path and must stay
   unreachable until fixed.
2. **Real old-APK upgrade verification** for the Android legacy-cache cleanup
   was not executed locally (synthetic on-device file test + unit tests pass;
   v1.0.24 debug builds do not target the emulator). This is a mandatory privacy
   verification gate to confirm in CI/device.
3. **CI Gradle instrumentation + JUnit gate** was not run to completion locally
   due to repeated host-load configuration timeouts; the same 38 tests were
   executed directly via `adb am instrument` and passed (`OK (38 tests)`). CI
   must still produce the JUnit XML gate result on the final commit.

## Why CONDITIONAL GO rather than NO-GO

For the active Spark/LEGACY product:

- No P0 or active-path P1 defect remains open. Phase 2 fixed P2-01 (P1) and
  P2-02 (P2), and mitigated P2-03/P2-04/P2-05/P2-06.
- Backward compatibility is established by executable tests: 17 mixed-version
  emulator tests (old + new rules, v1.0.6/v1.0.7 full-replace, v1.0.8+ field
  updates, malformed rev, scrub recovery), 142 existing rules tests, 235 total
  rules/emulator tests.
- Rollback safety is established for the realistic path (client rollback with
  rev-aware rules; never restore v1.0.24 rules while rev docs exist) and the
  exceptional scrub-then-revert path is executable-tested.
- Full active verification is green: web lint/unit 702/contract 96/coverage
  (improved vs base)/build/PWA 27/a11y 0 violations; functions 77 + 30/30;
  Kotlin host 254, compose 86, androidApp 2; lint 0 errors; assembleDebug +
  assembleRelease; iOS klib compile; Android instrumentation 38/38; audits 0;
  CI self-tests pass.
- The remaining active-path items are documented residual risks/trade-offs
  (owner self-forgery, no App Check, tombstone, offline limits, 1.5 s reset
  transients, coverage non-gating, dual demo IDs).

## Conditions (all must be satisfied for the conditional GO to hold)

1. **Option B stays disabled** in production: `VITE_OPTION_B_LEDGER` not `1`,
   no `financialMode` MIGRATING/OPTION_B accounts, no Functions deployment, no
   Blaze, no App Check. Activating Option B is outside this recommendation until
   OB-1…OB-17 are closed and separately reviewed.
2. **CI on the final commit is green**, including:
   - `Android Instrumentation Tests` workflow's `connectedDebugAndroidTest` +
     `android-test-results-gate.py` (must show all tests pass; local direct
     `adb` evidence is `OK (38 tests)`);
   - web lint/unit/contract/coverage/rules/emulator/build/PWA/a11y;
   - functions unit + 30/30 emulator integration;
   - Android mobile task (host tests, lint, debug + release build) and iOS klib
     compile.
3. **Real-APK upgrade cache check**: install a build that persisted cache
   (v1.0.24 or an instrumented equivalent), sign in/sync, terminate, upgrade to
   the new APK, launch, and verify no `firestore.*` DB/sidecars remain under
   `/data/data/com.tabakpp.app/databases/` (and fresh writes create none).
4. **Deployment order**: rules first, then web, then Android. **Never** restore
   v1.0.24 rules while rev-bearing docs and field-updating clients exist; follow
   the scrub sequence in 12 if a schema reversal is required.
5. **Signing/release** is performed only by the protected release workflow; no
   local release signing; version/tag/release remain a human decision.
6. **Accepted residuals acknowledged** (13): owner self-forgery on Spark, no App
   Check, permanent tombstone, no durable offline outbox, bounded revision
   transients, coverage non-gating, dual demo project IDs, iOS not a release
   target.
7. **Recommend** (not strictly blocking): a manual device/TalkBack pass and
   unifying the two demo project IDs.

## What would flip the verdict

- Any failure in condition 2, 3 or 4 → **NO-GO**.
- Any active-path P0/P1 discovered → **NO-GO**.
- Activating Option B before closing OB-1…OB-17 is outside this recommendation and must not proceed.
- If the organization requires all P1s (including dormant) closed before any
  release, the verdict is **NO-GO** until OB-1…OB-3 are fixed; this audit did not
  activate them and recommends not doing so in this release.

## Evidence summary

`00_EXECUTIVE_SUMMARY.md`, `10_VERIFICATION_MATRIX.md`, and `evidence/` (raw logs,
JUnit/clover XML, instrumentation output, emulator/proxy logs, environment, git
state, diffs, subagent reports). No result in this package is unexecuted or
fabricated; blocked/unverified items are explicitly marked.
