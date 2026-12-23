# ERP Snapshot Reconciliation Engine

Status: **IMPLEMENTED DOMAIN FOUNDATION**

CODEX-016 plus the LOCKED CODEX-016A resolution implement a pure comparison between the previous accepted normalized ERP snapshot and an eligible normalized import candidate. It answers only what changed between those two ERP states. It does not persist, activate, authorize, audit, verify payment, or mutate follow-up state.

## Contract

```text
ReconciliationSnapshot {
  snapshotDate: DateOnly
  rows: readonly NormalizedErpRow[]
}

reconcileSnapshots({
  previousSnapshot,
  candidate: ImportCandidate
})
→ DomainResult<ReconciliationResult>

ReconciliationResult {
  previousSnapshotDate
  candidateSnapshotDate
  findings
  summary {
    findingCount
    countsByType
    comparedInvoiceCount
    newInvoiceCount
    unchangedInvoiceCount
  }
}
```

The engine re-runs CODEX-013 candidate validation internally. A rejected or confirmation-pending candidate fails closed and yields no reconciliation result. The previous snapshot is defensively checked for canonical normalized rows, accepted-snapshot validation invariants, and duplicate `fcnoinv`. A candidate date earlier than the previous accepted Snapshot Date also fails closed; equal dates remain valid for revised-snapshot comparison.

## Identity and Comparison Rules

- Exact `fcnoinv` is the sole invoice matching key. No case folding, numeric conversion, trimming, locale comparison, or fuzzy matching occurs.
- Exact `fckdcust` preserves canonical customer binding. The same invoice with a different customer fails closed as `RECONCILIATION_CUSTOMER_IDENTITY_CONFLICT`; `CUSTOMER_CHANGED` is not implemented.
- `fcnmcust`, source row, parser metadata, validation warnings, filenames, fingerprints, and provided-column order are not reconciliation inputs.
- Fingerprints are not used to locate changes. Normalized business rows are compared directly.

## LOCKED Findings

| Finding | Exact trigger | May coexist |
|---|---|---|
| `FINANCIAL_CHANGED` | Same invoice/customer and at least one of the six authoritative money fields differs exactly. | Yes |
| `INVOICE_DATE_CHANGED` | Same invoice/customer and `fdtgl` differs. | Yes |
| `DUE_DATE_CHANGED` | Same invoice/customer and `fdjt` differs. | Yes |
| `NO_LONGER_OUTSTANDING` | Same invoice/customer transitions from `fnsaldo > 0` to explicit `fnsaldo = 0`. | Yes, with financial/due-date change |
| `OUTSTANDING_REOPENED` | Same invoice/customer transitions from explicit `fnsaldo = 0` to `fnsaldo > 0`. | Yes, with financial/due-date change |
| `MISSING_FROM_IMPORT` | A previous `fnsaldo > 0` invoice is absent from the complete candidate. | No current row exists; it is not `NO_LONGER_OUTSTANDING` |

The six financial fields, in stable detail order, are:

```text
fnthrg
fnongkir
fnpisau
fndp
fntbyr
fnsaldo
```

Comparison uses `ExactDecimal.equals()` with no floating point, tolerance, or rounding. Changed-field detail contains canonical previous/current decimal strings. Formula mismatch remains CODEX-013 warning metadata; it is not a reconciliation type.

## Zero, Missing, and New Rows

```text
present in candidate + fnsaldo = 0
→ may be NO_LONGER_OUTSTANDING

absent from candidate + previous fnsaldo > 0
→ MISSING_FROM_IMPORT
```

These states are deliberately distinct. Neither means Pantau Piutang independently verified payment. A previous zero-balance row that disappears does not produce `MISSING_FROM_IMPORT`.

A candidate-only invoice is counted by `newInvoiceCount` but produces no invented `NEW_INVOICE` finding. A compared invoice with no relevant change produces no `NO_CHANGE` finding and contributes only to `unchangedInvoiceCount`.

## Multiple Findings and Ordering

Findings are not mutually exclusive. For example, a change from outstanding `100` to explicit zero plus Invoice Date and Due Date changes yields:

```text
FINANCIAL_CHANGED
INVOICE_DATE_CHANGED
DUE_DATE_CHANGED
NO_LONGER_OUTSTANDING
```

Output is deterministic regardless of input row order. Invoice identifiers use direct JavaScript code-unit ordering. Within an invoice, the stable type order is:

```text
FINANCIAL_CHANGED
INVOICE_DATE_CHANGED
DUE_DATE_CHANGED
NO_LONGER_OUTSTANDING
OUTSTANDING_REOPENED
MISSING_FROM_IMPORT
```

Map indexes provide linear matching and missing/new detection; one code-unit sort over the union of invoice identities supplies deterministic output without nested matching.

## IF-016-001 — RESOLVED / LOCKED

For the same exact `fcnoinv` and `fckdcust`, a changed canonical `fdtgl` emits exactly one `INVOICE_DATE_CHANGED` containing `previousInvoiceDate` and `currentInvoiceDate`. It may coexist with every independently applicable current-row finding. It is not part of `FINANCIAL_CHANGED`, does not bypass candidate validation, and does not imply correction, replacement, fraud, or invalidity.

The temporary `UNRESOLVED_INVOICE_DATE_CHANGE` failure is removed. Same `fcnoinv` with different `fckdcust` remains a hard Customer Identity Conflict and produces no reconciliation result.

## Deferred Responsibilities

The module has no dependency on Worker, UI, XLSX, database, Drizzle, audit, authorization, session, current time, or network. The following remain for later controlled tasks:

- import-attempt and candidate persistence;
- preview/application orchestration;
- revised-snapshot authorization and confirmation;
- reconciliation-result persistence;
- accepted snapshot commit and atomic activation;
- audit emission in the same transaction as future critical mutation;
- aging, dashboard, verification, queue, and follow-up consequences.

## Verification

Focused synthetic tests cover all six money fields, Invoice Date and Due Date changes, every required Invoice Date coexistence case, explicit zero versus missing, reopening, new rows, exact identity conflict, same-date revisions, backdated failure, row-order independence, immutability, exact decimals, rejected candidates, duplicate previous identity, ignored display/provenance metadata, and a 500-row comparison. Disposable SQLite tests also verify the six-value persistence constraint and preservation of pre-migration reconciliation rows.
