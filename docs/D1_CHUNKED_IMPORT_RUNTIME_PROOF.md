# CODEX-027A — Chunked D1 Import Staging and Runtime Proof

Status: `COMPLETED — CHUNKED D1 STAGING READY, RUNTIME PROOF BLOCKED`

This is technical evidence only. It changes no LOCKED business behavior, does not deploy, and does not access a production or remote D1 database.

## Result

The production Worker composition now uses `D1ChunkedImportPreparationRepository`. Import validation, fingerprint classification, `REJECTED`, and `NO_OP` still complete before candidate staging. A non-idempotent valid candidate follows this technical lifecycle:

```text
import attempt VALIDATING + staging header STAGING
  → bounded immutable staging-row batches
  → durable staging readback and fingerprint/finding verification
  → one guarded finalization batch
  → import attempt PREPARED + authoritative snapshot PREPARED + staging FINALIZED
  → existing CODEX-018/027 activation path
```

There is no authoritative snapshot before the final batch. `STAGING` is confined to separate technical tables and is not an `erp_snapshots` business status. A failed chunk is best-effort marked `FAILED`; even if that marker cannot commit, residual `STAGING` rows are permanently non-authoritative and cannot be loaded or activated as PREPARED. Retry creates a new attempt/candidate identity; uncertain staging is not resumed.

## Additive persistence model

Migration `0008_chunked_import_staging.sql` adds:

- `import_candidate_staging` — immutable candidate identity, expected row/finding counts, and `STAGING | FINALIZED | FAILED` technical lifecycle;
- `import_candidate_invoice_rows` — immutable normalized financial staging rows;
- `import_candidate_reconciliation_rows` — immutable reconciliation staging rows;
- insert/status/finalization guards that prohibit late chunks and reject finalization unless attempt, snapshot, fingerprint metadata, and both expected counts are coherent.

The finalization batch inserts customer and invoice identities, inserts one PREPARED snapshot header, copies staged invoices and reconciliation with `INSERT … SELECT`, changes the attempt to PREPARED, and changes the staging header to FINALIZED. The last transition trigger verifies the complete authoritative shape. Any statement/trigger failure rolls back the whole finalization batch. Existing `0007` baseline and PREPARED immutability guards remain active; activation is unchanged.

## Chunk bounds

All values remain bound parameters; no workbook value is concatenated into SQL. Current constants are:

```text
D1 documented maximum bound parameters/query: 100
candidate staging columns/row: 16
candidate rows/statement: floor(100 / 16) = 6
maximum candidate binds/statement: 96
reconciliation staging columns/row: 7
reconciliation rows/statement: floor(100 / 7) = 14
maximum reconciliation binds/statement: 98
staging statements/db.batch call: 25
```

The 25-statement staging grouping and the generic adapter's renamed 900-statement atomic-batch ceiling are repository **internal safety caps**, not Cloudflare limits. Cloudflare documents 100 bound parameters per query, 50 D1 queries per Worker invocation on Free, 1,000 on Paid, and that each statement inside `batch()` counts as a query. Cloudflare also documents that `batch()` runs statements sequentially as a transaction and rolls the batch back when a statement fails. Sources: [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 Worker API](https://developers.cloudflare.com/d1/worker-api/d1-database/).

## Canonical-size compatibility evidence

`tests/persistence/d1-chunked-import-staging.test.js` runs the exact production repository and D1 batch planner through the established SQLite-backed D1 API compatibility harness. For an empty-database first snapshot with a synthetic production-shape 683-row XLSX:

| Metric | Observed |
|---|---:|
| candidate rows | 683 |
| candidate-row SQL statements | 114 |
| reconciliation rows/statements | 0 / 0 |
| initialization statements | 2 |
| finalization statements | 7 |
| total write statements / D1 queries | 123 |
| direct read queries | 14 |
| total D1 queries | 137 |
| `db.batch()` calls | 7 |
| largest bound parameter count | 96 |

The candidate reached PREPARED with 683 authoritative rows, fingerprint verification passed, and active state remained absent until a separate call used the existing guarded activation service. The same test then activated it successfully through that existing path.

