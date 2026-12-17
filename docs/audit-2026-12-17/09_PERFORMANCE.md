# 09 — Performance, resource and Firebase-quota measurements

Environment: Linux x86_64, 16 cores, 14 GiB RAM; Node v24.22.3; Chromium 159 (Playwright);
builds run locally (no CI production env overrides). All "after" numbers are on the final audit
tree; "base" numbers are from the baseline run at `f83c11a` (recorded before any change).

## 1. Web bundle and build

| Metric | Base `f83c11a` | Final (audit) | Delta |
|---|---|---|---|
| `npm run build` wall time | 0.79 s | 1.57 s (includes one-off cache warm) | noise; build is ~1 s |
| PWA precache entries / size | 45 / 2287.07 KiB | 45 / 2290.25 KiB | +3.18 KiB (+0.14%) |
| Eager JS+CSS in `index.html` (raw) | ~1170 KiB | 1176.6 KiB | +~6 KiB (new App test excluded; runtime code + hooks) |
| Eager JS+CSS in `index.html` (gzip, Node zlib) | ~347 KiB | 349.7 KiB | +~2.5 KiB (+0.7%) |
| `index-*.js` (application code) | 107.51 KiB / 30.43 KiB gzip | 110.40 KiB / 31.30 KiB gzip | +2.89 KiB raw / +0.87 KiB gzip |
| `Common-*.js` | 20.43 KiB / 7.27 KiB gzip | 20.71 KiB / 7.35 KiB gzip | +0.28 KiB raw |
| `firebase`, `react`, `framer`, `ui-utils`, `vendor` | unchanged | unchanged | 0 |
| Lazy-only chunks | recharts 442.6 KiB (gzip 124.6), heic2any 1352.1 KiB (gzip 344.7), firebase-functions 8.3 KiB | unchanged | 0 |

Eager composition (final): `firebase` 574.2 KiB raw / 169.4 gzip, `react` 213.1 / 65.7,
`framer` 143.2 / 49.0, `index` 107.8 / 30.4, `ui-utils` 28.9 / 8.9, `Common` 20.2 / 7.1,
`vendor` 19.3 / 7.3, CSS 68.9 / 11.5, runtime 0.8. No `recharts`, `heic2any` or
`firebase-functions` is referenced from `index.html` — the earlier P3 performance work holds.
The four new web fixes add no dependency; the App keying/overlay changes add < 1 KiB gzip to the
entry.

## 2. Firestore reads, writes and listeners (Spark model)

Per signed-in cold start (LEGACY account, no history reads beyond windows):

| Source | Reads (initial listener snapshot) | Writes |
|---|---|---|
| `users/{uid}` profile listener | 1 doc | — |
| `configs` listener | ≤ 8 docs | — |
| `logs` listener (`limit(1200)`) | min(logs, 1200) docs | — |
| `days` listener (`limit(400)`) | min(days, 400) docs | — |
| today `days/{date}` listener | 1 doc | — |
| `meta/profile` listener (avatar) | 1 doc | — |
| `reconcileStaleDays`: backfill marker + profile read + open-day query | 2 docs + ≤ 40 docs/page (≤10 pages) | 0–? (marker once, status backfill once) |
| `migrate*` (one-time, after migration `smokingUnitsMigrated`/`schemaVersion` checks) | 1–2 profile reads | 0 once current |
| `financialMode` live listener (Android routing) | 1 doc | — |

Typical cold start for a less-than-one-year account with < 300 logs: ~310–720 document reads, no
writes. A two-year daily user (the 1200/400 caps) costs ~1,620 reads per cold start — bounded and
documented (prior audit accepted; the caps are the protection). Queries introduced/changed here:
- No new listeners or queries. `updateProtocol` now reads the config + today's day doc inside the
  existing transaction (+2 reads, only on a tracker edit, and only when online). `updateConfig` on
  Android likewise (+2 reads on edit).
- `rev` adds a small integer to day writes; no extra reads.
- `endDay` waits for in-flight writes (no extra reads/writes).
- Emulator/unit tests do not run against production.

Per-operation writes:
- Counter tap: 1 transaction = 1 day-doc write (hot path remains decoupled from the profile — no
  profile read/write).
- Close day: 1 day write + 1 profile write (+1 config read per tracker on web? web closeDay does
  not read configs; DOM-02 is restamped on edit, not at close) = 2 writes.
- Tracker edit (web online / Android): 1 config + 1 day write when the open day has the tracker
  stamped; 1 config write otherwise.
- Manual entry: log + profile (and existing ledger if applicable) in one transaction.
- Account wipe: batched deletes of all subcollection docs; bounded by account size.

`reconcileStaleDays` is bounded to 400 stale days per app start and uses the indexed
`status == 'open'` query (no full-history scan). History paging uses keyset pagination
(200 rows/page) and only runs on user action; export intentionally reads all history.

## 3. Android/JVM

- `:shared:testDebugUnitTest`, `:composeApp:testDebugUnitTest`, `:androidApp:testDebugUnitTest`,
  `:androidApp:lintDebug`: **BUILD SUCCESSFUL in 18 s** warm (verification run; see
  `08_VERIFICATION_REPORT.md` for counts). First cold compile in this session took ~2 min.
- No new coroutines, listeners or timers were added; `updateConfig` adds one transaction only on
  config edits. `ProductionFirestoreSettingsTest` and other source guards are test-only.
- Instrumentation timing (`08_VERIFICATION_REPORT.md` §4): run 1 = 5 m 38 s, run 2 = 2 m 3 s
  (includes Gradle configuration, APK install and 37 on-device tests on a software-GPU AVD;
  environment-dependent, not a performance benchmark; 35/37 pass, 2 pre-existing callable tests
  failed for device→Functions-emulator connectivity).
- No on-device startup frame timing / baseline profile measurement was possible in this headless
  environment; that remains an unmeasured area (see residual risk).

## 4. Quota / resource-exhaustion behaviour

- Quota exhaustion surfaces as Firestore `resource-exhausted`; web now maps it to
  "Too many requests. Slow down and try again." like Android, and mutation errors restore the
  optimistic count (`runMutation`/`adjustCounter` catch paths). No automatic retry storm: the app
  does not auto-retry mutations; offline writes are refused (counters) or queueable plain writes
  (config/profile edits) with no retry loop.
- `reconcileStaleDays`/backfill failures are caught and best-effort; the next start resumes from
  the cursor.
- No polling storm: tracking-day tick is 30 s local state only; no network polling. Listeners are
  torn down/re-attached only on uid/day/listenerEpoch changes.
- Spark free tier (50k reads / 20k writes / 20k deletes per day): normal use (tens of taps/day,
  a few cold starts) is far below; the 1,620-read worst-case cold start is the main quota driver
  and is bounded by the existing 1200/400 windows. Reducing those windows would lower quota at
  the cost of history depth; not changed without product approval.

## 5. Verdict

No measured regression was introduced by this remediation: eager bundle +~0.7% gzip, no new
dependencies, no new listeners/queries, one small integer field per day write, and two extra
reads only on tracker edits. The known performance strengths (lazy charts/HEIC, decoupled hot
path, bounded queries, keyset pagination) remain in place. On-device Android startup/render
measurement and long-history UI render profiling remain unmeasured in this environment.
