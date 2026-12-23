# Dashboard & Customer Monitoring Read Model

Status: `IMPLEMENTED READ-MODEL FOUNDATION — WITH D1 RUNTIME CUTOVER CONDITION`

CODEX-020 implements a dormant application projection for dashboard summary, customer financial monitoring, transparent customer priority, and customer-to-invoice drill-down. The authoritative behavior remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). No UI, Worker route, persistence mutation, schema migration, follow-up queue, contact lookup, WhatsApp behavior, or remote D1 operation is included.

## Dependency on CODEX-019

The only financial input is the trusted CODEX-019 application result:

```text
getActiveAgingState(currentBusinessDate)
→ dashboard summary
→ exact fckdcust grouping
→ customer priority and drill-down
```

CODEX-020 does not query `active_snapshot_state`, snapshots, invoices, import attempts, or reconciliation independently. It calls the aging reader once, propagates its structured failures, and performs no date classification, outstanding eligibility decision, or freshness calculation. Consequently PREPARED and historical snapshots remain isolated by the CODEX-019 boundary.

## No-active and active-zero distinction

`NO_ACTIVE_SNAPSHOT` produces:

```text
status = NO_ACTIVE_SNAPSHOT
snapshot = null
summary = null
customers = []
```

This deliberately does not present zero as observed ERP money.

An active accepted snapshot containing no positive outstanding instead produces:

```text
status = ACTIVE_SNAPSHOT
snapshot metadata present
summary.totalOutstanding = ExactDecimal(0)
customers = []
```

These states are not interchangeable.

## Dashboard contract

The active result carries:

- snapshot ID, Snapshot Date, snapshot version, and active revision;
- the exact CODEX-019 `FRESH`/`STALE` value and operational-days metadata;
- Total Outstanding, Not Yet Due, Due Today, and Overdue amounts;
- Not Yet Due, Due Today, 1–30, 31–60, 61–90, and >90 aging distribution;
- matching invoice counts;
- active-customer, customers-with-overdue, active-invoice, and overdue-invoice counts.

Global financial values reference the trusted CODEX-019 ExactDecimal summary. STALE changes only the propagated freshness indicator; money and aging remain frozen at Snapshot Date.

## Customer aggregation

Invoices are grouped in one pass by exact canonical `fckdcust`. Customer display name is optional presentation metadata and never an identity key. Exact IDs that differ by case, punctuation, or characters are not fuzzy-merged. Conflicting display metadata for one exact ID fails deterministically rather than choosing a name silently.

Each customer projection contains:

- exact customer ID and optional display name;
- active invoice count and total outstanding;
- overdue count and overdue outstanding;
- Not Yet Due and Due Today amounts;
- exact six-bucket amounts and counts;
- oldest overdue days, or `null` when no invoice is overdue;
- Snapshot Date and positional priority rank.

Customer bucket aggregation reuses the CODEX-019 `aggregateAging` implementation. It does not duplicate bucket boundaries or aging calculations. CODEX-020 verifies exactly that customer total outstanding and overdue amounts, plus relevant counts, reconcile to the global CODEX-019 summary.

## Transparent customer priority

Priority order is exactly:

```text
1. Total Overdue DESC       — ExactDecimal comparison
2. Oldest Overdue DESC      — maximum positive agingDays
3. customerId exact order   — deterministic technical tie-break only
```

`priorityRank` is the one-based position after this transparent sort. It is not a score. There is no AI/risk/collection/payment-probability score, manual importance input, follow-up influence, or hidden override.

Customers with only Due Today or Not Yet Due invoices remain in customer monitoring. Their overdue amount is exact zero and `oldestOverdueDays` is `null`, so they rank after customers with positive overdue exposure. Due Today never contributes to overdue.

## Customer-to-invoice drill-down

Invoices are stored once in customer groups, separate from customer summaries. Exact customer lookup returns only current CODEX-019 invoices for that customer. An overdue-only option filters the already-classified projection without recomputing aging.

The technical all-invoice presentation order is:

1. overdue, oldest first;
2. Due Today;
3. Not Yet Due, nearest due first;
4. exact invoice-ID tie-break.

Because CODEX-019 uses signed `agingDays`, this is implemented as `agingDays DESC` plus exact invoice ID. Only the overdue ordering is LOCKED business priority; Due Today/Not Yet Due placement is documented technical presentation order.

Drill-down retains exact invoice ID, customer ID, Invoice Date, Due Date, outstanding, Snapshot Date, `agingDays`, and bucket from CODEX-019. It does not join contacts, follow-up history, reconciliation, or historical financial state.

## Complexity and immutability

Customer aggregation is one map pass over active invoices, followed by customer and per-customer invoice sorting. There are no database queries in CODEX-020 and no per-customer persistence reads. Input arrays and invoice objects are not mutated; result arrays and projection objects are frozen.

## Deferred responsibilities and technical conditions

Follow-up due-state/queue calculation, last response/history, promise-to-pay, contact/PIC selection, WhatsApp readiness, UI cards/tables/charts/filters, route authorization, and Worker/UI cutover remain deferred.

`TF-008-001`, `TF-015-001`, and `TF-018-001` remain unchanged. CODEX-020 adds no D1 operation and makes no hosted production-readiness claim.

