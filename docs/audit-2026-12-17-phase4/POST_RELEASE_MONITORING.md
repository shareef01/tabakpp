# Post-release monitoring and support (privacy-preserving)

Use existing authorised monitoring/support infrastructure only. Do **not**
introduce tracking, invasive telemetry, SDKs, or collection of user content.
No identifiers, emails, document paths, mutation payloads or tracking data may
be logged or attached to tickets. Counts and error codes are sufficient.

## 1. Signals to watch after rollout

| Area | What to watch (aggregate / privacy-safe) | Initial expected signal | Escalation threshold |
|---|---|---|---|
| **Rules errors** | Rate/volume of `PERMISSION_DENIED` on day/config writes; error code only, no doc contents | Low/zero; legacy field updates on rev-bearing days must be allowed | Any sustained rise or reports of normal writes failing → rollback/forward-fix assessment |
| **Counter sync** | User reports of stuck/double counts, stale counts; compare support tickets; existing error surfaces | None expected; Phase 2/3 rev acknowledgement tested | Cluster of reports or reproducible regression → hotfix/forward fix |
| **Historical financial consistency** | Reports of changed totals/spend/streak or export mismatches | No migration; server data unchanged | Any reproducible inconsistency → stop broader announcement, investigate |
| **Auth / account isolation** | Sign-in failures, cross-account visibility reports, tombstone/delete issues | No auth change; isolation rules unchanged | Any cross-account report → immediate escalation/incident |
| **Legacy cleanup** | App logs (operator/CI device capture only) `outcome=REMOVED/NOTHING_TO_DO/INCOMPLETE`, `pendingStatus=NONE/DETECTED/UNKNOWN`, `failed`, `remaining`; support reports of notice/retry | Clean sync upgrades: `REMOVED`; pending: `DETECTED` + notice; rare `INCOMPLETE` | Repeated `INCOMPLETE` on supported devices or cleanup blocking startup → investigate filesystem/device conditions |
| **Startup failures / crashes** | Crash-free rate / ANR reports via existing store/OS channels (if available) | No expected increase; cleanup never blocks launch | Spike or startup crash → halt rollout/forward fix |
| **Reports of lost offline changes** | Support ticket count/category only | Expected possible under IR-02-A for unsynchronised legacy edits; notice/advisory explain | If reports exceed expected or involve synchronised data → investigate; never promise recovery |
| **PWA update failures** | Errors loading new bundle, stale SW, blank page reports; existing error reporting | One reload may be needed (NetworkFirst) | Cluster → rollback hosting / forward fix |
| **Android stability** | Crash/ANR rate (existing OS/store channel), release health | Baseline | Spike → halt announcement/forward fix |
| **Unexpected Option B / callable errors** | Any `NOT_FOUND`/callable traffic or ledger UI reports | None expected (flag off, LEGACY only) | Any occurrence → verify config, disable, escalate |

Do not use ad-hoc production database dumps or user data to monitor. If a
specific report needs investigation, use the existing authorised support process
and minimum necessary data with user consent.

## 2. Support instructions for affected users

For users reporting unsynchronised legacy offline edits lost after update:

- Explain **IR-02-A**: this privacy update removes the older locally stored
  Firestore cache; changes that had not synchronised before the update were
  intentionally removed under the approved privacy policy and **cannot be
  recovered by tabak++**.
- Confirm **data already synchronised** with their account is not deleted by
  this cleanup; ask them to sign in online and check their synced trackers,
  history and exports.
- Do **not** promise recovery, do not suggest downgrading to v1.0.24 (it cannot
  recover deleted pending mutations and reintroduces disk-cache privacy risk),
  and do not ask users to share raw cache files or personal tracking data.
- Point them to the pre-upgrade advisory and release notes; if they have offline
  edits that still exist on another not-yet-updated device, ask them to open
  tabak++ online there and allow synchronisation **before** updating that
  device.
- If cleanup did not complete (notice says some older local data could not be
  removed yet), explain it will be retried automatically on a future app start;
  they may also fully close and reopen the app while online. Do not ask them to
  clear app data or reinstall as a first step.
- Escalate any report of lost **synchronised** data, cross-account visibility,
  startup failure or continuous cleanup retry as an incident with aggregate
  details only.

## 3. Incident/hold criteria

Pause broader announcement/rollout (or follow rollback runbook) if any of:

- active-path data loss/corruption of synchronised data;
- cross-account exposure or auth failures;
- sustained rules denials on normal writes;
- startup/crash spike attributable to the release;
- cleanup failures blocking app start or persistent on normal devices;
- Option B/ledger unexpectedly active;
- PWA update failure causing blank/stale app for a large share of users.

## 4. Evidence to retain

Release ticket: commit/tag SHA, CI run IDs, rules deploy confirmation, web
deploy commit, signed APK checksum, advisory publication links, production
configuration check results (no secrets), monitoring window summary (aggregate
counts only), support ticket categories/counts (no personal data), and any
incident decisions. Retain only as long as existing policy allows.
