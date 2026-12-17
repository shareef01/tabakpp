# Final release checklist — Spark / LEGACY (Phase 3)

> **Phase 4 status transition (2026-12-17) — supersedes the status/condition below:** the product owner explicitly approved **IR-02-A (privacy-priority deletion)** on 2026-12-17 (`../audit-2026-12-17-phase4/PRODUCT_DECISION_IR02.md`). Phase 3's historical record is preserved; the IR-02 pending-legacy-mutations item transitions **BLOCKED → ACCEPTED RESIDUAL RISK** and the IR-02 privacy cleanup is **FIXED AND VERIFIED** in the Phase 4 release candidate, subject to the Phase 4 verification scope (`FINAL_IMPLEMENTATION_SUMMARY.md`, `FINAL_VERIFICATION_MATRIX.md`, `FINAL_RELEASE_VERDICT.md` in `../audit-2026-12-17-phase4/`). The accepted data-loss trade-off is never classified as FIXED AND VERIFIED. The Phase 4 release candidate adds detection semantics, failure/retry reporting and a localized one-time Android upgrade notice. The Phase 3 verdict is superseded by the Phase 4 verdict.

Mark each item only with evidence on the final commit. `[x]` = verified in this
Phase 3 pass; `[ ]` = not yet true or requires a human/product action.

## A. Independent-review findings

- [x] **IR-01** real SDK metadata behavior probed; web `includeMetadataChanges`
      + strict server-confirmed predicate; Kotlin `snapshots(true)`/`DaySnapshot`;
      pending/cache ignored; tests (web hook, emulator, Android instrumentation).
- [x] **IR-02 pending-write product decision** — **APPROVED 2026-12-17 (IR-02-A):** privacy-priority deletion accepted; Phase 4 adds notice/release notes and transitions the item to ACCEPTED RESIDUAL RISK (see Phase 4).
- [x] **IR-02** real v1.0.24 emulator build + real SQLite cache; clean,
      pending, failure and retry upgrades; sign-out, account switch, deletion,
      offline restart; new writes memory-only.
- [x] **IR-03** shared strict revision normalisation + ceiling wrap; rules,
      Web, Kotlin; real mutation emulator tests; Int/Long overflow boundaries.
- [x] **IR-04** reverse-order completion test with intermediate counts,
      convergence, pending cleanup, follow-up decrement; over/undercount tests.
- [x] **IR-05** final JUnit XML (257 rules/emulator; 41 instrumentation; 709
      web log/coverage); corrected README/700/coverage/functions-audit claims.

## B. Functional gates (local final tree)

- [x] Web lint clean; unit **709/709**; contract **96/96**; rules+emulator
      **257/257**; coverage **72.18/65.79/66.36/75.57**; build OK; a11y 0.
- [x] PWA regression rerun green on final tree: **27/27** (first attempt hit a
      Chromium launch timeout under external load; clean retry passed).
- [x] Functions unit **77/77**; emulator integration **30/30**; high/critical
      audit 0 (7 moderate, `npm audit fix` available; not applied).
- [x] Shared host **262/262**, compose host **86/86**, androidApp **2/2**;
      lint 0 errors/8 warnings; debug + release APK built; iOS klib compile
      **BUILD SUCCESSFUL** (see matrix).
- [x] Android instrumentation **41/41**, JUnit **GATE: PASS** (pinned to
      emulator; physical device excluded via `ANDROID_SERIAL`).
- [x] CI helper self-tests, action pins, lockfile, `git diff --check`.

## C. Release configuration

- [x] Option B unreachable under intended production config: web flag unset;
      Android requires server `financialMode=OPTION_B`; rules lock
      create→LEGACY and forbid client changes; no Functions/Blaze deploy.
- [x] OB-1…OB-17 NOT remediated and documented as separate activation backlog.
- [x] No production access, push, merge, tag, release or deploy.
- [x] Spark compatibility: no new Blaze/Functions/App Check dependency; no data
      migration; legacy clients remain compatible via Phase 2 matrix (17 tests).

## D. Release procedure (human-owned)

- [ ] CI green on the final pushed commit (lint, unit, contract, rules+emulator
      with JUnit XML, PWA, a11y, functions unit+integration, mobile task, iOS
      compile, Android instrumentation + JUnit gate).
- [ ] Product sign-off on IR-02 pending-write trade-off and release note.
- [ ] Confirm production has `VITE_OPTION_B_LEDGER` unset and no
      `financialMode` MIGRATING/OPTION_B accounts; no functions deployed.
- [ ] Deploy order: `firestore.rules` → web → Android. Never restore v1.0.24
      rules while rev-bearing docs exist.
- [ ] Release build signed only by protected workflow; version/tag/release by
      human with rollback runbook (Phase 2 `12_RELEASE_AND_ROLLBACK_PLAN.md`).
- [ ] Post-release: monitor PERMISSION_DENIED/cleanup logs; spot-check legacy
      upgrade and cache sweep on a device/CI with a seeded legacy cache.

## E. Accepted residuals (acknowledge)

- 1500 ms grace is a bounded overlay fallback, not a freshness SLA; background
  timer throttling can delay fallback; real `disableNetwork`→`enableNetwork`
  reconnect was not completed in the rules-unit harness (covered by cache/
  pending probes and hook tests).
- Owner self-forgery on Spark; no App Check; permanent UID tombstone; no durable
  offline outbox.
- Phase 2 dormant `rev` residuals: Kotlin does not consume cache metadata for
  old listener API (new metadata API used by VM); malformed rev lenient decode
  now implemented; legacy v1.0.6/v1.0.7 full replace still drops new fields.
- Real-APK upgrade verified with an emulator-only patched v1.0.24 build, not a
  Play/real-device production APK; legacy build bootstrap patch archived.
- Android/Web/iOS on-device performance and manual TalkBack/VoiceOver/Safari not
  covered; PWA/axe are Chromium/automated.
- Coverage non-gating; Phase 1 statements dipped and `smokingCalculator.js`
  branch % dipped 0.1 pp (covered branches rose); Phase 2/3 improved.
- Functions 7 moderate advisories remain with `npm audit fix` available; not
  upgraded in this release (unrelated change; evaluate separately).
- Two demo project IDs (`demo-tabakpp-test` Android lane vs `demo-takabpp-test`
  Functions lane) remain a tooling footgun; each lane is internally consistent.

## F. Package

- [x] Six Phase 3 reports; `phase3-only.diff`; `complete-remediation.diff`;
      raw evidence + JUnit XML; commands/exit codes/environment/git hashes.
- [x] ZIP built and verified (hash in final response).
