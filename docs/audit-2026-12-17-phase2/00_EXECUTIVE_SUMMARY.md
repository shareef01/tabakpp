# 00 — Executive summary: Phase 2 independent adversarial audit

Repository: `tabakpp` · base `f83c11a` (v1.0.24) · Phase 1 remediation
`3126a49` · Phase 2 on branch `audit/2026-12-17` (local only; nothing pushed,
merged, tagged, released or deployed). No production data was accessed; no
Blaze, Functions deployment or App Check was enabled.

## Verdict

**CONDITIONAL GO** for the Spark/LEGACY web + Android release. Option B is out
of scope and must remain disabled: its dormant P1/P2 defects are activation
blockers (see `06`, `08_CONFIRMED_FINDINGS.md`, `14_FINAL_RELEASE_VERDICT.md`). Conditions: CI green
on the final commit (Android Gradle/JUnit instrumentation gate included), a
real old-APK→new-APK cache-erasure check on a device/CI, rules deployed before
clients and never rolled back to v1.0.24 while rev-bearing docs exist, Option B
left disabled, and accepted residuals acknowledged. The full reasoning and
flip conditions are in `14`.

## What Phase 2 changed relative to Phase 1

Phase 1 was not assumed correct. Independent challenges found:

1. **P2-01 (P1) — released clients can reset `rev`.** Android v1.0.6/v1.0.7 do
   unconditional `set(dayRef, day.copy(...))`, dropping `rev`. The Phase 1
   `rev >= committedRev` rule then leaves committed optimistic ops stuck, and
   the target heuristic was still applied to versioned ops. **Fixed** with a
   reset-tolerant, bounded acknowledgement contract (detect reset, drop on
   post-settlement lower rev, 1.5 s grace, no heuristic for versioned ops,
   cache-aware ordering) on web + Android/Kotlin + tests.
2. **P2-02 (P2) — malformed historical `rev` blocked day updates.** Rules
   type-error (`evaluation error`). **Fixed**: invalid prior rev treated as 0
   (repairable); present changed rev still strictly increasing.
3. **P2-03 (P2) — rules rollback unsafe.** Old v1.0.24 rules reject field
   updates on rev-bearing days (and all current writes). Documented safe
   rollout/rollback; tested scrub-then-revert recovery; recommended forward-only
   rules.
4. **P2-04 (P2) — Android legacy cache survives upgrade.** Phase 1 only
   prevented new persistence. **Fixed**: startup sweep of all `firestore.*`
   DB/sidecars before Koin, plus host/on-device tests.
5. **P2-05 (P2, dormant regression) — DOM-02 broke tracker edit under Option B
   lock.** **Fixed** with locked-account restamp guards (web + Android) and
   tests; full `TRACKER_UPDATE` remains an activation blocker.
6. **P2-06 (P2, verification) — Phase 1 misdiagnosed testL/testM.** The two
   tests failed because the audit harness started emulators with the
   Functions-integration demo project **`demo-takabpp-test`**, while the Android
   lane uses **`demo-tabakpp-test`** (transposed letters). Corrected harness
   gives **38/38 instrumentation pass**, including testL/testM.
7. **P2-07 (P3) — coverage baseline was wrong.** Base measured 71.94% stmts /
   65.25% branch / 68.76% funcs / 74.85% lines; Phase 2 is 72.16 / 65.75 /
   66.36 / 75.54. No coverage regression; function aggregate fell only because
   `App.jsx`/`useMediaQuery.js` entered the measured set (38→40 files).
8. **P2-08 (P3) — two near-identical demo project IDs** in the Android and
   Functions CI lanes (a tooling footgun; each lane is consistent).
9. **Option B dormant audit** (`06`): confirmed P1/P2 defects OB-1…OB-10
   (migration open-day accounting, `__fromConfig` snapshots, tracker-delete/
   manual-log, missing rev, deletion race, ledger trust, rollback shapes, ...)
   plus P3s; activation blockers. None is reachable on Spark/LEGACY.
