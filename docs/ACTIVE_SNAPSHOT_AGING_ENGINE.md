# Active Snapshot Query & Aging Engine

Status: `IMPLEMENTED READ-MODEL FOUNDATION — WITH D1 RUNTIME CUTOVER CONDITION`

CODEX-019 implements the dormant, read-only financial monitoring foundation. Business behavior remains governed by [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). No Worker route, UI, dashboard/customer prioritization, follow-up/contact join, import mutation, schema migration, or remote D1 operation is included.

## Financial source-of-truth resolution

The only current financial-state path is:

```text
active_snapshot_state.PRIMARY
→ referenced erp_snapshots row
→ status = ACCEPTED
→ that snapshot's snapshot_invoices rows
```

The repository does not inspect latest creation/upload time, maximum Snapshot Date, import-attempt status, reconciliation results, prior snapshots, contacts, or follow-up state to determine current balances. It uses one bounded header query and one invoice query; there is no per-invoice query.

An absent `PRIMARY` row or a `PRIMARY` row with a null pointer returns the valid `NO_ACTIVE_SNAPSHOT` state with no fabricated Snapshot Date, empty invoice projections, and exact zero totals. A pointer to a missing or non-`ACCEPTED` snapshot fails closed. The reader never falls back to another snapshot, so a newer `PREPARED` candidate cannot leak into monitoring.

## Outstanding projection

The concise projection exposes:

```text
invoiceId                 exact fcnoinv text
customerId                exact fckdcust text
customerDisplayName       optional display-only value
invoiceDate               DateOnly
dueDate                   DateOnly
outstanding               ExactDecimal from fnsaldo
snapshotDate              DateOnly
agingDays                 signed calendar-day difference
agingBucket               locked classification
```

`fnsaldo > 0` is included, `fnsaldo = 0` is excluded, and `fnsaldo < 0` is treated as accepted-state corruption and fails closed. Authoritative money is reconstructed directly from canonical decimal text; it never passes through `Number`, `parseFloat`, `Math.round`, or SQLite `REAL`.

Invoices absent from the active snapshot are absent from the read model even when present in an older accepted snapshot. Reopened invoices with positive current `fnsaldo` participate normally. Reconciliation remains transition evidence and does not define current balance.

## Aging formula and buckets

The immutable reference is the active Snapshot Date:

```text
agingDays = Snapshot Date - Due Date
```

`agingDays` is positive for overdue, zero for Due Today, and negative for Not Yet Due. Date arithmetic uses canonical Gregorian `DateOnly`; it performs no `Date`, timezone, upload-time, acceptance-time, browser-time, or system-clock conversion.

Exact buckets are:

| Condition | Bucket |
|---|---|
| `agingDays < 0` | `NOT_YET_DUE` |
| `agingDays = 0` | `DUE_TODAY` |
| `1..30` | `OVERDUE_1_30` |
| `31..60` | `OVERDUE_31_60` |
| `61..90` | `OVERDUE_61_90` |
| `> 90` | `OVERDUE_GT_90` |

Due Today and Not Yet Due are not overdue.

## Deterministic views and summary

The general `outstanding` projection is deterministically ordered by exact textual `fcnoinv` comparison. This is a technical deterministic order, not a newly invented dashboard priority.

The separate `overdueDefault` projection implements the LOCKED default: `agingDays DESC`, then exact textual `fcnoinv` as tie-break. It contains overdue invoices only.

Reusable exact aggregation exposes:

- total, Not Yet Due, Due Today, and total overdue amounts;
- 1–30, 31–60, 61–90, and >90 overdue bucket amounts;
- corresponding total/category/bucket counts.

Every amount is `ExactDecimal`. The engine verifies that Not Yet Due + Due Today + all overdue buckets equals Total Outstanding exactly.

## Freshness and stale-aging freeze

The application caller must supply an explicit canonical `currentBusinessDate`; the domain never calls `new Date()`.

Freshness counts operational dates after Snapshot Date through the supplied current date. Monday–Saturday count, Sunday is skipped, and no holiday calendar is applied. Status is:

```text
0 or 1 operational day elapsed → FRESH
more than 1 operational day    → STALE
```

Therefore Friday→Saturday is FRESH, Friday→Monday is STALE, and Saturday→Monday is FRESH. A current date before Snapshot Date returns `CURRENT_DATE_BEFORE_SNAPSHOT_DATE` instead of calling the snapshot fresh.

STALE affects freshness metadata only. Invoice aging remains frozen at Snapshot Date and is never advanced to the supplied current business date.

## Defensive integrity checks

The reader/engine fails closed with structured errors for:

- active pointer target missing;
- active pointer target not `ACCEPTED`;
- invalid snapshot version, revision, Snapshot Date, invoice identifier, customer identifier, Invoice Date, Due Date, or exact balance text;
- duplicate invoice identity inside active state;
- Invoice Date after Snapshot Date;
- Due Date before Invoice Date;
- negative outstanding;
- current business date before Snapshot Date;
- unexpected persistence failure.

No source value is corrected, defaulted, rounded, or silently discarded as if valid.

## Read-only persistence boundary

`SqlActiveSnapshotReadRepository` exposes only `first` and `all` executor capabilities and issues `SELECT` statements only. CODEX-019 performs no `INSERT`, `UPDATE`, `DELETE`, audit append, schema migration, or denormalized aging persistence.

Because accepted snapshot rows are immutable, resolving one pointer/header and then reading that exact snapshot cannot mix invoices from a newly activated snapshot. The result also returns `snapshotId`, `snapshotDate`, `snapshotVersion`, and captured `activeRevision` for downstream stale-context awareness.

## Deferred responsibilities and D1 condition

Dashboard aggregation by customer, customer prioritization, drill-down composition, UI cards/charts/filters, follow-up queue/state, contact selection, route authorization, and Worker/UI cutover remain deferred.

The SQL is structurally SQLite/D1-compatible and local disposable SQLite tests pass. `TF-008-001` and `TF-018-001` remain open, so this document does not claim hosted D1 production readiness and remote D1 was not accessed.

