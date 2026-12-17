# 07 — Migration, compatibility and deployment notes

Audit 2026-12-17 · base `f83c11a` · companion to `docs/migration-and-recovery.md` and
`docs/financial-semantics.md` (which remain valid for Option B / disaster recovery).

## 1. What changes in stored data

**One optional field is added to `days/{date}`: `rev`.** Nothing is renamed, removed or rewritten;
no backfill job is required.

| Field | Type | Presence | Meaning |
|---|---|---|---|
| `days/{date}.rev` | positive integer | optional; absent = 0 | per-document write version, bumped by every count/status/snapshot mutation of that day; used by clients to acknowledge optimistic counter ops |

- New clients (this branch) write `rev` on day mutations and return it from counter transactions.
- Old clients never send it; their field-level updates leave it untouched (rules allow the field
  and allow updates that do not change it). Two legacy serializations are explicitly accepted:
  an old Kotlin `DayDocument` encodes its default `rev: null`, and an old client's full `set()`
  may omit `rev` entirely. Rules treat `null`/removed as "no revision" while still rejecting
  non-integer, zero or decreasing values. This was found on-device (`testD3b`) and re-verified
  with new rules tests; without it, old APKs would have failed to create or full-replace days.
- Old clients decode day documents with `rev` harmlessly: GitLive 2.8.0 `FirebaseClassDecoder`
  iterates only descriptor fields (verified in bytecode), and the web client reads plain objects.
  This is the same compatibility mechanism used when `updatedTrackerId` was added.
- `DayDocument.rev` is `Int?` with default `null`; Kotlin serialization omits null
  (`explicitNulls = false`), so JSON exports include `rev` only when set. Web `ExportBuilder`
  matches that exactly (`rev` omitted when absent, included when present).

Other compatible changes:
- Web JSON export now includes `profile.timeZone` when set (Android already did) and `rev` when set.
- Android Firestore uses an in-memory cache (`persistenceEnabled = false`). No data migration:
  the previous on-device SQLite cache is simply not read; the next online start loads from the
  server. Users who were offline will see the normal offline/retry error instead of stale cache
  (the app already refused writes offline; README states logging needs a connection).
- Functions (parked, undeployed): `MANUAL_CREATE` now rejects a date after the server-resolved
  current tracking day; `roundMoney` tolerance is magnitude-scaled. No schema change.

No new subcollection, no change to `users/{uid}`, `configs`, `logs`, `meta`, `dailyFinancials`,
`financialOperations`, `trustedOperations`, `trustedDeletedLogs`, `trustedRateLimits`, and no
change to `/users/{uid}` rules except the day `rev` allowlist/validation.

## 2. Rollout order (required)

1. **Deploy `firestore.rules` first** (adds optional `rev` to `validDayShape`/`validDayUpdate`;
   strictly additive). Old clients remain fully functional.
2. Deploy **web** (static site) and **Android** clients. Each new client starts writing/using
   `rev`; old clients still interoperate as above.
3. Optional: redeploy the parked Functions with the DOM-06/rounding changes only if/when Option B
   is activated (requires Blaze; explicitly not done by this audit).

**Rollback (corrected by Phase 2 — see `../audit-2026-12-17-phase2/03_MIXED_VERSION_COMPATIBILITY.md`,
`12_RELEASE_AND_ROLLBACK_PLAN.md`):** do **not** restore v1.0.24 rules while rev-bearing documents
exist. Old rules reject *field-level* updates on any rev-bearing day (including legacy v1.0.8+ and
current clients); only old v1.0.6/v1.0.7 full-replace succeeds (and strips `rev`). Recommended
rollback is forward-only: roll back clients/web and keep the rev-aware rules (a strict superset for
old clients). If the schema must be reversed, first stop new `rev` writes (web rollback + a no-rev
Android build/adoption), then scrub `rev` from every `days` document under the rev-aware rules
(`deleteField` is allowed; emulator-tested), verify zero `rev` documents, and only then deploy old
rules. No data rollback is needed because no existing document is rewritten by rollout.

## 3. Mixed-version compatibility matrix