10. **Phase 1 verification gaps closed**: Android release build **PASS**
    (unsigned 4.13 MB APK), iOS klib compile **PASS** (58 s), real raw evidence
    packaged; previous audit's instrumentation/coverage claims corrected.

## Verification at a glance (all executed on final tree)

| Gate | Result |
|---|---|
| Web lint / unit / contract / coverage | 0 errors; **702/702** (42 files); **96/96**; 72.16/65.75/66.36/75.54 |
| Rules + emulator (incl. 17 mixed-version tests) | **235/235** (rules 142, compat 17, registry 59, ledger 15, offline 2) |
| PWA / axe a11y / build / prod audit | 27/27; 0 violations (16 combos); build 45 entries/2291 KiB; 0 vulnerabilities |
| Functions | unit **77/77**; emulator integration **30/30** (correct project) |
| Kotlin/Android JVM | shared host **254/254**, compose **86/86**, androidApp **2/2**; lint 0 errors/8 warnings; debug + release APKs; iOS klib compile |
| Android instrumentation | **38/38** — direct adb `OK (38 tests)` in 59.4 s **and** CI-like Gradle `connectedDebugAndroidTest` + JUnit gate **GATE: PASS**; testL/testM pass; includes new cache test |
| Real v1.0.24→new upgrade cache check | **FIXED BUT NOT VERIFIED locally** (synthetic on-device file test passes); CI/device gate |
| CI Gradle instrumentation/JUnit gate | **PASS** locally (38/38, GATE: PASS); CI must run the same on the final pushed commit |
| CI helper self-tests / pins / lockfile / diff check | all pass |

Full commands, exit codes, counts and evidence paths: `10_VERIFICATION_MATRIX.md`
and `evidence/`.

## Deliverables (this directory)

`00`–`14` reports, `evidence/` (raw logs, JUnit/clover XML, instrumentation
output, emulator/proxy logs, environment, git state, subagent reports),
`complete-remediation.diff` (`git diff f83c11a..HEAD`), `phase2-uncommitted.diff`
plus status (tracked/uncommitted changes; evidence is intentionally untracked),
and the packaged ZIP.

Key documents: `01` challenge/corrections · `02` concurrency/revision analysis ·
`03` mixed-version/rollback matrix · `04` Android cache/privacy · `05` rules ·
`06` Option B · `07` instrumentation root cause · `08` findings · `09` changelog ·
`10` verification · `11` coverage · `12` release/rollback plan · `13` residual
risks · `14` verdict.

## Explicitly not done / limitations

- No Option B activation/deployment, no Blaze, no App Check, no production
  access, no push/merge/tag/release/deploy.
- **Real old-APK upgrade cache check** remains a condition (the synthetic
  on-device test and SDK bytecode proof pass); the local Gradle instrumentation +
  JUnit gate passed, but CI must rerun it on the final pushed commit.
- No manual TalkBack/VoiceOver/real-Safari pass; PWA/axe are Chromium-based.
- iOS linking/Xcode not possible on Linux; klib compile only (iOS not a release
  target).
- Local ignored `androidApp/src/debug/google-services.json` was switched to the
  CI demo project for instrumentation testing, then restored from the local root
  placeholder copy (`tabakpp-ci-placeholder`); its original `/tmp` backup was
  removed by external `/tmp` cleanup, and the ignored production
  `androidApp/google-services.json` was untouched. No tracked config/secret
  changed; no real credentials were written into tracked files.
- Raw evidence is untracked in git (to keep the code diff reviewable); it is in
  the ZIP.

## One-line conclusion

The active Spark/LEGACY path is materially safer and fully exercised after
Phase 2 (P1 revision-reset and malformed-rev defects fixed; legacy cache erasure
added; instrumentation 38/38); conditional release is justified once CI and the
real-upgrade privacy check confirm, while **Option B must remain disabled** until
its dormant P1/P2 blockers are fixed.
