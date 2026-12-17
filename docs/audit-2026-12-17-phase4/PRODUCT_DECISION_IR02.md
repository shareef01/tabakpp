# Product Decision — IR-02-A (Privacy-priority deletion)

| Field | Value |
|---|---|
| **Decision ID** | **IR-02-A** |
| **Status** | **APPROVED** |
| **Decision** | **Privacy-priority deletion** of legacy Android Firestore persistent caches |
| **Decision date** | **2026-12-17** (date the product owner supplied this approval and it was recorded) |
| **Authorization** | Explicit product-owner approval supplied in the Final Product Decision task: *"The product owner explicitly approves: IR-02 — OPTION A: PRIVACY-PRIORITY DELETION. This decision is final for the current release."* No signature, personal identity or organizational role is invented here beyond that supplied authorization. |
| **Affected component** | Legacy Android Firestore persistent SQLite cache (`firestore.<app>.<project>.<db>` + `-journal`/`-wal`/`-shm` under `<dataDir>/databases/`), created by released v1.0.24 and earlier builds that used Firestore's default disk persistence. |
| **Accepted consequence** | **Potential irreversible loss of unsynchronised legacy offline mutations** stored exclusively in the legacy Android Firestore SQLite cache at upgrade, including previously supported offline tracker-configuration, profile and avatar edits that had not reached the server. |
| **Preserved data** | **Synchronised server data is not deleted, modified or corrupted by this cleanup.** Auth state and unrelated application preferences/files are preserved. |
| **Rejected alternatives** | **Retention of the legacy cache for downgrade recovery** (privacy regression) and a **legacy SQLite mutation importer / persistent recovery database / durable offline outbox / downgrade cache** (out of scope, unsupported, and conflicting with memory-only persistence). No downgrade recovery of deleted pending mutations is supported or claimed. |
| **Supplementary mitigation** | Pre-upgrade synchronisation advisory in Android release notes and existing communication channels: open tabak++ online before updating and allow offline changes to synchronise. The advisory supplements, and does not replace, privacy-priority deletion; automatic updates cannot be prevented and pre-upgrade synchronisation cannot be guaranteed. |
| **User-facing mitigation** | Localised one-time Android upgrade notice (via Android string resources; English is currently the only supported language) shown when pending mutations were detected or the pending-write state could not be determined, including after cleanup failure or interruption; accurate retry variant when cleanup still requires a retry. Release notes carry the advisory. |
| **Transition record** | Phase 3 (2026-12-17, HEAD `8a081bc`) correctly classified IR-02 pending legacy mutations as **BLOCKED** pending this decision, while classifying the cleanup/upgrade mechanics as fixed and verified. The Phase 3 records are preserved as historical evidence; with this approval the pending-mutation item transitions **BLOCKED → ACCEPTED RESIDUAL RISK**, and the privacy cleanup is **FIXED AND VERIFIED, subject to the supplied verification scope**. |

## Scope of the approval

This approval covers **only** the unsynchronised legacy offline mutation loss
described above. It does **not** authorise:

- deletion, modification or corruption of synchronised server data;
- restoring Firestore disk persistence, a durable offline outbox, a legacy
  mutation importer, a persistent recovery database or a downgrade cache;
- accepting unrelated residual risks (listed in `ACCEPTED_RESIDUAL_RISKS.md`),
  which require their own separate human approval where noted;
- Option B activation, Blaze, App Check, Cloud Functions deployment, or
  production access/push/merge/tag/release/deploy;
- any breaking schema migration.

## Detection semantics and limitations

- Cleanup performs a **read-only SQLite `COUNT(*)`** inspection of
  `document_mutations` in matching legacy database files for **diagnostic
  classification only**: `NONE` (successful inspection, zero rows),
  `DETECTED` (one or more rows) or `UNKNOWN` (unreadable/corrupt/inaccessible/
  unsupported schema/missing table).
- Multiple databases are aggregated preserving both confirmed detections and
  unknown databases (e.g. DETECTED + UNKNOWN ⇒ `DETECTED`, `databasesUnknown=1`,
  `inspectionComplete=false`). Unknown is never treated as zero.
- No mutation payload, document path, UID, email or tracking content is read,
  deserialised, exported, replayed or logged. Row counts are a **lower-bound
  diagnostic, not an exact number of distinct user actions**.
- Inspection failure never prevents the cleanup attempt. All outcomes
  (`NONE`, `DETECTED`, `UNKNOWN`) use the same privacy-priority deletion.
- Filesystem deletion is **ordinary file deletion, not forensic or
  cryptographic secure erasure**. Flash wear-levelling, backups, OS copies,
  filesystem journals and external copies are outside its control. The app's
  backup configuration disables cloud backup/device transfer for app data; a
  restored matching file would be handled by the same startup cleanup policy.

## Cleanup failure behaviour

- Files are deleted, then the filesystem is re-scanned: `REMOVED` is reported
  only when no matching file remains and no deletion failed; otherwise
  `INCOMPLETE` is logged with privacy-safe counts and retried on the next
  startup. `clearPersistence()` is secondary and never used as confirmation.
- Cleanup never blocks app start, never resets the app and never locks the user
  out. If deletion fails (e.g. an exceptional filesystem condition), matching
  files remain and are retried; the upgrade notice says that some older local
  data could not be removed yet and will be retried.
- Failure is not hidden behind a success message. Reproducible normal-device
  conditions were investigated; only a deliberately read-only databases
  directory reproduced failure (see verification evidence). Other exceptional
  filesystem failures remain residual risk.

## Future offline-data policy

- Supported updated clients use **memory-only Firestore persistence**
  (`persistenceEnabled = false`); no durable offline outbox is introduced.
  Logging/mutations require connectivity and surface the normal offline error/
  retry path.
- Any future offline-data feature must come with an explicit product decision
  on storage, privacy, retention and upgrade/migration semantics; this decision
  does not pre-approve one.

## Verification evidence

- `FINAL_VERIFICATION_MATRIX.md`, `FINAL_IMPLEMENTATION_SUMMARY.md`,
  `evidence/` (raw logs, JUnit XML, screenshots, SQLite fixtures, build hashes),
  Phase 3 `ANDROID_REAL_UPGRADE_VERIFICATION.md` (historical reproduction of the
  pending-write loss), and the Phase 4 real-upgrade rerun preserving the
  confirmed pending-write-loss reproduction with accurate notice behaviour.
- Pending-write loss is **intentional under IR-02-A**; it is never relabelled
  as data preservation.
