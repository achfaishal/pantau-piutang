# Persistence v2 Physical Schema

Status: `IMPLEMENTED — ADDITIVE FOUNDATION THROUGH 0008`

## CODEX-027A technical import staging

Migration `0008_chunked_import_staging.sql` adds three non-authoritative tables: `import_candidate_staging`, `import_candidate_invoice_rows`, and `import_candidate_reconciliation_rows`. Their only purpose is bounded D1 preparation before the existing authoritative PREPARED snapshot shape is created.

Staging identity and rows are immutable. Rows may be inserted only while the header is `STAGING`; status may move only `STAGING → FINALIZED|FAILED`. Finalization is accepted only when the linked attempt/snapshot are PREPARED, fingerprint identity is coherent, and staged plus authoritative candidate/reconciliation counts equal the recorded expectations. Late rows after FINALIZED are rejected. These are technical lifecycle guards, not new financial/business states.

This document records the physical persistence foundation introduced by CODEX-008, the additive authentication-session table introduced by CODEX-009, the import-preparation metadata introduced by CODEX-017, activation evidence/guards introduced by CODEX-018, and canonical follow-up Business Date introduced by CODEX-022B. The authoritative business behavior remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). The current UI and Worker still use the legacy prototype tables; no cutover, dual-write, or legacy data copy is part of this implementation.

## Staging and activation model

The implementation uses Option A: an `erp_snapshots` row may remain `PREPARED` while its `snapshot_invoices` are staged. Prepared rows are not active financial state. Visibility changes only when a future activation service accepts the candidate and wins the compare-and-swap update of the singleton `active_snapshot_state` row in one atomic batch.

CODEX-017 creates complete durable `PREPARED` candidates. CODEX-018 provides a separate dormant activation service that verifies and atomically changes them to `ACCEPTED + ACTIVE`; no runtime route calls either service yet.

## Physical tables

| Table | Purpose | Key integrity rules |
|---|---|---|
| `users` | Stable attributable user and role identity | Text PK; role limited to `AR_ADMIN`/`AR_SUPERVISOR`; provider and subject are a nullable pair and unique when present; referenced users are delete-restricted. |
| `ar_customers` | Canonical customer master beside legacy `customers` | Text PK plus unique, non-empty, trimmed exact-text `fckdcust`; names are display-only. |
| `collection_contact_versions` | Versioned Collection Contact/PIC history | Unique customer/version; partial unique index allows at most one active row per customer; historical inactive rows remain possible; restrictive FKs. |
| `import_attempts` | Trace every received, rejected, failed, no-op, prepared, or accepted attempt | Explicit lifecycle check; date-only Snapshot Date; uploader is delete-restricted; fingerprint/classification, explicit baseline-existence/pointer/revision, export-range context, durable acknowledgement time/actor, and sanitized failure metadata; no raw workbook payload. |
| `erp_snapshots` | Prepared or accepted immutable financial versions | Unique `(snapshot_date, version)`; partial unique accepted `(snapshot_date, content_fingerprint)`; predecessor/revision links; accepted rows require acceptance timestamps. |
| `invoice_identities` | Stable logical invoice identity | Unique exact-text `fcnoinv`; immutable customer binding is structurally supported by the composite identity/customer key. |
| `snapshot_invoices` | Complete ERP facts for one invoice in one snapshot | Unique snapshot/invoice and snapshot/identity; composite FK enforces the invoice/customer binding; all six monetary columns are exact `TEXT`; restrictive FKs. |
| `active_snapshot_state` | Sole active financial-state pointer | Fixed `PRIMARY` key; revision is non-negative and migration triggers enforce increment-by-one updates and accepted-snapshot targets; CAS uses expected pointer plus revision. |
| `reconciliation_results` | Durable transition findings | Six allowed finding types, including `INVOICE_DATE_CHANGED`; multiple different findings may coexist; identical transition/invoice/type duplicates are rejected; restrictive history links. |
| `follow_up_activities` | Attributable communication/activity and correction lineage | Nullable canonical DateOnly `business_date` preserves unknown legacy rows; new normal writes enforce non-null in the application; corrections inherit root date; a non-unique date/root index supports bounded warning lookup; restrictive FKs remain. |
| `follow_up_invoice_results` | Per-invoice outcome for a follow-up activity | Unique activity/invoice; six allowed outcomes; date-only Promise/Next Follow-Up fields; invoice and snapshot context are delete-restricted. |
| `audit_events` | Durable business audit separate from technical logs | Actor/time/type/correlation indexes; actor delete restricted; migration triggers reject update and delete. |
| `auth_sessions` | Opaque server-managed authentication sessions | Text PK; restrictive user FK; unique lowercase SHA-256 token digest; absolute creation/expiry and optional revocation timestamps; raw token is never stored. |

