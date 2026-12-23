# ERP Import Preparation Workflow

Status: `IMPLEMENTED APPLICATION FOUNDATION`

CODEX-017 implements the dormant application workflow from authenticated upload through durable `PREPARED + PREVIEW`. The authoritative business behavior remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). No Worker route, UI, accepted snapshot, or active financial state is changed by this foundation.

## Orchestration sequence

`createPrepareErpImport` composes the existing foundations in this order:

1. require a genuine CODEX-009 authenticated context;
2. require `ERP_UPLOAD` through the centralized CODEX-010 capability boundary;
3. resolve the active-state row, accepted snapshot, normalized rows, fingerprint metadata, and global invoice/customer bindings from persistence;
4. parse and normalize XLSX through CODEX-015;
5. validate the complete candidate through CODEX-013;
6. calculate the CODEX-014 V1/SHA-256 business-content fingerprint;
7. classify the candidate as first, newer, idempotent same-date, or revised same-date;
8. reconcile a non-idempotent candidate through the six-type CODEX-016/016A engine when an accepted baseline exists;
9. re-check the exact active-state existence, pointer, and revision inside the persistence transaction;
10. persist either a no-op attempt or the complete prepared candidate;
11. reconstruct the prepared candidate from persisted rows and re-check its business fingerprint before commit;
12. return a structured preview without accepting or activating the candidate.

SQL is isolated in persistence repositories; orchestration does not contain persistence statements. Disposable SQLite remains the callback-transaction implementation. The Worker uses `D1ChunkedImportPreparationRepository`: technical staging is non-authoritative until one guarded finalization batch creates the exact PREPARED shape. Actual workerd/D1 execution remains conditional on `TF-008-001`.

## Authorization boundary

The request carries an `AuthResult<AuthenticatedUser>`, not a role, actor ID, capability, snapshot ID, version, fingerprint, or reconciliation result. A plain object that resembles an authenticated user is rejected before workbook parsing or persistence. Upload preparation requires only `ERP_UPLOAD`; `REVISED_SNAPSHOT_CONFIRM` is deliberately deferred to CODEX-018.

## Baseline and stale-context capture

`active_snapshot_state` is read before pure processing. If its pointer is non-null, the target must be `ACCEPTED`; any pointer to another status fails closed as a persistence-consistency error. Absence is represented explicitly by:

- `expected_active_state_exists = 0`;
- `expected_active_snapshot_id = NULL`;
- `expected_active_revision = 0`.

For an existing row, the exact row-existence flag, pointer, and revision are persisted on the import attempt. Immediately before candidate/no-op persistence, all three values are compared again inside the transaction. A change returns `STALE_IMPORT_BASELINE` and persists no candidate.

## Import-attempt lifecycle

The workflow uses the existing compact lifecycle:

| Status | Meaning in CODEX-017 |
|---|---|
| `REJECTED` | XLSX ingestion or candidate validation reached a final rejected outcome. No candidate financial state exists. |
| `NO_OP` | Same Snapshot Date and identical business fingerprint. The attempt is durable but no snapshot/version/rows/findings are created. |
| `PREPARED` | A complete non-idempotent candidate and its preview context were persisted atomically. It is neither accepted nor active. |
| `FAILED` | Best-effort durable technical marker after prepared persistence or chunked staging failed. It never represents prepared success. |
| `VALIDATING` | D1-only attempt lifecycle while immutable technical staging chunks are incomplete. No authoritative snapshot exists and activation cannot load it. |

`RECEIVED` remains available for wider lifecycle composition. `ACCEPTED` is written only by activation. `VALIDATING` is now used only by the D1 staging path and never exposed as a PREPARED preview.

## D1 chunked preparation

