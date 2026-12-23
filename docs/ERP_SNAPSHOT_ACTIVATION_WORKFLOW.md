# ERP Snapshot Activation Workflow

Status: `IMPLEMENTED APPLICATION FOUNDATION — WITH D1 RUNTIME CUTOVER CONDITION`

CODEX-018 implements the explicit high-risk boundary from durable `PREPARED` candidate to atomic `ACCEPTED + ACTIVE`. The authoritative business behavior remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). This service is dormant: no Worker route, UI, dashboard, aging, follow-up queue, remote D1, or production migration is included.

## Confirmation flow and authorization

`createConfirmAndActivatePreparedImport` is separate from CODEX-017 preparation. Every invocation is a fresh security-sensitive request and follows:

1. require a genuine current CODEX-009 authenticated context;
2. reauthorize `ERP_UPLOAD` through centralized CODEX-010 policy;
3. load the attempt and snapshot by their opaque server-generated IDs;
4. require exact durable `PREPARED` state and an activation-eligible classification;
5. require explicit export-range acknowledgement when the durable flag says it is required;
6. for `REVISED_SAME_DATE`, require both explicit revised confirmation and centralized `REVISED_SNAPSHOT_CONFIRM` authorization;
7. reconstruct and verify the durable candidate inside the persistence transaction;
8. perform atomic activation plus mandatory audit;
9. return the committed active pointer and revision.

No client-supplied role, actor ID, classification, fingerprint, Snapshot Date, version, reconciliation result, expected pointer, or expected revision is trusted.

## Durable candidate verification

The activation repository re-reads `import_attempts`, `erp_snapshots`, `snapshot_invoices`, invoice/customer bindings, reconciliation findings, and the current active accepted baseline. It verifies:

- attempt/snapshot correspondence and `PREPARED` status;
- canonical Snapshot Date and positive version;
- complete V1/SHA-256 fingerprint metadata, including equality between attempt and snapshot digest;
- explicit expected active-state existence, pointer, and revision;
- activation-eligible classification (`FIRST_SNAPSHOT`, `NEWER_SNAPSHOT`, or `REVISED_SAME_DATE`);
- canonical reconstruction and CODEX-013 validation of every durable row;
- recomputed CODEX-014 fingerprint equality;
- recomputed classification and predecessor/revised-from linkage;
- exact reconciliation identity/type set equality with the persisted CODEX-016/016A findings.

Raw XLSX bytes are neither reread nor persisted. A durable row change produces `PREPARED_CONTENT_FINGERPRINT_MISMATCH`; reconciliation/classification inconsistencies produce `ACTIVATION_CONFLICT`.

## Confirmation rules

- `FIRST_SNAPSHOT`: the confirm action is explicit; no capability beyond `ERP_UPLOAD` is required.
- `NEWER_SNAPSHOT`: the confirm action is explicit; the accepted predecessor must still be active.
- `REVISED_SAME_DATE`: `revisedSnapshotConfirmed = true` and `REVISED_SNAPSHOT_CONFIRM` are both mandatory. Both LOCKED roles are evaluated through the same central policy and are allowed.
- Export range: when `export_range_confirmation_required = 1`, `exportRangeConfirmed = true` is mandatory. No filename or invoice-date inference can waive it.

Missing confirmation leaves the attempt and snapshot `PREPARED` with no audit or active-state mutation.

## Durable export-range evidence

Migration `0005_snapshot_activation_evidence.sql` adds nullable `export_range_confirmed_at` and `export_range_confirmed_by_user_id` to `import_attempts`. The columns form an all-or-nothing pair, the user FK is restrictive, and accepted confirmation evidence is immutable. Evidence is written only when the durable preparation flag required acknowledgement, and it participates in the same activation transaction.

No new audit event taxonomy was introduced solely for export acknowledgement.

## Atomic transaction boundary

After all read-side verification, one transaction performs these ordered operations:

