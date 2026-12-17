# 01 — Baseline

> **Phase 2 note:** base `f83c11a` coverage measured directly in Phase 2 is **71.94% stmts / 65.25% branch / 68.76% funcs / 74.85% lines** (650 tests); the Phase 1 '72.73/66.24' baseline figure was inaccurate. See `../audit-2026-12-17-phase2/11_COVERAGE_ANALYSIS.md`.
 evidence (2026-12-17, before any change)

## Repository state

| Item | Value |
|---|---|
| Repository | `https://github.com/shareef01/tabakpp` (local clone `/home/shareef01/Development/Projects/Active/tabakpp`) |
| Default branch | `main`, tracking `origin/main` |
| Base commit | `f83c11a26c2aa2212b8588f1ba9993e6d7b2d3a6` — `Merge pull request #209 from shareef01/release/v1.0.24` (committed 2026-12-08 18:59:57 +0100) |
| Latest tag | `v1.0.24` (previous tags `v1.0.23` … `v1.0.15`) |
| Working tree at start | clean (`git status --short --branch` → `## main...origin/main`) |
| Audit branch | `audit/2026-12-17` (created locally from `f83c11a`; nothing pushed) |
| Tracked files | 376 (101 `.kt`, 64 `.js`, 37 `.jsx`, 69 `.md`, 19 `.png`, 13 `.xml`, 12 `.py`, 12 `.mjs`, 5 `.yml`, 5 `.kts`, …) |
| First-party source size | ~92k tracked lines total, of which ~18.5k are `webApp/package-lock.json` and ~3k `functions/package-lock.json` |
| Open PRs / remote branches | Not queried (network read not required for this pass); local `git branch -a` shows only `main` |

Conventions for audit documentation: prior audits live in `docs/audit-YYYY-MM-DD/` (e.g.
`docs/audit-2026-12-08/README.md`), so this audit uses `docs/audit-2026-12-17/`.

## Execution environment

| Fact | Value |
|---|---|
| OS / kernel | Linux 7.0.0-48-generic x86_64 (Ubuntu) |
| CPU / memory / disk | 16 cores; 14 GiB RAM (2.8 GiB available at baseline, shared with desktop apps); 23 GiB free |
| Node / npm | v24.22.3 / 11.19.1 (CI pins Node 24.21.0 and npm 10.9.8; `packageManager: npm@10.9.8`) |
| Java | OpenJDK 21.0.13.1 (CI uses Temurin 21) |
| Gradle wrapper | 9.9.3 |
| Python | 3.14.4 |
| firebase-tools | 15.38.1 (from `webApp` lockfile) |
| Android SDK / AVD | SDK at `/home/shareef01/Android/Sdk`; AVD `aus_qa_api37`; `/dev/kvm` present; `adb` works, no device booted |
| Browsers | Playwright Chromium at `~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`; Firefox at `/usr/bin/firefox`; no `/usr/bin/google-chrome`; WebKit available via Playwright install but not driven by repo scripts |
| Local config | `webApp/.env.local` and `androidApp/google-services.json` exist (gitignored; production project); no `.env` |
| Firebase project config | `.firebaserc`: default `tabakpp-ff036`, staging `tabakpwa`; `firebase.json` has Firestore rules + Hosting only (no Functions target) |

## Baseline commands and results (before any source change)

All commands run from the repository root unless noted. Elapsed times are wall-clock on this host.

