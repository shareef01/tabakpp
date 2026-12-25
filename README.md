<h1 align="center">tabak++</h1>

<p align="center">
  A personal tobacco-use tracker: a native Android app and an installable web app on one Firebase backend.
</p>

<p align="center">
  <a href="https://tabakpp.web.app">Web app</a> ·
  <a href="https://github.com/shareef01/tabakpp/releases/latest">Android APK</a> ·
  <a href="docs/PORTFOLIO_CASE_STUDY.md">Case study</a> ·
  <a href="SETUP_GUIDE.md">Setup</a> ·
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="https://github.com/shareef01/tabakpp/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/shareef01/tabakpp/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/shareef01/tabakpp/actions/workflows/android-integration.yml?query=branch%3Amain"><img src="https://github.com/shareef01/tabakpp/actions/workflows/android-integration.yml/badge.svg?branch=main" alt="Android instrumentation" /></a>
</p>

<p align="center">
  <img src="assets/screenshots/showcase/web-track.png" width="880" alt="tabak++ web app: two tracker cards with gauges above today's overview" />
</p>

## Overview

tabak++ began as a personal utility: tap once when you smoke, see how much of today's
limit is left, what it cost, and whether you're doing better than you used to. The
interaction is deliberately that small.

It grew into an exercise in cross-platform engineering. Keeping one product
consistent across a native Android app and an installable web app turned out to raise
harder problems than the UI did:

- **dates:** what "today" means at 00:30, or with a day that starts at 6 AM;
- **history:** which numbers must never change after the fact;
- **two devices:** two devices tapping at the same time;
- **two implementations:** two hand-written implementations of the same arithmetic.

Most of the work in this repository is about those problems.

It is a personal-use project with a single maintainer. It is not a commercial product,
and it makes no usage claims.

## Product design

The app answers four questions on one screen: **how many, how many left, how much
spent, and am I within target**. Everything else (history, insights, settings) is one
level down.

Some decisions that shaped it:

- **Neutral self-monitoring.** The app is for reduction, so it avoids rewarding use.
  Colour has a strict meaning: green, amber and red mark *within*, *at* and *over
  target*, and nothing else. Every other number is neutral.
- **Honest numbers.** Today's partial count is never shown as a "drop" against
  yesterday's full day. Savings are measured against an optional personal
  **baseline**, never against the target, because hitting a goal and reducing are
  different claims. Life-expectancy figures are labelled as population estimates.
- **Same product, native conventions.** The two clients share terminology, calculations
  and information hierarchy. Android uses Compose, system back navigation and edge-to-edge
  layout. The web uses bookmarkable routes, keyboard navigation and an offline-capable
  PWA shell.

<table>
  <tr>
    <th>Web: History</th>
    <th>Web: Settings</th>
  </tr>
  <tr>
    <td><img src="assets/screenshots/showcase/web-history.png" alt="Web history: usage trend, today so far versus yesterday, at-a-glance stats and session log" /></td>
    <td><img src="assets/screenshots/showcase/web-settings.png" alt="Web settings: profile, accent colours, day start and trackers" /></td>
  </tr>
</table>

<p align="center">
  <img src="assets/screenshots/showcase/android-track.png" width="230" alt="Android Track screen" />
  &nbsp;
  <img src="assets/screenshots/showcase/android-history.png" width="230" alt="Android History screen" />
  &nbsp;
  <img src="assets/screenshots/showcase/android-settings.png" width="230" alt="Android Settings screen" />
  <br/>
  <sub>Android: Track · History · Settings. Rendered from the real Compose UI with synthetic data.</sub>
</p>

## Architecture

```mermaid
flowchart LR
  subgraph Android["Android (Kotlin)"]
    UI["composeApp<br/>Compose Multiplatform UI"]
    KMP["shared (KMP)<br/>models · repositories · domain math"]
    UI --> KMP
  end

  subgraph Web["Web PWA (JavaScript)"]
    React["React 19 + Vite<br/>components · hooks"]
    JS["smokingCalculator.js<br/>hand-written port of the domain"]
    React --> JS
  end

  Fixtures[["shared-tests/<br/>domain-fixtures.json"]]
  Fixtures -. "contract tests" .-> KMP
  Fixtures -. "contract tests" .-> JS

  subgraph Firebase["Firebase (Spark plan)"]
    Auth["Authentication"]
    FS[("Cloud Firestore<br/>users/{uid}/…")]
    Rules{{"Security Rules<br/>the authorization boundary"}}
    Rules --- FS
  end

  KMP -->|"GitLive SDK<br/>transactions + listeners"| FS
  React -->|"Firebase JS SDK<br/>transactions + listeners"| FS
  KMP --> Auth
  React --> Auth
```

**What is shared and what is not.**

- The Kotlin Multiplatform module `shared/` holds the models, repositories and domain
  math. The Android UI calls it directly.
- The web client cannot execute that Kotlin, so `webApp/src/utils/smokingCalculator.js`
  is a hand-written JavaScript port.
