# CODEX-027 — D1 Transactional Write Atomicity

Status: `UPDATED BY CODEX-027A — CHUNKED PREPARATION READY; ACTUAL D1 RUNTIME REMAINS BLOCKED`

This report separates the implemented D1 batch architecture from runtime evidence that is still unavailable on the current Windows host. It does not authorize deployment or production migration.

## Architecture

The Worker now uses `createD1BatchExecutor`. Reads performed by an application transaction callback are preflight reads. Calls to `run()` are recorded as bound D1 prepared statements and submitted by exactly one `DB.batch()` call. There is no imaginary callback transaction API and no read is executed between the final database guard and the planned writes.

The adapter deliberately returns optimistic `changes: 1` while planning. Correctness therefore does not depend on this planning value. Stable SQLite/D1 triggers, foreign keys, unique constraints, and final-state audit guards abort the batch when a transaction-critical predicate is false. D1's documented batch contract supplies sequential execution and rollback of the complete statement sequence on failure.

Raw D1/SQLite errors are not returned to HTTP clients. Known stale guard failures become existing conflict contracts; unexpected errors become sanitized persistence failures.

## Guard strategy

Migration `0007_d1_atomic_write_guards.sql` adds only deterministic persistence guards; it adds no business column, event, or uniqueness rule:

- preparation rechecks the expected active pointer/revision when the PREPARED snapshot is inserted;
- PREPARED/ACCEPTED snapshot identity, financial rows, and reconciliation evidence become immutable;
- snapshot acceptance retains the CODEX-018 candidate/status/fingerprint/baseline guard;
- `IMPORT_ACCEPTED` can be appended for an existing snapshot only when snapshot, attempt, and active pointer are final and coherent;
- follow-up results must reference the current active snapshot, the exact invoice identity, and the activity customer;
- concurrent correction branches for the same prior activity and invoice are rejected;
- follow-up and contact audit rows validate their corresponding final state;
- existing unique constraints retain one active contact and one customer/version pair.

These triggers encode stable persistence invariants. Scheduling, reconciliation, authorization, warning behavior, phone normalization, and other business rules remain in application/domain code.

## Snapshot activation plan

The ordered first-snapshot plan is:

1. optional durable export-range confirmation;
2. guarded PREPARED → ACCEPTED snapshot transition;
3. insert or compare-and-swap the singleton active pointer and increment revision;
4. PREPARED → ACCEPTED import-attempt finalization;
5. revised-confirmation audit when applicable;
6. `IMPORT_ACCEPTED` audit with final-state guard.

Every statement is in one D1 batch. A stale baseline aborts at snapshot acceptance (or the singleton pointer constraint for a replay race); the adapter maps it to `ACTIVATION_CONFLICT`. The loser keeps no accepted attempt, pointer revision, or success audit. Post-commit values returned to the caller are deterministic values from the verified plan; ordinary read endpoints provide subsequent durable readback.

## Import preparation

CODEX-027A replaces the Worker preparation composition with inert technical staging. Candidate rows use bound multi-row inserts in batches of at most 25 statements; 25 is an internal grouping cap, not a platform invariant. The generic adapter's 900 value is likewise named an internal atomic-batch safety cap, not an official D1 statement limit.

No `erp_snapshots` row exists while chunks are being written. Durable staging is read back and fingerprint/finding-verified before a seven-statement finalization batch copies the complete shape to authoritative PREPARED tables. Database guards check expected counts and final state; failure rolls back the entire authoritative copy. Partial staging can never activate. The measured 683-row first-snapshot shape uses 114 candidate statements, 7 batch calls, 123 write queries, 14 reads, and 96 binds maximum. See [D1_CHUNKED_IMPORT_RUNTIME_PROOF.md](D1_CHUNKED_IMPORT_RUNTIME_PROOF.md).

## Follow-up writes

