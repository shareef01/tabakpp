# 12 — Release and rollback plan (Phase 2)

Scope of this plan: the **Spark / LEGACY** web + Android release that contains
Phase 1 + Phase 2 code. **Option B is out of scope and must not be enabled**
(`VITE_OPTION_B_LEDGER` off on web; no `financialMode=OPTION_B` accounts; no
Functions deployment; no Blaze; no App Check). No push/merge/tag/release/deploy
was performed by this audit.

## 1. Preconditions (all must hold before release)

1. All Phase 2 code/docs committed on `audit/2026-12-17`; final verification
   matrix green (10); CI on the branch green (web, rules/emulator, functions,
   Android JVM/lint/debug/release, iOS compile, Android instrumentation with
   JUnit gate).
2. **Human/CI confirmation of the real-APK Android upgrade** cache sweep on a
   device/emulator with a seeded old cache (local verification is synthetic;
   see 04).
3. Option B remains disabled; `financialMode` on every production profile is
   absent/`LEGACY`; `VITE_OPTION_B_LEDGER` is not `1`; no Functions deployment.
4. Operator acknowledges the accepted Spark residuals (owner self-forgery, no
   App Check, permanent tombstone, no durable offline outbox) in
   `13_RESIDUAL_RISKS.md`.
5. Manual/CI a11y and PWA checks pass; release build produced and signed by the
   protected release workflow (not locally).

## 2. Deployment order (forward)

1. **Deploy `firestore.rules` first.** Additive `rev` allowlist + malformed-rev
   repair. Old clients are unaffected (compat matrix rows 1, 4, 6, 7, 8).
2. **Deploy web** (static bundle). Old Android clients keep working; new web
   starts writing `rev` and using reset-tolerant acknowledgement.
3. **Roll out Android** (new APK). No data migration; no server rewrite.
4. No Functions deployment, no Blaze, no App Check, no schema migration.
5. Monitor day writes (`PERMISSION_DENIED`), client errors, and the new Android
   cache-cleanup log line (counts only) for regressions.

## 3. Rollback

### 3.1 Client rollback (normal)

- **Web:** revert to the previous bundle. Safe with updated rules: old web
  updates days in place (preserves `rev`), creates days without `rev`; current
  Android clients keep working. No data rollback needed.
- **Android:** cannot be downgraded remotely. Current APK can be replaced by a
  newer APK; old v1.0.8–v1.0.24 APKs are compatible with updated rules (field
  updates preserve `rev`). Old v1.0.6/v1.0.7 full-replace removes `rev`; current
  clients tolerate it (bounded transient). No data rollback needed.
- **Do not restore v1.0.24 rules while rev-bearing documents exist** (P2-03).
  Keep rev-aware rules; they are a strict superset for old clients.

### 3.2 Rules rollback (exceptional — schema reversal)

Only if the `rev` field itself must be removed:

1. Stop new `rev` writes: roll back web; release a no-rev Android build (or
   accept denied writes on un-updated current APKs); old v1.0.6/v1.0.7 do not
   write `rev`, old v1.0.8+ preserve it.
2. Under the **rev-aware** rules, scrub `rev` from every `days/{date}` document
   (`updateDoc(day, {rev: deleteField()})` is allowed and tested; use an owner
   session or an admin/emulator job with explicit project, never production
   without approval). Verify zero `rev` keys remain and no client is re-adding
   it.
3. Only then restore v1.0.24 rules. Retest old-rules write path on a sample day
   (compat row 16).
4. If a day is missed, it remains un-updatable under old rules until scrubbed
   (v1.0.6/v1.0.7 full replace can still overwrite and strip rev).

### 3.3 Data rollback

None needed: rollout only adds an optional field; no document is rewritten; no
migration is executed. If a bad client write occurs, use normal history editing
or restore from export; do not restore old rules as a "fix".

## 4. Option B activation (explicitly NOT part of this release)

If Option B is ever pursued: first close all OB-1…OB-17 blockers in 06, deploy
Functions/CSP/Blaze, set the web flag, migrate a test account, verify ledger/
rollback, then migrate users. Until then, keep `financialMode=LEGACY` and the
web flag off. Dormant code is present but unreachable.

## 5. Post-release checks

- CI Android instrumentation (`connectedDebugAndroidTest` + JUnit gate) passes
  on the branch; keep testL/testM green.
- Spot-check legacy v1.0.8–v1.0.24 day updates against updated rules in
  staging/emulator (compat matrix).
- Verify legacy cache cleanup on an upgrade device (`run-as`/databases listing
  has no `firestore.*` after first launch).
- Monitor client errors for `PERMISSION_DENIED` on day writes and for
  `NOT_FOUND` callable errors (should be none on Spark LEGACY).
