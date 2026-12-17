# 05 — Security and privacy assessment

Base `f83c11a` · after remediation · sources: `findings/security.md` (independent security
specialist), `findings/qa.md`, `findings/integrity.md`, lead verification, `firestore.rules`,
`webApp/src/firestore.rules.test.js`, `webApp/src/services/*.emulator.test.js`,
`docs/audit-2026-12-08/README.md`, `SECURITY.md`, `PRIVACY.md`.

## 1. Threat model as implemented

- Production runs on the Firebase **Spark** plan in **LEGACY** mode: clients write directly to
  Firestore and `firestore.rules` is the authorization and write-shape boundary. API-key
  restrictions are the only abuse control; **App Check is deliberately not installed** (no
  provider/token/enforcement; reintroduction is guarded by `webApp/src/firebase.test.js`).
- The accepted residual is that an account **owner** can rewrite their own financial totals with
  a modified client (rules cannot recompute money); this is documented in `SECURITY.md` and
  `README.md` and is not a cross-user boundary. Option B (trusted callables + `financialLocked`)
  is written and emulator-tested but **not deployed**; client `financialMode` is immutable in rules.
- Every document lives under `/users/{uid}/…`; every `allow` is gated by `isOwner(userId)`
  (`request.auth.uid == userId`); the catch-all denies; `trustedOperations`,
  `trustedDeletedLogs`, `trustedRateLimits` are explicit deny for all clients. Permission
  namespaces are immutable/append-only where required (`financialOperations` update:false,
  `financialMode` client-immutable, closed-day snapshots frozen, tombstone permanent).

## 2. Authorization map (verified against every client write path)

| Path | Read | Create | Update | Delete |
|---|---|---|---|---|
| `users/{uid}` | owner | owner; full valid profile starts LEGACY, or bare `{deleting:true}` | owner; settings-only vs mutation-only split; no financialMode; tombstone/lease fences | owner; not locked, not tombstoned, no lease |
| `configs/{id}` | owner | owner + profile exists + accountWritable + validConfig | same | owner + not locked + accountDeletable |
| `logs/{id}` | owner | owner + not locked + accountWritable + validLogEntry | same + logDate & snapshots immutable | owner + not locked + accountDeletable |
| `days/{date}` | owner | owner + not locked + accountWritable + date==id + shape (now optional `rev`) | same + date immutable, closed snapshots frozen, one-way flags, monotonic `rev`, late-stamp rule | owner + not locked + accountTombstoned only |
| `meta/{id}` | owner | owner + accountWritable, id-scoped shapes (profile / dayStatusBackfill / legacy marker) | same | owner + not locked + accountDeletable |
| `dailyFinancials/{date}` | owner | owner + not locked + accountWritable + ledger shape | same + one-way folded flag | owner + not locked + accountDeletable |
| `financialOperations/{id}` | owner | owner + not locked + accountWritable + receipt shape | **deny** (immutable) | owner + not locked + accountDeletable |
| `trustedOperations` / `trustedDeletedLogs` / `trustedRateLimits` | **deny** | **deny** | **deny** | **deny** |

Verification: 141 emulator rules assertions (136 at base + 5 new `rev` cases), including
unauthenticated access to all paths, unknown-collection denial, cross-user read/write on profile,
days, meta, ledger, receipts, logs/ledger under OPTION_B, one day delete, and the trusted
namespaces. The client payload cross-check found no legitimate write rejected and no security
field unguarded (A01/A23).

## 3. Account lifecycle and deletion

Phases (web `deleteAllUserData`, Android `FirebaseRegistryRepository.deleteAllUserData`):

1. Re-authenticate (password or Google) so Auth deletion is permitted.
2. **Tombstone** the profile (`deleting:true`) inside a transaction — a fence: every non-deleting
   write on the profile and every subcollection write is denied from then on.
3. Paginated batch-delete of all six client-writable subcollections: `configs`, `logs`, `days`,
   `meta`, `dailyFinancials`, `financialOperations` (the rules-matched set; guarded by
   `AccountWipeCoverageTest` + web static guard).
4. Replace the profile with the minimal `{deleting:true}` tombstone.
5. Delete the Firebase Auth user with retries; on persistent failure (e.g.
   `requires-recent-login`) sign out and surface `DELETE_INCOMPLETE_MESSAGE`. The tombstone makes
   the retry resumable ("sign in again and retry Delete Account") and stops stale tokens from
   recreating data.

Interruption at any phase: before/during the wipe it is resumable; after step 2 no client can
write; after step 4 a retry wipes remaining docs and deletes Auth. The permanent UID tombstone is
disclosed in `PRIVACY.md`; recovery is admin Auth deletion.

Guarantees that cannot be met client-only:
- A **MIGRATING/OPTION_B** account is rules-locked from client deletes; deletion requires the
  trusted `deleteAccountData` callable (Blaze). No such account exists on Spark today; this is a
  documented limitation.
- A wiped-but-Auth-retained account keeps the tombstone forever; signing in again triggers
  bootstrap — **L-02** previously caused denied migration/backfill writes there; now all
  bootstrap migrations/backfill no-op on `deleting:true` (web + Android; tests added).
- Local device cache: **SEC-01** (P3) — Android native Firestore defaulted to persistent SQLite
  cache, and `clearPersistence()` cannot run against a live client while the swallowed failure
  left deleted/signed-out history on disk. **Fixed**: Koin injects Firestore with
  `persistenceEnabled = false` (in-memory cache, web parity); source guard test added. Web uses
  the default in-memory cache; service worker never caches Firestore/Auth traffic.
- No user data exists outside the Firestore subtree (no Storage, no analytics/crash SDK).

Deletion is **irreversible by design** once tombstoned; owner can recover only by admin Auth
deletion + fresh signup. This is documented and accepted.