| Gate | Command | Exit | Result |
|---|---|---|---|
| Git state | `git status --short --branch` | 0 | clean, `main...origin/main`, `f83c11a` |
| Web lint | `cd webApp && npm run lint` | 0 | 0 errors / 0 warnings |
| Web unit tests | `cd webApp && npm run test:run` | 0 | **650 passed / 650** across 41 files, 9.08 s |
| Contract fixtures (JS) | `cd webApp && npm run test:contract` | 0 | **83 passed / 83**, 0.71 s |
| Firestore rules + emulator | `cd webApp && npm run test:rules` | 0 | **205 passed / 205** across 4 files (rules 136, dailyLedger 15, offlineBehavior 2, registryService emulator 52), 40.4 s |
| Functions unit | `cd functions && npm test` | 0 | **76 passed / 76**, 0.32 s |
| Production dependency audit | `cd webApp && npm run audit:prod` | 0 | **1 moderate** advisory (`protobufjs` ≤7.6.5, via Firebase SDK transitive); `--audit-level=high` passes |
| Web production build | `cd webApp && npm run build` | 0 | success, 791 ms; 45 precache entries (2287.07 KiB); eager JS measured in `09_PERFORMANCE.md` |
| Kotlin shared unit | `bash .github/scripts/gradle-retry.sh baseline :shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest :androidApp:lintDebug --console=plain` | 0 | BUILD SUCCESSFUL in 1 m 11 s (101 tasks; most up-to-date from prior cache) |
| ↳ `:shared:testDebugUnitTest` | (same invocation) | 0 | Task is an alias for `:shared:testAndroidHostTest`; baseline run reused cache (no fresh XML). **Authoritative fresh results live in `testAndroidHostTest/`**; prior audit recorded **234** shared tests, and the stale `testDebugUnitTest/` XML from 30 Nov also showed 234. Final fresh run: **244** (see `08_VERIFICATION_REPORT.md`). |
| ↳ Compose host/unit tests | (same invocation) | 0 | Fresh `testAndroidHostTest` = **86 tests, 0 failures** (16 suites); final unchanged. (A stale Nov-30 `testDebugUnitTest/` XML accounts for the earlier "87" sum.) |
| ↳ `:androidApp:testDebugUnitTest` | (same invocation) | 0 | **2 tests, 0 failures** |
| ↳ `:androidApp:lintDebug` | (same invocation) | 0 | **0 errors, 8 warnings** |
| PWA regression | `cd webApp && PUPPETEER_EXECUTABLE_PATH=… npm run test:pwa` | 0 | **27/27 scenarios** (Chrome 159); fails with exit 1 without the env var (OPS-01, fixed in this audit) |
| Accessibility (axe) | `cd webApp && npm run test:a11y` | 0 | **0 violations**, 16 view/viewport combos, 10 accents, 200% reflow PASS (run by `webux` before changes) |
| Functions emulator integration | `cd webApp && npx firebase emulators:exec --config ../firebase.functions.json --project demo-takabpp-test --only functions,firestore,auth "node ../functions/emulator.integration.mjs"` | 0 | **30/30 suites passed** |
| Android instrumentation | `connectedDebugAndroidTest` | — | Executed on final tree: **35/37**, 4/4 new tests pass; 2 pre-existing callable tests failed for device→Functions-emulator connectivity (see `08_VERIFICATION_REPORT.md` §4) |
| CI helper self-tests / pins / lockfile | see `08_VERIFICATION_REPORT.md` | 0 | all pass |

Notes:

- The Kotlin baseline used warm build outputs. `:shared:testDebugUnitTest` and
  `:composeApp:testDebugUnitTest` are alias tasks depending on `testAndroidHostTest`; the
  `build/test-results/testDebugUnitTest/` directories contain stale XML from 30 Nov and must not be
  counted. The final verification reads `testAndroidHostTest/` (fresh timestamps) — see
  `08_VERIFICATION_REPORT.md`.
- `firestore-debug.log` (600 KB, untracked/ignored) exists at repo root from earlier local emulator runs; not
  tracked and not part of the audit deliverable.

## Initial risk hypotheses carried into the specialist phase

Candidate list (`00_CANDIDATE_REGISTRY.md`, A01–A32) was distributed to specialists. The lead additionally
identified two candidate defects from direct source inspection before agent reports arrived (see
`findings/lead.md`):

1. **Pending counter-operation reconciliation** (`useRegistry.js` on web, `RegistryViewModel.kt` on Android):
   the `targetCount` heuristic mis-acknowledges optimistic ops under concurrent opposite-direction writes or
   coalesced snapshots, leaving the on-screen count wrong (reproduced with a scratch Vitest harness).
2. **Tombstone recovery paths** (`migrateLegacyActiveCounts` on both clients): a tombstoned/minimal profile
   causes a rules-denied migration write during bootstrap after the "data wiped, auth retained" state,
   surfacing a misleading profile-preparation error.

Both are validated against base `f83c11a` and tracked in the remediation plan.