1. persist required export-range confirmation evidence while the attempt is still `PREPARED`;
2. transition exactly one snapshot `PREPARED → ACCEPTED` and set acceptance/activation timestamps;
3. create or compare-and-swap `active_snapshot_state`;
4. finalize exactly one import attempt as `ACCEPTED`;
5. verify accepted snapshot, attempt, pointer, and revision by readback;
6. for a revised candidate, append `REVISED_SNAPSHOT_CONFIRMED`;
7. append mandatory `IMPORT_ACCEPTED`;
8. commit.

Any exception, zero-row required transition, pointer conflict, attempt-finalization failure, readback mismatch, or audit append failure rolls every mutation back.

The deterministic revised audit order is `REVISED_SNAPSHOT_CONFIRMED` followed by `IMPORT_ACCEPTED`. Non-revised activation writes only `IMPORT_ACCEPTED`.

## CAS and database-side acceptance guard

For a truly absent active-state row, first activation inserts `PRIMARY` with revision `1`. If a `PRIMARY` row already exists with a null pointer, it is an existing-state CAS and advances its current revision by one.

For an existing active snapshot, the update predicate requires the exact prepared pointer and revision. Success changes revision `N → N+1` exactly once. A stale writer cannot rebase automatically.

Migration `0005` also adds `erp_snapshots_acceptance_guard`. Before any transition to `ACCEPTED`, the trigger verifies:

- the old snapshot was `PREPARED` and immutable preparation fields are unchanged;
- its attempt remains `PREPARED` with eligible classification and complete fingerprint/baseline metadata;
- required export confirmation evidence exists;
- the active-state row existence, pointer, and revision still exactly match the preparation expectation.

The trigger uses `RAISE(ABORT)` so a stale baseline aborts the SQLite transaction instead of becoming a zero-change warning. Existing accepted-snapshot immutability triggers then prevent replay mutation.

## Replay and concurrency behavior

- Replaying an already successful candidate returns `PREPARED_IMPORT_ALREADY_FINALIZED`; revision and audit counts do not change.
- Two candidates prepared against no active row: the first creates revision `1`; the second is stale and stays `PREPARED`.
- Two candidates prepared against one accepted baseline: the first wins; the second is stale and stays `PREPARED`.
- A CAS forced to match zero rows after snapshot transition causes full rollback, leaving the candidate `PREPARED` and the prior pointer/revision intact.

Old accepted snapshots remain accepted, immutable historical versions. Active financial state is defined only by `active_snapshot_state`.

## D1 runtime cutover condition

SQLite uses a callback transaction (`BEGIN IMMEDIATE`) so durable reconstruction, fingerprint/reconciliation verification, mutation, and audit all occur in one isolated unit. This is the authoritative local proof.

`TF-008-001` remains open because local Windows `workerd` cannot run the D1 lane. The database-side acceptance guard gives a D1 batch design an explicit abort on stale baseline instead of assuming zero changed rows roll back the batch. However, the current D1 API/batch path has not proven an equivalent transaction that performs application-side fingerprint and reconciliation recomputation without a read-to-batch gap.

CODEX-027 replaced the fail-closed callback stub with a narrow D1 prepared-statement planner. Snapshot transition, active-pointer CAS, attempt finalization, and required audits now execute in exactly one `DB.batch()` call. Stable database guards recheck the baseline and final state inside that batch; preflight is not treated as concurrency safety. The D1-API compatibility harness proves one winner, stale conflict, and rollback at candidate/pointer/attempt/audit stages.

`TF-018-001` nevertheless remains open because the exact adapter path could not execute in an actual local D1 runtime: Windows `workerd` still crashes with `0xc0000005`, no WSL/container is available, and no remote D1 was accessed. See [D1_TRANSACTIONAL_WRITE_ATOMICITY.md](D1_TRANSACTIONAL_WRITE_ATOMICITY.md).

## Deferred work

CODEX-019 may implement repository-level active snapshot reads and Snapshot Date-based aging using only:

```text
active_snapshot_state
→ ACCEPTED erp_snapshot
→ immutable snapshot_invoices
```

Dashboard/UI and runtime route cutover remain separate tasks.