## 4. Cross-account isolation and account switching

- Web registry state and all six listeners key on `uid` and are cleared before new listeners
  attach; `HistoryScreen` guards `historyUpdate` by uid; `useRegistry` tests cover uid switches.
- **QA-02/SEC-02 (P2, fixed)**: `AppContent` stayed mounted across account changes and retained
  `editTarget`, `editProtocol`, `protocolToDelete`, `isAddOpen`, `isManualEntryOpen`,
  `showEndDayConfirm`, `historyUpdate`. A user A's History edit overlay could reappear for user B
  and Save could target B's deterministic day/log IDs. Fixed by keying the application tree by
  `user.uid` (`AppShell`; token refreshes keep the same uid and do not remount), explicitly
  resetting every account-scoped state on uid change, tagging edit targets with their owner uid
  and rejecting saves for another owner, and clearing `AuthContext.deleteError` on uid change.
  New `App.test.jsx` covers A→B reset and token-refresh stability.
- Android registers listeners per current uid; history paging/cursors reset on `userUid` change;
  `userProfile` filters by auth uid. With persistence disabled, no previous account data is
  readable from a new Firestore instance/process.
- Storage keys: localStorage keeps only `tabak_accent_last` and `tabak_build_id`; sessionStorage
  only auth-intent/pending-delete flags and chunk-reload guard; web Firestore memory-only; SW
  caches same-origin static assets only.

## 5. Credentials, signing and supply chain

- No tracked `.env`, keystore, service account, `google-services.json` or private key in the
  current tree or reachable history; only placeholders in `*.example` files. Local
  `.env.local`, `.env.staging.local`, `google-services.json` are git-ignored and were not read
  into the repository.
- Signing secrets are injected only into the protected `release` environment job of
  `release-android.yml`; `require-ci` has no release secrets; the keystore is decoded to
  `RUNNER_TEMP` and removed (`if: always()`); the build is re-run through a tested
  transient-failure-only retry loop; APK signature is verified with `apksigner` before checksum,
  tag and release; the workflow is `workflow_dispatch`-only from `main`; tag is never moved;
  version input is SemVer-validated before use.
- All GitHub Actions are SHA-pinned (`validate-action-pins.py` passes, self-tests pass); CI and
  instrumentation workflows have `contents: read`; `release-android` grants `contents: write`
  only to the protected release job; no `pull_request_target` or untrusted `${{ }}` interpolation
  into `run` was found.
- Production dependency audit at base had one moderate advisory (`protobufjs ≤7.6.5`); **fixed**
  by lockfile-only 7.6.6 update (no range change). Dev/tooling advisories remain upstream-only
  and are tracked by Dependabot alerts.
- Firebase client identifiers are public by design; API-key restrictions are the abuse control
  (not verifiable from the repo). No paid services, App Check enforcement, or deploys were used.

## 6. Data portability and privacy notice accuracy

- Export is an unbounded, paginated, read-only JSON/CSV copy of profile, avatar, configs, days,
  logs and canonical ledgers (operational receipts/markers excluded by design). **QA-04/SEC-03
  fixed**: web now includes `profile.timeZone` when set and `rev` when present, matching Android's
  model serialization. CSV formula injection is neutralized for ASCII leads on both clients
  (`= + - @ tab CR LF space "`); Unicode/BOM hardening is an information-level residual (QA-O1).
- `PRIVACY.md` / `public/privacy.html` accurately describe stored data, deletion phases, the
  permanent tombstone, the Option-B limitation and the absence of App Check. One accuracy note:
  the notice should mention that `profile.timeZone` may be stored when the Option-B boundary is
  used (it is included in export); no other data category is unmentioned. Diagnostic logs warning
  is present and accurate (web console error objects can include document paths/UIDs).
- **SEC-04/DOM-05 (P3, deferred)**: Android export lacks web's F-06 consistency re-read/retry and
  warning; a concurrent cross-device fold during an Android export can yield an internally
  inconsistent archive with no flag. No server data affected.

## 7. Candidate dispositions (security scope)

A01 no vulnerability · A02 limitation + SEC-01/L-02 fixed · A03 QA-02/SEC-02 fixed ·
A04 no destructive/non-idempotent defect (DOM-03 refuted) · A05 no exposure · A23 CNT-01 fixed,
metadata hardening recorded · A26 timeZone/rev fixed, Android consistency deferred ·
A28 improvement only · A29 accepted trade-off. Full table: `04_FINDING_REGISTRY.md` §D.

## 8. Residual risks (security/privacy)

1. **Owner self-forgery on Spark** (accepted): a modified client can rewrite its own totals;
   cross-user isolation and shape bounds hold. Option B would close this but requires Blaze.
2. **No App Check / API-key-only abuse resistance**: bounded by Spark quotas; enabling App Check
   with current clients would break them until a full re-release; Play Integrity does not cover
   sideloaded APKs.
3. **Permanent tombstone**: self-tombstoning via raw API is unrecoverable without admin Auth
   deletion (documented).
4. **Locked-account deletion** depends on the undeployed trusted function (no production locked
   accounts today).
5. **Local diagnostics** may contain document paths/UIDs in web devtools; not persisted or
   transmitted by the app; no crash/analytics SDK.
6. **Android export consistency** (SEC-04/DOM-05) deferred.
7. **Spark client-side financial math** remains authoritative only for LEGACY; trusted boundary
   is parked.

Verdict: no confirmed cross-user authorization bypass, credential exposure, or remote data-loss
vulnerability was found. The confirmed security/privacy defects (QA-02/SEC-02, SEC-01,
QA-04/SEC-03, L-02) are fixed with regression tests; remaining items are documented residual
risks or P3 parity improvements.