- The two are kept in step by **contract fixtures**, not by shared code:
  [`shared-tests/domain-fixtures.json`](shared-tests/) holds semantic vectors (tracking
  date, limit status, baseline savings, per-day credit, currency rounding) that both test
  suites must satisfy.
- Each client talks to Firestore directly. There is no server code in production.

**Data model.** Every count belongs to an explicit day document:

```
users/{uid}                    profile, settings, lifetime totals
users/{uid}/configs/{id}       trackers: name, daily target, optional baseline, price
users/{uid}/days/{YYYY-MM-DD}  counts + a snapshot of each tracker's target/baseline/price that day
users/{uid}/logs/{id}          manual backfill entries and pre-migration archives
users/{uid}/meta/profile       avatar (kept off the hot profile document)
```

## Technology decisions

- **Native Android with Kotlin and Compose.** On a phone, native lifecycle,
  back-gesture handling and system integration matter more than sharing UI code with the
  web. I wanted the Android app to feel like an Android app, not a wrapped website.
- **Kotlin Multiplatform for the domain.** The arithmetic is where correctness matters
  most, so I wrote it once in Kotlin with a large unit-test suite. That suite is the
  reference implementation.
- **React and Vite for the web, as a PWA.** The web client is a signed-in app over
  Firestore, not a content site. Static files on Firebase Hosting, a service worker for
  the offline shell, and no server runtime are all it needs.
- **Firebase on the free Spark plan.** Authentication, Firestore realtime listeners and
  Hosting cover the whole product with nothing to operate or pay for. The cost is that
  Firestore Security Rules are the *only* enforcement point, so the rules are treated as
  production code and tested against the emulator.
- **No offline writes.** Every count is a Firestore transaction that reads before it
  writes, and transactions need the network. I chose explicit "you're offline" feedback
  over a queue that could replay onto the wrong day or the wrong account.

## Engineering challenges

### Dates that survive midnight

**Problem.** The first version kept a running "current session" counter and moved it
into history when the day closed. If the app was closed over midnight, or a timer didn't
fire, taps landed on the wrong day.

**Decision.** In September 2026 I replaced it with **dated daily documents**. Each write
computes its tracking date from the local clock *at the moment of the write*, applying
the user's day-start hour. With a 6 AM start, a 2 AM tap belongs to yesterday.

**Implementation.**

- `getTrackingDate` exists in both languages and is pinned by contract vectors.
- DST cases are covered by each platform's own tests.
- Android refuses to write while the profile, and so the day-start hour, is still loading.
- Old accounts are migrated once, idempotently, on first open.

**Trade-off.** Each mutation does a little more work. In return, no shared clock state
can drift.

### History that cannot be rewritten

**Problem.** If last month's spending were computed from *today's* price, repricing a
tracker would silently rewrite history.

**Decision.** The first time a tracker is used on a day, that day document stamps a
snapshot of its target, baseline and price. Financial and goal calculations read the
snapshot and never read the live config.

**Implementation.** `firestore.rules` freezes existing snapshots once a day is closed. A
day can only be deleted during an account wipe, so it can't be deleted and recreated
with new values. The Firestore emulator suite tests these rules, including the denials.

**Trade-off.** Counts on closed days stay editable by the owner, which is the intended
correction path. The rules bound their shape but cannot recompute totals (see Security).

### Two devices, one counter

Taps are Firestore transactions on the day document, so concurrent increments from a
phone and a browser converge instead of overwriting each other. The Android
instrumentation suite runs 2, 10 and 25 concurrent increments against the emulator.

There are two subtler cases:

- a late tap on a day that another device has already closed, which must still move
  lifetime totals by the right delta;
- stale listeners after switching accounts. Every web hook keys on `uid`, and state is
  cleared before the next account's listeners attach.

### Two implementations of the same arithmetic

**Problem.** Hand-mirrored code drifts slowly, for example when a rounding rule changes
on one side only.

**Implementation.** The 96 contract vectors in `shared-tests/` fail CI on both
platforms if they disagree. Any new domain rule should come with a vector.

**Trade-off.** It is still two implementations. The fixtures detect drift, they don't
prevent it.

### Infrastructure constraints, decided rather than inherited

- **App Check.** I enabled it in July 2026 and found that enforcement broke sideloaded
  Android installs. I then removed it from both clients rather than leave a
  configured-but-unenforced control that looked like protection.
- **Server-side money.** A trusted ledger for financial totals is written and tested in
  [`functions/`](functions/), but it needs the paid Blaze plan, so it is **not
  deployed**. Production stays on Spark with client-computed totals.

Both trade-offs are documented in [SECURITY.md](SECURITY.md).

## Quality engineering

