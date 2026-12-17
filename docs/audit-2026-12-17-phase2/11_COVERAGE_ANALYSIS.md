# 11 — Coverage analysis and reconciliation

> **Phase 3 IR-05 corrections (authoritative over the Phase 2 text below):**
> 1. **Phase 1 statement coverage DID decrease vs base** (71.94% → 71.77%), and
>    Phase 2 recovered to 72.16%. The earlier claim that "statements, branches
>    and lines improved at both Phase 1 and Phase 2" was wrong. Branch
>    (65.25→65.37→65.75) and lines (74.85→75.17→75.54) improved at both; Phase 1
>    functions fell because App.jsx/useMediaQuery.js entered the measured set.
> 2. **One previously measured file did regress on branch %**:
>    `smokingCalculator.js` 82.5% → 82.4% (covered branches 561→571, total
>    branches 680→693: 13 new branches, 10 covered). Statements/functions did
>    not regress; every other previously measured file's statement/branch/function
>    percentages stayed level or improved. Raw clover evidence:
>    `evidence/web-coverage-base-clover.xml` vs
>    `evidence/web-coverage-phase2-clover.xml` (Phase 3 recount).
> 3. Phase 2 web unit count is **702**, not 700 (coverage was run at 700 before
>    the two D4 guard tests were added; the final 702-test coverage run is
>    72.16/65.75/66.36/75.54). Final rules+emulator JUnit XML in Phase 3 covers
>    **257** tests (Phase 2's 235 + 22 new Phase 3 tests), not the stale 218
>    file from the Phase 2 package.
> 4. Functions audit: the 7 moderate advisories **do have a fix via
>    `npm audit fix`**; Phase 2's "no fix within range" wording was wrong. The
>    fix was not applied (unrelated dependency upgrade; task forbids unrelated
>    upgrades).

Phase 2 resolves the Phase 1 coverage contradiction. All numbers below are
machine output from `npm run coverage` (`vitest run --coverage`, V8 provider,
non-gating); raw logs and clover XML are in `evidence/web-coverage-*`.

| Tree | Tests | Statements | Branches | Functions | Lines | Source files |
|---|---|---|---|---|---|---|
| **Base `f83c11a`** (measured in a temp worktree, `evidence/web-coverage-base-f83c11a.log`) | 650 | **71.94%** | **65.25%** | **68.76%** | **74.85%** | 38 |
| Phase 1 final `3126a49` (Phase 1 log) | 693 | 71.77% | 65.37% | 65.71% | 75.17% | 39 (App.jsx added) |
| **Phase 2 final** (current tree) | 702 | **72.16%** | **65.75%** | **66.36%** | **75.54%** | 40 |

## 1. What the Phase 1 report got wrong

Phase 1 stated: "prior audit: 72.73% stmts / 66.24% branch" and then reported
"72.73% → 71.77% stmts, 66.24% → 65.37% branch" as a decrease caused by added
defensive branches. That baseline pair was **not** the base `f83c11a` coverage:
the earlier audit's number came from a mid-audit/QA run (it matches neither the
base nor the Phase 1 final). Phase 2 measured base `f83c11a` directly:

- Base: **71.94% statements / 65.25% branches / 68.76% functions / 74.85% lines**.
- Phase 1 final: 71.77% / 65.37% / 65.71% / 75.17%.
- Phase 2 final: 72.16% / 65.75% / 66.36% / 75.54%.

So the accurate picture (corrected in Phase 3) is: **Phase 1 statements dipped
slightly** (71.94% → 71.77%) while branches and lines improved; **Phase 2
recovered statements above base** (72.16%) and improved branches/lines. Only
**function** coverage appears lower than base (68.76% → 66.36%), and the
per-file comparison explains it:

- Base coverage **did not include `webApp/src/App.jsx`** (no test imported the
  app root) and did not include `webApp/src/hooks/useMediaQuery.js` (only
  reachable from App). Base measured 38 files.
- Phase 1 added `webApp/src/App.test.jsx`, which imports `App.jsx`; Phase 2
  keeps it. Coverage now measures **40 files**, including the large UI root
  (`App.jsx`: 52.4% statements, 36.7% functions) and `useMediaQuery.js`
  (76.2% statements, 66.7% functions). Summing an unmeasured file with partial
  function coverage into the aggregate lowers the function percentage even
  though nearly every previously measured file improved or stayed level; one
  file regressed on branch % only (`smokingCalculator.js` 82.5→82.4; covered
  branches still rose 561→571 with 13 new branches).
- Per-file deltas for previously measured files (base → Phase 2):
  `useRegistry.js` 85.5→86.9% stmts / 76.1→78.9% branch / 77.9→80.4% funcs;
  `registryService.js` 71.5→75.9 / 60.2→65.8 / 65.8→69.4;
  `errorHandlers.js` 71.4→74.5 / 71.2→75.6 / 100→100.
  One previously measured file regressed on branch %: `smokingCalculator.js`
  82.5→82.4 (see Phase 3 correction above).

## 2. Why coverage is still non-gating

Coverage thresholds are not enforced in CI (`vitest` runs with default report
only). The prior audits accepted this; Phase 2 keeps it as a residual
recommendation (`13_RESIDUAL_RISKS.md`): add per-directory thresholds for the
critical modules (`services/registryService`, `hooks/useRegistry`,
`utils/smokingCalculator`, `services/financialReadModel`) rather than a global
gate that UI files would distort.

## 3. Test-count reconciliation

- Web unit: base 650 → Phase 1 693 → Phase 2 **702** (7 new revision-reset tests + 2
  D4 guard tests; no tests skipped/disabled).
- Contract: base 83 → Phase 1 96 → Phase 2 96 (no fixture change in Phase 2).
- Rules + emulator: Phase 1 **218** (rules 142, registry 59, ledger 15, offline
  2) → Phase 2 **235** → **Phase 3 final 257** (adds 2 ceiling/wrap rules tests,
  4 real-SDK snapshot metadata tests, 15 real-mutation revision tests; JUnit XML
  `web-rules-junit-final.xml`).
- Functions: 77 unit (unchanged); emulator integration 30/30 suites (Phase 2
  re-run, see 10).
- Kotlin/Android JVM: Phase 1 shared host 244 → Phase 2 **254** (4 VM reset + 5
  cache cleanup + 1 D4 guard), compose 86, androidApp 2; exact fresh counts in 10.
- Android instrumentation: Phase 1 "35/37" (misdiagnosed) → Phase 2 **38/38**
  with the corrected project/harness, including the new legacy-cache test; see
  07 and `evidence/android-instrumentation-adb.txt`.
- iOS compile and Android release build: see 10 (executed in Phase 2; Phase 1
  had not re-run them).

## 4. What coverage does not prove

High test counts are not correctness evidence. Coverage still leaves untested:
Option B client routing, real old-APK upgrade, malformed historical data beyond
the added rev cases, iOS runtime, hardware/real-device behaviour, and the
dormant trusted boundary's cross-day paths (06). These are tracked in
`13_RESIDUAL_RISKS.md`.
