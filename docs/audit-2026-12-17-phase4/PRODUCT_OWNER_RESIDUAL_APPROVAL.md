# Product-owner residual-risk approval — v1.0.25

| Field | Value |
|---|---|
| **Status** | **APPROVED — recorded 2026-12-18** |
| **Release** | tabak++ v1.0.25 (Spark / LEGACY) |
| **Qualified release commit** | `c184de5ad4b8ad6675813660d38796ff5775ccc8` (`main`) |
| **Qualified candidate** | `a64f88648fe1c6b7a3b68e0e5d9be971c5a7e3c5` (identical source tree `2e741178fb88702729f946b780beea8a80049b9b`) |
| **Provenance** | The product owner's separately supplied explicit residual-risk approval for this release, recorded at the product owner's direction in the *Final Controlled Production Release* task (2026-12-18). **Not inferred from the protected merge or from successful CI.** No signature, personal identity or organizational role is invented beyond the supplied authorization. |
| **IR-02-A** | Separately approved 2026-12-17 (`PRODUCT_DECISION_IR02.md`); unchanged by this record. |
| **Record location** | Governance record in the release package (`docs/audit-2026-12-17-phase4/`); the qualified release commit `c184de5…` on `main` is intentionally left immutable and unchanged. |

## Approved residual risks

The approval covers the outstanding residual risks enumerated for the v1.0.25
pre-flight (the sixteen-item checklist in the Final Production Release
Pre-Flight Report, 2026-12-18):

1. Exceptional SharedPreferences persistence failure (R-23).
2. Possible notification loss when the device cannot persist the pre-deletion marker (R-23).
3. In-memory preference state is not confirmed disk durability (R-23).
4. Exceptional filesystem inspection limitations; failed listing → `INCOMPLETE`/retry, never confirmed absence/removal (R-12, R-24).
5. Synchronous `commit()` storage latency (bounded single write, no retry loop; `FINAL_IMPLEMENTATION_SUMMARY.md` §6).
6. No durable offline outbox (R-02).
7. Optimistic overlay freshness: the 1500 ms fallback is not a server-freshness SLA; browser background timer throttling (R-03).
8. Incomplete automated real-SDK reconnect-cycle verification (R-04).
9. Spark owner self-forgery (R-05).
10. No App Check (R-06).
11. Permanent UID tombstones (R-07).
12. Outstanding moderate Functions dependency advisories (`npm audit fix` available, not applied) (R-10).
13. Emulator-only legacy v1.0.24 upgrade qualification rather than a real Play/real-device upgrade (R-08).
14. Limited manual accessibility and physical-device coverage (R-11).
15. Native iOS runtime qualification excluded; Kotlin library compilation only (R-09).
16. GitHub Releases does not provide genuine staged rollout (R-15).

IR-02-A's accepted consequence — intentional irreversible loss of
unsynchronised legacy Android offline edits stored only in the legacy
Firestore SQLite cache, with synchronized server data preserved — remains
approved separately (2026-12-17) and is not re-opened.

## Boundaries of this approval

- This is residual-risk acceptance for v1.0.25 only; it does not pre-approve
  future releases.
- It does **not** authorize production deployment, production data access,
  tags/releases, billing/Blaze changes, Option B activation, App Check
  activation, legacy cache restoration, a mutation importer, a durable offline
  outbox, or a genuine staged-rollout capability.
- Production deployment remains subject to explicit authorization, the human
  operator's production-configuration confirmation (Spark/LEGACY, Option B
  disabled, no Functions/App Check, backup/signing configuration), advisory
  publication, revision-compatible rules deployment and the protected release
  workflow/environment approval.
- This record does not override `DEPLOYMENT_RUNBOOK.md`,
  `ROLLBACK_RUNBOOK.md`, `ACCEPTED_RESIDUAL_RISKS.md` or `PRODUCT_DECISION_IR02.md`.