Migration `0008_chunked_import_staging.sql` adds separate staging header/invoice/reconciliation tables. Candidate rows are inserted six per statement (16 bound columns, at most 96 of D1's documented 100 bindings); reconciliation rows are inserted fourteen per statement (at most 98 bindings). Each chunk batch is atomic, but cross-chunk atomicity is unnecessary because STAGING rows have no authoritative snapshot and no activation path.

After durable readback, the use case recomputes the fingerprint and compares finding types exactly as before. One final D1 batch inserts identities, copies all candidate/findings with `INSERT … SELECT`, writes snapshot/attempt PREPARED, and closes the staging header as FINALIZED. The final trigger verifies expected/actual row counts and coherent fingerprint/snapshot metadata. Failure leaves only inert FAILED/STAGING technical data. A retry always receives new attempt and snapshot identities.

## Rejected behavior and audit timing

Parser and validator failures persist only sanitized issue code/severity/source-row/field/related-field/cause metadata. Workbook bytes, raw rows, customer payloads, phone numbers, and financial payload dumps are not stored.

For an authenticated final rejection, the `REJECTED` attempt and `IMPORT_REJECTED` event are written in the same transaction. The audit actor is the trusted authenticated context; entity and correlation point to the server-generated import-attempt ID, while context contains only Snapshot Date and reason code. An audit failure rolls back the attempt.

No `IMPORT_ACCEPTED` or `REVISED_SNAPSHOT_CONFIRMED` event is emitted during preparation.

## Candidate persistence and immutability boundary

For first, newer, and revised candidates, one transaction contains:

- the `PREPARED` import attempt and its fingerprint/classification/baseline/export-range context;
- minimal new `ar_customers` identities, keyed deterministically from exact canonical `fckdcust`;
- minimal new `invoice_identities`, keyed deterministically from exact canonical `fcnoinv` and checked against its exact customer binding;
- one `PREPARED` `erp_snapshots` row;
- every normalized `snapshot_invoices` row using canonical date-only and exact decimal text;
- all generated reconciliation findings.

Version allocation uses `MAX(version) + 1` only inside the transaction and remains protected by unique `(snapshot_date, version)`. SQLite verification uses `BEGIN IMMEDIATE`; D1 concurrency semantics must be re-proven before cutover. The repository offers no arbitrary update API for prepared financial rows.

After the inserts, the repository reads back the persisted candidate, rebuilds canonical domain rows, reads fingerprint metadata and finding types, and the use case recomputes the V1 fingerprint before commit. A mismatch rolls the entire candidate transaction back.

## Idempotent, revised, and export-range behavior

- Same-date identical content returns `IDEMPOTENT_NO_OP`: attempt only, no snapshot version, rows, reconciliation, audit taxonomy invention, or active-state write.
- Same-date changed content is stored as a new `PREPARED` version with `revised_from_snapshot_id` and preview flag `revisedSnapshotConfirmationRequired = true`. Confirmation is not executed.
- The expected declared range is `2025-05-01` through the explicit Snapshot Date. Only caller metadata explicitly marked verified and exactly equal to that range clears `exportRangeConfirmationRequired`. Missing, malformed, unverified, or different metadata sets the flag without rejecting the candidate. Invoice dates and filenames are never used as proof.

## Preview contract

Successful results contain:

```text
importAttemptId
snapshotDate
classification
candidateStatus: PREPARED | IDEMPOTENT_NO_OP
preparedSnapshotId | null
preparedVersion | null
fingerprint { version, algorithm, digest }
validationSummary / validationIssues
reconciliationSummary / reconciliationFindings
expectedActiveStateExists
expectedActiveSnapshotId
expectedActiveRevision
revisedSnapshotConfirmationRequired
exportRangeConfirmationRequired
persistedFingerprintVerified
```

Rejected results use structured `XLSX_INGESTION_FAILED` or `IMPORT_VALIDATION_REJECTED`. Authentication, authorization, stale context, and technical persistence use `UNAUTHENTICATED`, `FORBIDDEN`, `STALE_IMPORT_BASELINE`, and `PERSISTENCE_FAILED` respectively.

## Schema addition

Migration `0004_import_preparation_metadata.sql` adds nullable, backward-compatible import-attempt fields for:

- fingerprint version and algorithm;
- snapshot classification;
- explicit expected active-state row existence;
- declared export-range start/end and confirmation requirement;
- sanitized structured failure diagnostics.

Existing lifecycle status values, legacy tables, active-pointer semantics, and accepted-snapshot protections are unchanged.

## Activation boundary

CODEX-018 now implements the separate dormant activation service documented in [ERP_SNAPSHOT_ACTIVATION_WORKFLOW.md](ERP_SNAPSHOT_ACTIVATION_WORKFLOW.md). Preparation still performs none of those mutations: only the explicit CODEX-018 confirm request may re-read the durable candidate, enforce confirmation/capabilities, atomically finalize `ACCEPTED`, CAS-switch `active_snapshot_state`, and append acceptance evidence.