| Suite | What it protects |
|---|---|
| Web unit (Vitest, 716 tests) | Components, hooks, services, domain math |
| Contract (98 vectors, JS + Kotlin) | JS ⇄ Kotlin domain parity |
| Firestore rules (257 tests, emulator) | Owner isolation, schema bounds, frozen history: allows *and* denials |
| Kotlin shared + Compose UI (JVM/Robolectric) | Domain, repositories, view models, screens |
| Android instrumentation (55 tests, emulator) | Real SDK against Auth/Firestore/Functions emulators |
| PWA (27 scenarios, real Chromium) | Offline shell, update and stale-cache eviction, nothing lazy on first paint |
| Accessibility (axe-core) | 4 views × 4 viewports, all 10 accents, 200% zoom reflow |
| Functions (77 tests + emulator integration) | The undeployed trusted ledger |

Five required checks gate `main`: `web-and-rules`, `mobile`, `functions`, `test`
(instrumentation) and `validate-action-pins`.

A few practices I'd point to:

- **The instrumentation gate fails closed.** An early CI job reported green while the
  Android test runner had crashed. The JUnit results are now parsed by a gate that
  rejects missing, stale or inconsistent results, and the gate has its own test suite.
- **Releases cannot happen by accident.** The release workflow runs only on manual
  dispatch, behind a protected environment with a required reviewer. Hosting and rules
  deploys are manual. The instrumentation suite refuses to run against any Firebase
  project except the demo one.
- **Bugs get regression tests.** A test that fails before the fix and passes after
  becomes part of the suite.

Full audit history: [`docs/`](docs/). The most recent one is
[`docs/audit-2026-12-17/`](docs/audit-2026-12-17/README.md), concluded by the
[v1.0.25 release verdict](docs/audit-2026-12-17-phase4/FINAL_RELEASE_VERDICT.md).

## Security and privacy

- All data lives under `users/{uid}`, and every rule requires `request.auth.uid == userId`.
  Everything else is denied by default.
- Rules validate the shape and bounds of every write, and freeze closed-day snapshots.
- **What rules cannot do:** recompute money. An account owner can edit their own totals.
  For a self-tracking tool that is an accepted trade-off. Another user's data is never
  reachable.
- The Firebase client config is public by design. API-key restrictions limit casual
  reuse, but they are not authorization and not a substitute for App Check, which this
  project does not use.
- Both clients keep Firestore data in memory only. Since v1.0.25, Android also removes
  the on-disk cache left by older versions. Android disables backups. No analytics, no
  ads, no third-party trackers.

Details: [SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md)

## Lessons and trade-offs

- **Most of the bugs were time bugs.** "Today" changes meaning with time zones, DST, a
  custom day start, and a phone that stayed closed overnight. Deriving the date at write
  time removed a whole class of problems.
- **Contract fixtures beat good intentions.** Once two languages implement the same
  rules, a shared test vector is the cheapest way to keep them honest.
- **A green check must mean something.** The fail-closed test gate was worth more than
  adding tests.
- **Not deploying is a decision too.** The trusted backend is implemented and tested.
  Choosing not to pay for it, and documenting what that costs, was the right call for a
  personal app.
- **Colour is information.** A red accent on a positive number, or a green zero-day
  streak, reads as feedback the user didn't earn. In this kind of app, presentation is
  part of correctness.

## Project status

- **Published:** [v1.0.26](https://github.com/shareef01/tabakpp/releases/latest) (Android
  APK with checksum) and the web app at [tabakpp.web.app](https://tabakpp.web.app).
  See the [release notes](.github/release-notes/v1.0.26.md). It fixes offline edits that
  could be lost and makes exports consistent, on top of the
  [17 December 2026 audit](docs/audit-2026-12-17/README.md) fixes in v1.0.25.
- **Before updating Android from v1.0.24 or older:** open tabak++ while connected to the internet
  and let any offline changes synchronize. Changes that have not synchronized before the
  update may be lost. Data already synchronized with your account is not deleted. See
  [issue #211](https://github.com/shareef01/tabakpp/issues/211).
- **Platforms:** Android (minSdk 26) and modern browsers. iOS is not a target: the
  Compose shell shows an explicit "unsupported" screen.
- **Known limitations:** logging and editing need a connection; up to 8 trackers; euros only;
  totals are owner-editable on the Spark plan.

## Technical documentation

| Document | Contents |
|---|---|
| [SETUP_GUIDE.md](SETUP_GUIDE.md) | Local setup, Firebase configuration, emulators, signing, staging |
| [docs/PORTFOLIO_CASE_STUDY.md](docs/PORTFOLIO_CASE_STUDY.md) | Longer engineering case study |
| [docs/financial-semantics.md](docs/financial-semantics.md) | Spend, savings and baseline rules |
| [docs/migration-and-recovery.md](docs/migration-and-recovery.md) | Schema migrations and recovery |
| [shared-tests/README.md](shared-tests/README.md) | Contract fixture format |
| [SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md) | Threat model, data handling |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Invariants a change must not break |

Quick start: the web demo with synthetic data needs no Firebase account.

```bash
cd webApp && npm ci && npm run build:demo && npx vite preview --config vite.screenshot.config.js
```

## License

[MIT](LICENSE) © 2026 shareef01
