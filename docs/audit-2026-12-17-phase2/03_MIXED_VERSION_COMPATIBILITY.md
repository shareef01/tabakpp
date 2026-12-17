# 03 — Mixed-version compatibility and rollback safety

Evidence: `webApp/src/firestore.compat.rules.test.js` (17 emulator tests, old +
new rules side by side; run included in `evidence/rules-compat.log`), the
existing 142 rules tests, `shared-tests/rules/firestore.rules.v1.0.24` (verbatim
v1.0.24 rules fixture), `evidence/released-write-shapes.txt`.

## 1. What changed in the rules

`git diff f83c11a..HEAD -- firestore.rules` (Phase 1 + Phase 2) adds only:

- `rev` in the `days/{date}` field allowlists (`validDayShape`, `validDayUpdate`).
- create: `rev` optional; `null` treated as absent; otherwise whole number 1..1e9.
- update: `rev` unchanged (old clients) or removed (old full-replace) or set to
  `null` is allowed; a present changed value must be a whole number 1..1e9 and
  strictly greater than a valid previous value. Missing/null/malformed previous
  values are treated as 0 (repair), avoiding a rules type-comparison evaluation
  error.
- Comments only otherwise. No rule was loosened for authorization/ownership,
  ledger, receipts, tombstone or closed-day freezes.

## 2. Matrix (executed, not theoretical)

`L` = released legacy client shape: v1.0.8+ field-level `updateFields`/`updateDoc`;
`L66` = v1.0.6/v1.0.7 Android full `set(dayRef, DayDocument)` (no `rev`, no
`updatedTrackerId`); `N` = current client (writes `rev`).

| # | Client / doc state | Rules | Expected | Result |
|---|---|---|---|---|
| 1 | L create rev-less day; L update rev-less day | original v1.0.24 | allow | **PASS** |
| 2 | N create with `rev`; N update adding `rev` | original v1.0.24 | deny | **PASS** (strict allowlist rejects unknown field) |
| 3 | L field update on doc containing `rev=11` | original v1.0.24 | deny | **PASS** (merged result still contains `rev`; denied — may surface as "maximum 1000 expressions" evaluation denial in some payloads, still denied) |
| 4 | L66 full replace on doc containing `rev=11` | original v1.0.24 | allow, `rev` removed | **PASS** (old rules only see rev-less result) |
| 5 | Read a rev-bearing doc | original v1.0.24 | allow | **PASS** |
| 6 | L field update on rev-bearing doc | updated | allow, `rev` unchanged | **PASS** |
| 7 | L create without `rev`; create with `rev:null` | updated | allow | **PASS** |
| 8 | L66 full replace (counter / closeDay / historical / deleteConfig shapes) on rev-bearing doc | updated | allow, `rev` removed | **PASS** (4 shape tests) |
| 9 | N create/update with increasing `rev` | updated | allow | **PASS** |
| 10 | N update with `rev` 0/-1/1.5/'1'/true/object | updated | deny | **PASS** |
| 11 | N update with `rev: null` or removed (`deleteField`) | updated | allow (reset/scrub) | **PASS** |
| 12 | N update and prior rev missing/null/string/float/0/negative/object | updated | repair (set `rev=1`) allowed | **PASS** (rules evaluation error fixed) |
| 13 | L field update on doc with malformed `rev` (unchanged) | updated | allow | **PASS** |
| 14 | N update after legacy reset (rev absent → rev=1) | updated | allow | **PASS** |
| 15 | N update with same `rev` (unchanged) | updated | allow (legacy field updates are indistinguishable; monotonicity enforced on change) | **PASS** |
| 16 | Rollback recovery: rev doc under old rules blocks field updates; after rev scrub, old rules allow update again | both | pass | **PASS** |

Notes:
- The Phase 1 report said "old clients never full-set existing days". **False**
  for Android v1.0.6/v1.0.7 (rows 4, 8). This is the reachability root of the
  revision-reset defect in `02_CONCURRENCY_AND_REVISION_ANALYSIS.md`.
