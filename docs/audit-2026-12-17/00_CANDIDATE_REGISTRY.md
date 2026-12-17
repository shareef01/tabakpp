# Candidate investigation registry (from the audit brief)

These are **candidate investigation targets, not confirmed source defects**. For each, the audit must
decide: confirmed defect, confirmed vulnerability, documented limitation, accepted architectural
trade-off, improvement opportunity, false positive, already resolved, or blocked — with evidence from
base SHA `f83c11a`.

| ID | Candidate target |
|---|---|
| A01 | Cross-account Firestore authorization. |
| A02 | Partial or irreversible account deletion. |
| A03 | Cached private data exposed after account switching. |
| A04 | Destructive or non-idempotent migration. |
| A05 | Credential and release-signing exposure. |
| A06 | Lifetime aggregate inconsistency. |
| A07 | Duplicate consumption operations after retry. |
| A08 | Lost updates between devices. |
| A09 | Durable offline logging. |
| A10 | Tracking-date rollover. |
| A11 | DST and time-zone inconsistencies. |
| A12 | Historical price snapshot corruption. |
| A13 | Incorrect monetary rounding. |
| A14 | Tracker deletion and recreation conflicts. |
| A15 | Closed-day backend divergence. |
| A16 | Old-client compatibility after schema changes. |
| A17 | Service-worker version mismatch. |
| A18 | Firebase quota exhaustion and recovery. |
| A19 | React subscription and effect lifecycle. |
| A20 | Kotlin coroutine and Flow lifecycle. |
| A21 | Process-death recovery. |
| A22 | Unbounded history queries. |
| A23 | Firestore schema and field validation. |
| A24 | Dependency and CI supply-chain security. |
| A25 | Accessibility and keyboard navigation. |
| A26 | Export completeness and portability. |
| A27 | Misleading analytics and health-related estimates. |
| A28 | Error observability and diagnostic redaction. |
| A29 | App Check integration feasibility. |
| A30 | Explicit multi-currency semantics. |
| A31 | AGP/KMP modernization. |
| A32 | iOS target scope and documentation. |

Agents: report a disposition for every ID in your assigned scope in your findings file.
