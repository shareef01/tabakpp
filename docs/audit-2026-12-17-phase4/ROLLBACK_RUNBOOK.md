# Rollback runbook — Spark / LEGACY (v1.0.25 candidate)

Human-owned. No rollback was executed by this audit. The Phase 2 audit proved
that restoring original v1.0.24 Firestore rules may reject writes to documents
already containing `rev`; therefore:

- **Retain the updated revision-compatible Firestore rules during client
  rollback.**
- **Never restore incompatible legacy rules while revision-bearing documents
  exist.**
- **Do not remove `rev` fields as an improvised rollback migration.**
- **Do not restore legacy cache files.**
- **Do not claim downgrading the application recovers deleted pending
  mutations** — they were removed from local storage and are unrecoverable.
- Prefer a **forward fix** or a previously qualified **compatible
  privacy-preserving client** if an Android rollback is necessary.
- Rolling back to a **persistence-enabled legacy Android version** (v1.0.24 or
  earlier) may reintroduce disk-cache privacy risks and is not a recovery
  mechanism for IR-02-A-deleted pending edits.

## 1. Triggers

| Trigger | Component | Action |
|---|---|---|
| Rules deployment causes unexpected `PERMISSION_DENIED` on writes that should be allowed | Firestore rules | Evaluate forward fix; do **not** restore v1.0.24 rules while rev docs exist. If rules must be reverted, use the tested scrub recovery only with explicit approval (see §2.1). |
| Web release causes counter sync / data-integrity or crash regression | Web/PWA | Roll back hosting to the previous known-good `webApp/dist` build (redeploy previous release artifact/commit). Rules stay updated; old web client writes `rev`-free/preserving updates and remains compatible with updated rules. |
| Android release causes crash, startup, sync or cleanup regression | Android | Halt rollout (GitHub Release edit/withdraw announcement; cannot force-uninstall). Ship a forward-fix APK with higher `versionCode`; or provide a previously qualified compatible privacy-preserving client (higher versionCode). Do not instruct users to downgrade to a persistence-enabled v1.0.24 APK. |
| Android cleanup failure reports/startup issues | Android | Forward fix; cleanup is best-effort and never blocks startup. Files remain and retry next startup; do not add a reset/lockout. |
| Option B / ledger unexpectedly active | Web/Android | Disable flag/deploy; verify no MIGRATING/OPTION_B accounts; escalate. |

## 2. Component procedures

### 2.1 Firestore rules

- **Normal rollback:** keep current revision-compatible rules during any client
  rollback; rules are a superset for old clients (Phase 2 mixed-version matrix,
  17 emulator tests).
- **Exceptional schema reversal (avoid):** only with explicit approval and
  after stopping new `rev` writes: roll back web + release a no-rev Android
  build/adoption, scrub `rev` from every `days` document under rev-aware rules
  (`deleteField` allowed; tested), verify zero `rev` documents, then deploy old
  rules. Do not do this as an improvised migration.
- **Verification:** update rules only via `firebase deploy --only firestore:rules`
  from the approved commit; verify in Console; smoke-test own read/write,
  cross-user denial, legacy field update on rev-bearing day, malformed-rev
  repair. Rollback approval and exact commit SHA must be recorded.
- **Known limitation:** some denied legacy field updates surface via the
  rules expression budget (`PERMISSION_DENIED`), not a clear message; see
  Phase 2/3.

### 2.2 Web/PWA

- **Triggers:** counter acknowledgement regression, sync failure, crash, PWA
  update failure, unexpected ledger/Option B UI.
- **Action:** identify previous known-good web build (commit/tag/artifact);
  rebuild from that commit with production env (`VITE_OPTION_B_LEDGER` unset)
  and deploy `firebase deploy --only hosting` (operator credentials). Rules
  remain updated.
- **Verification:** counter increment/decrement, rollover, export, sign-in;
  verify `/sw.js`/precache update and that a refresh loads the rolled-back
  bundle; monitor error reports. Users may need one reload due NetworkFirst;
  no forced update.
- **Note:** rolling back web does not touch server data or legacy Android
  caches; Android cleanup remains forward-only.

### 2.3 Android

- **Triggers:** crash/ANR, startup failure, cleanup failure spike, sync/data
  regression, accessibility regression, unexpected Option B route.
- **Rollback limitations:** distribution is GitHub Releases APK; users install
  manually (no Play auto-update/staged rollout). `versionCode` must increase for
  any replacement; Android does not support installing a lower versionCode over
  a higher one (normal install). Do not ask users to uninstall/clear data
  unless explicitly approved; uninstall/clear removes local prefs/notice state
  but not synchronized server data.
- **Preferred action:** forward-fix build with a higher versionCode through the
  protected release workflow (new patch version/tag; never move/delete tags).
- **Compatible privacy-preserving fallback:** only a previously qualified
  client that keeps memory-only persistence and does not claim recovery of
  deleted pending edits; it must have a higher versionCode than the bad build
  (or explicit user uninstall, which is discouraged).
- **Do not:** restore legacy cache files, downgrade to v1.0.24
  persistence-enabled APK, or claim deleted unsynchronised edits are recovered.
- **Notice-state note:** rolling back to a pre-Phase-4 build loses the upgrade
  notice; cleanup still runs in any Phase 1–3 build, but failure/retry reporting
  and accurate notice are Phase 4 features. Forward fix preferred.
- **Verification:** install candidate over prior on a test device/AVD, launch
  offline/online, check Auth retention, sync, cleanup logs, notice state,
  sign-out/account switch/delete; verify versionCode monotonicity.

## 3. Data recovery

- Synchronized server data is unaffected by client/rules/web rollback; no data
  rollback or migration is required.
- Unsynchronised legacy Android mutations deleted under IR-02-A are **not
  recoverable** (no importer/backup/downgrade cache). Support must not promise
  recovery.
- Backups: Android backup/device transfer of app data is disabled by manifest
  and extraction rules; the audit did not inspect production backups. The human
  operator should confirm backup/retention policy separately if needed.

## 4. Post-rollback verification

1. Rules: smoke tests + no new PERMISSION_DENIED on normal writes.
2. Web: critical flows + PWA update; monitor errors.
3. Android: install/launch, Auth/session, counter sync, day rollover, cleanup
   log outcomes (`REMOVED`/`NOTHING_TO_DO`/`INCOMPLETE`), no crash spikes.
4. Data: verify no server data loss/corruption; do not run destructive checks on
   production data.
5. Record: trigger, decision, commit/tag/hosting version, checks, residual
   risks and user communication.