- Old rules + rev-bearing docs also deny *legacy v1.0.8+* field updates (row 3).
  A rules rollback therefore breaks ordinary day writes even for clients that do
  not know `rev`.
- Under old rules, some denied rev-bearing/rev-malformed updates fail through
  the 1000-expression budget (Firestore evaluates the heavy `validDayCountMap`
  path) rather than a clean `hasMore` denial. The write is still denied; the
  error text is confusing. This is a property of the v1.0.24 ruleset, not a
  security regression; the updated rules avoid the type-comparison error for
  malformed rev.

## 3. Client rollback

| Action | Compatibility |
|---|---|
| Roll back **web** to v1.0.24 while updated rules stay | Safe: old web updates days in place (preserves `rev`), creates days without `rev`; new Android clients keep writing `rev`; old web ignores unknown fields. |
| Roll back **Android** to an old APK (impossible to force remotely) | v1.0.8–v1.0.24 are compatible with updated rules (field updates preserve `rev`). v1.0.6/v1.0.7 are allowed and drop `rev`; current clients tolerate the reset (bounded grace) but old v1.0.6/7 cannot see day economics introduced after v1.0.6 (pre-existing limitation). |
| Roll back **web** and keep old rules | NOT safe while any day has `rev`: old rules reject field updates (row 3) and new-client writes (row 2). |

## 4. Rules rollback — safe sequence

**Recommended: do not roll back the rules to v1.0.24.** The updated ruleset is a
strict superset for old clients (all legacy operations tested pass) and is
required for `rev`-bearing docs. If another rules change must be rolled back,
restore a ruleset that still contains the `rev` allowlist (forward-fix), not the
v1.0.24 file.

If a full schema reversal to v1.0.24 rules is genuinely required:

1. **Stop new `rev` writes first.** Roll back the web bundle. Android cannot be
   downgraded remotely: release a no-rev Android build (or accept that
   un-updated current clients will have day writes denied). Old v1.0.6/v1.0.7
   APKs do not write `rev`; old v1.0.8+ preserve it but do not add it.
2. **Scrub `rev` from every `days/{date}` document while rev-aware rules are
   still active.** An owner/current client can do this with a field delete;
   `firestore.compat.rules.test.js` proves `updateDoc(day, {rev: deleteField()})`
   is allowed, and after a scrub old v1.0.24 rules accept legacy updates again
   (row 16). For bulk/admin recovery use a script with explicit project and
   emulator/owner credentials (never run by this audit); verify count of
   `days` docs with `rev` is zero and that no current client is still running.
3. **Only then deploy v1.0.24 rules.** Keep a rollback copy of the updated
   rules and the dry-run scrub output.
4. If a day is missed, it remains un-updatable under old rules until scrubbed;
   v1.0.6/v1.0.7 full replace can still overwrite it and remove `rev`, but
   v1.0.8+/web cannot.

Data rollback is never needed: no existing document was rewritten by rollout;
`rev` is additive. Legacy resets are handled by current clients.

## 5. Deployment sequence (required)

1. Deploy `firestore.rules` first (additive; old clients unaffected).
2. Deploy web bundle and the new Android APK; monitor for day-write denials.
3. No data migration, no Functions deployment, no App Check, no Blaze.
4. Rollback clients first if needed; **never restore v1.0.24 rules while
   rev-bearing docs + field-updating clients exist**; use the scrub sequence
   above if schema reversal is unavoidable.

## 6. Residual compatibility limits

- v1.0.6/v1.0.7 full replacement can drop newer fields (`rev`,
  `updatedTrackerId`, ...) — pre-existing legacy LWW semantics; current client
  tolerates the `rev` reset with a bounded transient (see 02).
- Malformed historical `rev` is repairable by web/current writes; Kotlin's
  typed decoder still rejects a day with a malformed `rev` (safe refusal, no
  data loss); a production day should never have a malformed `rev` because only
  current clients write it and rules validate on create/change.
- Old rules + closed-day rev docs: old rules see `rev` as unknown key and deny
  field updates; same rollback rule applies.
