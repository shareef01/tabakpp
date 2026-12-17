# 05 — Security rules, authorization and rollback safety

Phase 2 adversarial review of `firestore.rules` after Phase 1. Detailed matrix
and rollout sequence: `03_MIXED_VERSION_COMPATIBILITY.md`; raw emulator output:
`evidence/rules-compat.log`, `evidence/rules-full.log`.

## 1. What Phase 2 tested

1. **Every rules change since v1.0.24** (`git diff f83c11a -- firestore.rules`):
   only `rev` allowlist/validation and comments. Ownership, ledger, receipts,
   tombstone, lease, closed-day snapshot freeze and trusted-namespace denials are
   unchanged.
2. **Two rulesets side by side in one emulator run** (`firestore.compat.rules.test.js`,
   17 tests): the verbatim v1.0.24 rules fixture and current rules, with old and
   current client write shapes (including real v1.0.6/v1.0.7 full-replace payloads).
3. **Malformed historical data**: `rev` as string/float/zero/negative/object/null
   on existing docs, and repair by current clients.
4. **Rollback**: what an old-rules deployment does to rev-bearing documents, and
   the executable recovery sequence.

## 2. Confirmed defects found and fixed

### P2-02 — Rules evaluation error on malformed historical `rev` (fixed)

`validDayUpdate` compared `d.rev > before.rev` after only checking
`before.rev == null`/absence. If `before.rev` was a non-numeric malformed value
(string/object/etc.), Firestore returned a rules **evaluation error**, denying
every current-client update to that day permanently. Even though released
clients never write malformed `rev`, the Phase 2 brief requires heterogeneous
data tolerance. **Fix:** treat missing/null/non-whole/non-positive `before.rev`
as 0 (repairable); a present changed value still must be a whole number 1..1e9
and strictly increasing. Tested for string/float/0/negative/object/null; legacy
field update on a malformed-rev doc is also allowed (rev untouched).

### P2-03 — Rules rollback to v1.0.24 is unsafe (documented, no rule fix possible)

Old rules strictly allowlist day fields and do not know `rev`. Results:

- With `rev` present on a day, **legacy v1.0.8+ field updates are denied** (the
  merged result still contains `rev`) and current-client writes are denied.
- Old v1.0.6/v1.0.7 Android full-replace **succeeds** and strips `rev` (old rules
  see a rev-less payload).
- Reads of rev-bearing docs succeed.
- Some denied updates fail through the 1000-expression budget rather than a clean
  `hasMore` denial (the ruleset is unchanged from v1.0.24; no security bypass).
- After `rev` is scrubbed under updated rules, old rules work again (tested).

**Safe sequence** (fully documented in 03): do not restore v1.0.24 rules while
rev-bearing docs and field-updating clients exist. Recommended rollback is
forward-only (keep rev-aware rules; old clients pass all tested legacy writes).
If full schema reversal is mandatory: stop new rev writes (web rollback + no-rev
Android build/adoption), scrub `rev` from every day via allowed owner
`deleteField`/admin job while rev-aware rules are active, verify zero rev docs,
then deploy old rules. Executable evidence: compat tests rows 4, 8, 15, 16.

## 3. Authorization/security posture re-check

- No ownership, tombstone, lease, ledger, receipt, trusted-namespace or
  closed-day freeze rule was loosened. The only new allowance is `rev` on day
  docs, an owner-controlled optimistic-version hint with range/increase bounds.
- No new unauthenticated or cross-user access path was introduced; the updated
  rules still default-deny and every path is `isOwner` gated (existing 142 rules
  tests pass).
- A malformed or adversarial owner `rev` can only affect the owner's own day
  doc; rules still bound it and reject decreases; removal/null is allowed for
  old-client compatibility and is handled by current clients (bounded grace).
- **Dormant Option B** issues found by the independent review (D1–D17 in 06)
  include a migration open-day accounting defect, persisted `__fromConfig`
  snapshot keys, tracker-delete/manual-log interactions, a tracker-edit routing
  regression (`D4` — fixed with a locked-account restamp guard in this Phase),
  missing `deleting` check in the callable, and legacy-log shape changes on
  rollback. These are **not reachable on Spark/LEGACY** (Option B requires
  Blaze + deployed Functions + an operator-set `financialMode`; no client can
  set it and rules make it one-way). They are activation blockers, not current
  production routes; see 06 and 14.
- Accepted residual: owner self-forgery of their own aggregates on Spark; no
  App Check (deliberately not enabled); API-key-only abuse resistance. Unchanged.

## 4. Verdict

Rules remain owner-isolated and fail-closed; the only changes are additive
`rev` handling and malformed-rev repair. Rollback to the old ruleset is **not**
safe and must not be part of a normal rollback runbook; a tested scrub-then-
revert sequence exists for the exceptional case. No new P0/P1 security defect
was found in the active Spark/LEGACY path.