## Historical immutability and delete policy

All new business-history relationships use `RESTRICT`/`NO ACTION`; no v2 history depends on destructive cascades. Migration triggers reject:

- updates and deletes of accepted snapshots;
- inserts, updates, or deletes of snapshot invoice rows after their snapshot is accepted;
- inserts, updates, or deletes of reconciliation results after the target snapshot is accepted;
- updates or deletes of audit events.

Prepared candidate rows may still be managed before acceptance by a future authorized import/cleanup workflow. That workflow is not included in CODEX-008.

## Monetary and date representation

- ERP financial truth uses canonical exact decimal `TEXT`, round-tripped through the CODEX-006 `ExactDecimal` domain type.
- No authoritative v2 monetary column uses SQLite `REAL`.
- Business dates use canonical `YYYY-MM-DD` text and are not converted to timestamps.
- Technical event times remain timestamp text.

SQLite shape checks provide basic storage protection; domain parsing remains authoritative for complete decimal/date validation.

## Migration and test lanes

- Migration chain: `drizzle/0001_persistence_v2.sql`, `drizzle/0002_auth_sessions.sql`, `drizzle/0003_reconciliation_invoice_date.sql`, `drizzle/0004_import_preparation_metadata.sql`, `drizzle/0005_snapshot_activation_evidence.sql`, and `drizzle/0006_follow_up_business_date.sql`.
- Migration `0003` expands the SQLite CHECK constraint through a controlled rebuild of only `reconciliation_results`: all existing columns/rows are copied, the old constrained table is replaced, and its unique/index/FK protections are recreated. No legacy prototype table is touched.
- Migration `0004` uses additive nullable columns plus bounded CHECK constraints on `import_attempts`; no table is rebuilt or dropped. It supplies durable prepare/preview metadata required by future baseline CAS activation and sanitized rejection traceability.
- Migration `0005` adds the nullable export-range acknowledgement pair and restrictive confirmer FK. Triggers enforce pair completeness/immutability and abort snapshot acceptance unless preparation metadata, required acknowledgement, immutable snapshot fields, and the exact active-state baseline still match.
- Migration `0006` additively adds nullable canonical `business_date` without backfill or table rebuild. Existing rows remain `NULL`; a shape check protects DateOnly text, and the non-unique `(business_date, supersedes_activity_id)` index supports exact-date lineage lookup without forbidding legitimate repeated interactions.
- Fast lane: `pnpm test:db` applies all migrations to a fresh in-memory SQLite database and tests identities, decimals, uniqueness, contact cardinality, immutable history, active-pointer CAS, FK protection, and rollback.
- D1 lane: `pnpm test:d1` uses `wrangler.test.jsonc`, `--local`, a unique OS temporary persistence directory, synthetic data only, and removes that directory after the run.

On the CODEX-008 Windows host, Wrangler installs and resolves the local-only configuration, but `workerd` terminates with access violation `0xc0000005` when starting the D1 runtime. This is `TF-008-001`; it prevents the D1 lane from completing on this host without authorizing remote D1. The lane remains checked in and fail-closed for reproduction after the host runtime prerequisite is corrected.

## Production safety

No migration was executed remotely, no hosted D1 was accessed, no production or ERP data was read, and no legacy data was copied. The test binding uses an all-zero non-production database ID and every Wrangler database command explicitly supplies `--local` and an isolated `--persist-to` directory.