Recording queues one activity, all per-invoice results, and `FOLLOW_UP_RECORDED` in one batch. A result insert rechecks current active-snapshot/invoice/customer context. The same-Business-Date warning remains a soft preflight warning; no uniqueness constraint was added and an explicitly confirmed second interaction remains legal.

Correction queues a new immutable activity, one result, and `FOLLOW_UP_CORRECTED`. The result guard prevents a concurrent second correction branch for the same prior activity/invoice. Audit or result failure rolls back the complete batch; historical rows are never updated in place.

## Contact replacement

The preflight resolves the exact customer, expected active contact, and next version. One batch conditionally deactivates the old version, inserts the new active version, and appends `COLLECTION_CONTACT_CHANGED`. Existing unique constraints plus the audit final-state guard prevent a zero-contact partial commit or two active versions. In the deterministic race harness exactly one replacement wins; the loser receives a sanitized persistence conflict/failure and its deactivation is rolled back.

## SQLite/D1 parity evidence

`tests/persistence/d1-batch-atomicity.test.js` invokes the production `createD1BatchExecutor` through a D1-API-compatible database harness. It proves:

- preparation and activation use one batch per application transaction;
- canonical money stays SQLite TEXT;
- activation failures at candidate, pointer, attempt, and audit stages roll back;
- two activation plans against one baseline produce one winner and one conflict;
- follow-up result/audit and correction-audit failures roll back;
- a correction race produces one branch;
- contact insert/audit failures retain the old active contact;
- a contact race produces one coherent active version;
- an oversized preparation plan commits no candidate state.

The complete pre-existing SQLite callback path continues to pass. This harness proves plan construction, ordering, database guards, and rollback behavior, but it is not represented as a successful `workerd` execution.

## Actual runtime evidence

Tested host on 2026-10-02:

- OS: Windows (`workerd` exits with structured exception `0xc0000005`);
- Node: `v24.20.0`;
- pnpm: `11.19.0`;
- Wrangler: repository-pinned `4.34.0`;
- command: `pnpm test:d1`;
- result: FAIL before local D1 test execution.

WSL is not installed and Docker is not available. No alternative project-supported local runtime was available. No remote D1 was accessed; no isolated non-production D1 resource is configured. Closing the actual-runtime proof therefore requires a healthy non-Windows isolated runner or an explicitly authorized non-production D1 test resource (`REMOTE_D1_TEST_RESOURCE_REQUIRED`).

## Findings

- `TF-008-001`: `OPEN` — current Windows `workerd` still crashes before D1 execution.
- `TF-018-001`: `OPEN` — the guarded one-batch activation design and D1-API compatibility proof pass, but the exact adapter path has not executed in an actual D1-compatible runtime.
- `TF-026-001`: `OPEN / NARROWED` — all mutation families and canonical-size chunked preparation are implemented and compatibility-proven, but actual D1 runtime proof remains incomplete.
- `TF-027A-001`: `OPEN` — the measured canonical first-snapshot request needs 137 D1 queries, exceeding the documented Free per-invocation budget; production plan/budget is not established.

Production deployment remains `NOT READY` independently because configuration, identity bootstrap, hosted D1/migration state, recovery, and history navigation findings also remain open.

## CODEX-027B actual-runtime availability

CODEX-027B did not obtain a healthy actual D1 runtime. The single Windows retest reproduced workerd `0xc0000005` before migrations or queries. WSL/Linux is not installed; Docker, Podman, nerdctl, local `act`, a Linux CI workflow/runner, and an explicitly authorized isolated D1 resource are unavailable. No remote binding was contacted and no resource was created.

Therefore actual migration, adapter metadata, canonical preparation, activation/CAS/rollback/concurrency, follow-up, correction, and contact proofs remain `NOT EXECUTED`. `TF-008-001`, `TF-018-001`, `TF-026-001`, and `TF-027A-001` remain OPEN. Detailed evidence: [D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md](D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md).