This exact first-snapshot footprint exceeds the documented Free limit of 50 queries/invocation and fits the documented Paid limit of 1,000. The repository does not establish the deployed plan. Therefore:

```text
TECHNICAL FINDING — TF-027A-001

Finding: Canonical 683-row preparation requires a per-invocation D1 query budget of at least 137 for the measured first-snapshot shape.
Evidence: exact compatibility-harness counters and current official D1 limits.
Impact: the current one-request preparation design cannot run on the documented Free 50-query budget.
Recommendation: require and verify a plan/runtime budget of at least 137 queries for this shape (with headroom for reconciliation), or authorize a durable multi-invocation orchestration design.
Confidence: HIGH for the measured first-snapshot path; reconciliation volume can increase the budget.
```

No Workers/D1 plan is assumed. Production configuration must establish it before deployment.

## Failure proofs

- Middle candidate-batch failure: earlier technical rows remain, attempt/staging become FAILED, authoritative snapshot/rows and active state remain absent.
- Final statement of finalization forced to fail: the complete authoritative copy rolls back; attempt/staging become FAILED and no PREPARED snapshot exists.
- Late authoritative financial insert after FINALIZED: database trigger rejects it.
- Activation after successful finalization: existing guarded activation succeeds; no second activation path exists.

These are compatibility proofs, not actual `workerd`/D1 execution evidence.

## Actual D1 runtime evidence

Tested Windows environment:

```text
OS: Microsoft Windows NT 10.0.26200.0
Node: v24.20.0
pnpm: 11.19.0
Wrangler: 4.34.0
workerd package: 1.20250902.0
result: FAIL before D1 test execution; process exception 0xc0000005
```

WSL is not installed, Docker is absent, no authorized Linux CI execution was available, and no remote/non-production D1 resource was created or accessed. Consequently:

- fresh/latest actual D1 migration: `NOT EXECUTED`;
- actual D1 import/activation/follow-up/correction/contact write matrix: `NOT EXECUTED`;
- actual D1 result metadata validation: `NOT EXECUTED`;
- `TF-008-001`: `OPEN` (Windows-specific runtime crash);
- `TF-018-001`: `OPEN` (activation still lacks actual D1 runtime proof);
- `TF-026-001`: `OPEN / NARROWED` (chunked production implementation exists; actual runtime proof for all mutation families remains absent).

Required next evidence is `HEALTHY_D1_RUNTIME_REQUIRED`: a healthy isolated Linux/workerd runner or an explicitly authorized non-production D1 test resource. Prepared CI configuration without execution would not resolve these findings.

## Verification gates

```text
pnpm check: PASS
pnpm test: PASS — 30 files / 489 tests
pnpm test:db: PASS — 2 files / 23 tests
pnpm verify: PASS — check + 30 files / 489 tests
pnpm build: PASS
pnpm test:bundle: PASS
pnpm test:d1:adapter: PASS — 2 files / 16 tests
pnpm test:d1:runtime: FAIL — Windows workerd 0xc0000005 before D1 execution
git diff --check: PASS (line-ending warnings only)
```

The runtime failure is intentionally not hidden by the passing compatibility and SQLite gates.

## Safety and business status

```text
Business OPEN: NONE
new IF-027A: NONE
Production deployment: NONE
Production D1: NONE
Production migration: NONE
Production data: NONE
Automatic WhatsApp: NONE
Commit: NONE
Push: NONE
```

Overall production deployment remains `NOT READY` because actual D1 runtime evidence and the previously recorded configuration, identity, history, and recovery findings remain open.

## CODEX-027B follow-up

CODEX-027B performed one further Windows retest and an authorized-runtime inventory. The same workerd `0xc0000005` occurred before execution; no WSL/Linux, container, CI Linux runner, or authorized isolated D1 resource exists in the current environment. Actual D1 proof therefore remains blocked as `HEALTHY_ISOLATED_D1_RUNTIME_REQUIRED`. See [D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md](D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md).
