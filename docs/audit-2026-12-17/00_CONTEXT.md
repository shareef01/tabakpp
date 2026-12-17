# Audit context — 2026-12-17 (lead briefing for specialist agents)

Working directory: `/home/shareef01/Development/Projects/Active/tabakpp`
Audit branch: `audit/2026-12-17` (created from `main`).
Base commit: `f83c11a26c2aa2212b8588f1ba9993e6d7b2d3a6` (`main`, merge of PR #209, release v1.0.24).
Latest tag: `v1.0.24`. Working tree clean at audit start.

## What this repository is

- **Web PWA** (`webApp/`): React 19 + Vite 8 + Tailwind 4, Firebase JS SDK 13, `vite-plugin-pwa`.
- **Android / KMP** (`shared/`, `composeApp/`, `androidApp/`): Kotlin 2.5, Compose Multiplatform 1.13, AGP 9.5.3,
  firebase-gitlive 2.8.0, Koin 4.2.2. iOS targets compile but are not shipped.
- **Firestore Security Rules** (`firestore.rules`, 883 lines) are the authorization boundary.
  App Check is deliberately NOT used. Account data is Spark-only; Cloud Functions (Option B) are
  parked and not deployed (`functions/`, `firebase.functions.json`).
- **Docs:** `README.md`, `SECURITY.md`, `PRIVACY.md`, `SETUP_GUIDE.md`, `docs/financial-semantics.md`,
  `docs/migration-and-recovery.md`, and prior audits in `docs/audit-*.md`, `docs/audit-2026-12-08/README.md`.

## Prior audits (review before reporting; do not re-report fixed items as open)

- `docs/audit-2026-12-08/README.md` — latest full audit (v1.0.23). Lists fixed P1/P2/P3 items,
  accepted limitations D-01…D-07, residual risks.
- `docs/audit-2026-11-25.md`, `docs/audit-2026-11-16.md`, `docs/audit-2026-11-12/TABAKPP_MASTER_AUDIT.md`,
  `docs/audit-2026-10-26.md`, `docs/audits/PRODUCT_AUDIT.md`, `docs/release-hardening/BACKLOG.md`.
- Treat prior conclusions as claims to re-verify, not ground truth.

## Baseline established by lead on 2026-12-17 (before any change)

| Check | Command | Result |
|---|---|---|
| Git | `git status --short --branch` | clean, `main` @ `f83c11a` |
| Web lint | `cd webApp && npm run lint` | exit 0 |
| Web unit | `cd webApp && npm run test:run` | 650 / 650 pass (41 files, 9.1 s) |
| Contract | `cd webApp && npm run test:contract` | 83 / 83 pass |
| Rules/emulator | `cd webApp && npm run test:rules` | 205 / 205 pass (4 files, 40.4 s) |
| Functions unit | `cd functions && npm test` | 76 / 76 pass |
| Prod audit | `cd webApp && npm run audit:prod` | exit 0; 1 moderate (`protobufjs`) remains |
| Web build | `cd webApp && npm run build` | exit 0; PWA precache 45 entries (2287.07 KiB) |
| Gradle | `:shared:testDebugUnitTest :composeApp:testDebugUnitTest :androidApp:testDebugUnitTest :androidApp:lintDebug` | recorded in `01_BASELINE.md` (lead) |

## Environment facts / limits

- Linux x86_64, 16 cores, ~14 GB RAM (shared with desktop apps; avoid heavy parallel builds).
- Node v24.22.3 (CI pins 24.21.0; repo packageManager npm@10.9.8, local npm 11.19.1).
- Java 21.0.13.1 (Temurin 21 in CI). Gradle wrapper 9.9.3. Python 3.14.4. firebase-tools 15.38.1.
- Browsers: Playwright Chromium at `~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome`, Firefox
  at `/usr/bin/firefox`. No `/usr/bin/google-chrome`.
- Android SDK at `/home/shareef01/Android/Sdk` (`local.properties`); AVD `aus_qa_api37` exists.
  `androidApp/google-services.json` and `webApp/.env.local` exist locally (gitignored; points at prod project).
- **Shared-resource rule for agents:** do NOT start the Firestore emulator (port 8080) or run
  Gradle concurrently with others. The lead runs emulator/Gradle/instrumentation centrally.
  Source reading, `grep`, `git`, node one-liners and Vitest unit files are fine.
  If you need an emulator/Gradle result, state the exact command you need and the lead will run it.

## Agent output contract

Investigation agents write ONLY to `docs/audit-2026-12-17/findings/<agent-name>.md` (and nothing else
in the repo). Each finding must include:

- ID (prefix `TABAK-AUD-<NN>`), title, severity (P0–P3 / Info), classification
  (confirmed defect | confirmed vulnerability | documented limitation | accepted architectural trade-off |
  improvement opportunity | false positive | already resolved | blocked), confidence, affected platforms.
- Exact file paths + line ranges at base SHA `f83c11a`, and the technical root cause.
- Preconditions, reproduction (concrete steps or test command that demonstrates it), expected vs observed.
- Evidence (code excerpts / test output / measurements). User impact.
- Proposed solution, alternatives considered, implementation dependencies, regression test to add.
- Explicitly list candidate registry items you checked and found NOT to be defects (with evidence).

Be skeptical: a claim without a located code path or reproducible observation is not a finding.
Do not propose changes that require Blaze/paid services, App Check enforcement, or a rewrite.
Do not modify product semantics without evidence they are wrong; flag compatibility implications.