| Writer → reader | Old web | Old Android | New web | New Android |
|---|---|---|---|---|
| Old v1.0.8+ updates a rev-bearing day (updated rules) | allowed (rev unchanged) | allowed | allowed; `rev` stays, overlay acks/reset-handles | same |
| Old v1.0.6/v1.0.7 Android full-replaces a rev-bearing day (updated rules) | `rev` removed; current clients reset-handle | same | same | same |
| Any field-level update on a rev-bearing day **under old v1.0.24 rules** | **denied** | **denied** | **denied** | **denied** |
| New client updates a legacy rev-less day | n/a | n/a | sets `rev=1` | sets `rev=1` |
| Old client creates a day after lease/migration | allowed (old shape) | allowed | readable, `rev` treated as 0 | readable, `rev` null |
| Old client on closed day | frozen rules still apply | frozen rules still apply | rules allow rev bump on count correction | same |
| Old Android deletes account | tombstones + wipes (base rules) | same | same | same |

Rules tests pin the old-client shapes: create without `rev`; create with `rev: null`; update a
rev-bearing day without touching `rev`; old full-replace removing `rev`; new-client rev-1 update;
closed-day rev bump with frozen snapshots.

Known pre-existing mixed-version limits (unchanged): old APKs do not write `trackerSnapshots` on
some paths / do not know `timeZone`; `activeCounts` legacy fields are still accepted; a 9th
tracker created concurrently on two devices fails closed at the day write.

## 4. Account deletion and migration guarantees

- Deletion is unchanged at the storage level: tombstone first, wipe six client subcollections,
  keep the minimal tombstone, delete Auth. The `rev` field does not affect wipe coverage
  (`AccountWipeCoverageTest`, rules tests).
- **L-02 change:** migration/backfill/avatar moves now skip a tombstoned profile. This removes
  denied writes in the `DATA_WIPED_AUTH_REMAINED` recovery flow and on a stale second device
  during a wipe; retry-deletion guidance is the only message.
- **SEC-01 change:** after account deletion or sign-out, no Firestore SQLite cache remains on
  Android. The permanent UID tombstone remains server-side by design (disclosed in `PRIVACY.md`).
- **DOM-02 change:** an edit to a tracker restamps that tracker's snapshot on **today's open
  day only** and bumps `rev`; closed and historical days remain frozen. An edit made after the
  day has rolled over touches only the config. Offline-queued web config edits (no tracking
  date) still update only the config; see residual risk.
- **DOM-01 change:** the displayed "Est. Recovered" estimate changes for existing accounts (it now
  includes day-doc history and stamped targets). This is a display correction only; no stored
  money/units are rewritten.
- **QA-03 change:** rounded money for new writes can differ by one cent from old clients at
  exact half-cent ties at large magnitudes (the corrected value is the half-away-from-zero
  result). Existing stored aggregates keep their historical values; new operations round
  correctly, and old clients may still produce the old cent on their own writes until updated.
  No repair is needed or performed.
- **DOM-06 change:** the trusted boundary rejects future-dated manual entries once redeployed;
  existing legacy future-dated logs (if any) are not touched.

## 5. Data repair / reconciliation

No automated repair is run by this audit. If an account is suspected inconsistent, use the
existing pure primitives (documented in `docs/financial-semantics.md` §14 and
`docs/release-hardening/`):

- `expectedLifetimeAggregates(days, logs)` / Kotlin `expectedLifetimeAggregates` — dry-run
  comparison of stored lifetime vs folded day/log credits.
- `optionBDailyDryRun` (stateless, Option-B preparation only — see DOM-04 caveat).
- `scripts/migrate-staging.mjs` / `migrateAccount` callable — staging/emulator only, dry-run
  default, explicit `--live --yes`; never run against production by this audit.

The three-planet rule from `docs/migration-and-recovery.md` still applies: never revert rules to
"fix" a migration; use compensating writes and exports.

## 6. Verification of compatibility

- Rules tests: `rev` accept/reject/monotonic/old-client/no-rev-create/null/full-replace/closed-freeze (`142` total).
- Emulator tests: rev monotonic + parallel ×5 + old-client update + tombstone no-op + recovery
  behaviour (`218` total across 4 files).
- Contract fixtures: `moneyRounding` and `recoveryMinutes` cover both clients (96 vectors);
  existing legacy fixtures unchanged and passing.
- Kotlin tests: legacy `DayDocument` positional constructions still compile (field added at the
  end, nullable default); JSON export omits null `rev`; ExportIntegrationTest passes.
- Instrumentation (see `08_VERIFICATION_REPORT.md`): old-client-style update? Covered by rules;
  emulator repository tests cover rev bump, DOM-02 restamp, tombstone no-op, malformed restore.
