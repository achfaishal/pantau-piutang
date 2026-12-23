# ERP Import Normalized Data Contract & Validation Engine

Status: `IMPLEMENTED DOMAIN FOUNDATION`

CODEX-013 implements the pure, deterministic boundary that answers:

> Given an already-normalized ERP candidate, is the whole candidate valid under the currently evaluable LOCKED import rules?

The authoritative business contract remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). This module does not read XLSX files, query or mutate persistence, compare accepted snapshot contents, activate snapshots, reconcile invoices, calculate aging, or change the legacy runtime.

## Normalized Row Contract

`NormalizedErpRow` contains exactly typed business values:

| Field | Representation | Meaning |
|---|---|---|
| `fcnoinv` | textual `InvoiceId` | Exact invoice identity; no numeric coercion. |
| `fckdcust` | textual `CustomerId` | Exact canonical customer identity. |
| `fdtgl` | `DateOnly` | Canonical Invoice Date. |
| `fdjt` | `DateOnly` | Canonical Due Date. |
| `fnthrg` | `ExactDecimal` | ERP financial component. |
| `fnongkir` | `ExactDecimal` | ERP financial component. |
| `fnpisau` | `ExactDecimal` | ERP financial component. |
| `fndp` | `ExactDecimal` | ERP down-payment component. |
| `fntbyr` | `ExactDecimal` | ERP payment component. |
| `fnsaldo` | `ExactDecimal` | Official ERP outstanding. |

Optional `fcnmcust` remains display-only. Optional `sourceRowNumber` exists only for actionable diagnostics and is not financial or customer identity.

`createNormalizedErpRow` is a canonical-value construction boundary. It accepts canonical textual identifiers, `YYYY-MM-DD` strings, and strict plain decimal strings. It does not understand Excel serial dates, localized numeric formatting, cell objects, or workbook structure. Missing or malformed canonical fields return `INVALID_NORMALIZED_ERP_ROW_FIELD`; no substitute value is manufactured.

## Import Candidate Contract

`ImportCandidate` contains:

```text
snapshotDate
providedColumns
rows
latestAcceptedSnapshotDate | null
existingInvoiceCustomerBindings
```

- Snapshot Date is explicit canonical `DateOnly`; it is not derived from a filename, upload time, server time, or current date.
- `providedColumns` comes from the future parser boundary and enables required-header validation.
- `rows` must have been created through `createNormalizedErpRow`.
- latest accepted date and existing invoice/customer bindings are supplied as pure context. The engine performs no repository query.
- existing bindings use exact textual identities and are defensively copied into the immutable candidate.

No persistence IDs, active pointer, workbook, or database state is modeled.

## Construction Failure vs Business Validation

The boundaries are intentionally separate:

```text
future raw parser/normalizer
→ canonical-value row construction
→ candidate construction
→ candidate business validation
```

Non-canonical dates, monetary strings, numeric IDs, empty IDs, malformed source metadata, forged rows, or inconsistent existing-binding context fail construction. Candidate validation receives only structurally trustworthy domain values and can therefore collect independent business issues safely.

## Severity and Candidate Outcome

Issue severities:

- `FATAL` — entire candidate rejected;
- `WARNING` — anomaly retained, but candidate is not rejected solely because of it;
- `CONFIRMATION` — supported by the result model for a future legitimate application workflow, but no CODEX-013 rule fabricates confirmation evidence.

Candidate statuses:

- `VALID`;
- `VALID_WITH_WARNINGS`;
- `CONFIRMATION_REQUIRED`;
- `REJECTED`.

The result contains only candidate-level status, `candidateEligible`, immutable issues, and severity counts. It deliberately exposes no `validRows`, `invalidRows`, accepted subset, repaired row, or calculated financial replacement.

## Implemented LOCKED Rules

| Rule | Severity | Behavior |
|---|---|---|
| Missing required column | `FATAL` | One issue per absent required ERP column; no auto-fill. |
| Empty dataset | `FATAL` | Valid headers plus zero rows is rejected and never interpreted as all invoices paid. |
| Required canonical row values | construction failure | Every identifier, date, and monetary field must construct successfully before validation. |
| Duplicate `fcnoinv` | `FATAL` | Exact duplicate identity rejects the candidate regardless of whether rows are otherwise identical or different. |
| Customer identity conflict | `FATAL` | Existing invoice mapped to a different `fckdcust` is rejected; no fuzzy matching or transfer. |
| Negative `fnsaldo` | `FATAL` | Compared with exact zero using `ExactDecimal`. |
| Zero `fnsaldo` | valid | Not rejected; later monitoring eligibility is outside this engine. |
| `fdjt < fdtgl` | `FATAL` | Preserves the LOCKED Indonesian rejection message; no correction/default/drop. |
| `fdtgl > Snapshot Date` | `FATAL` | Future Invoice Date rejects the candidate. |
| `fdjt > Snapshot Date` | valid | No issue solely for future Due Date; later Not Yet Due classification is outside scope. |
| Formula mismatch | `WARNING` | Exact formula comparison; official `fnsaldo` is preserved. |
| Backdated Snapshot Date | `FATAL` | Candidate date older than latest accepted date rejects. Equality is allowed at this stage. |

Validation aggregates safe independent issues. Any fatal issue deterministically produces `REJECTED` and `candidateEligible: false`, even if every other row is valid.

## Stable Issue Codes

- `MISSING_REQUIRED_COLUMN`
- `EMPTY_DATASET`
- `DUPLICATE_INVOICE`
- `CUSTOMER_IDENTITY_CONFLICT`
- `NEGATIVE_OUTSTANDING`
- `DUE_DATE_BEFORE_INVOICE_DATE`
- `FUTURE_INVOICE_DATE`
- `FORMULA_MISMATCH`
- `BACKDATED_SNAPSHOT`

## Formula Integrity

The engine calculates:

```text
fnthrg + fnongkir + fnpisau - fndp - fntbyr
```

entirely with `ExactDecimal`, then compares exactly with `fnsaldo`. There is no floating-point epsilon, rounding, `Number`, or `parseFloat`. A mismatch records calculated and official decimal strings for diagnostics, but never replaces or mutates official `fnsaldo`.

## Immutability

Normalized rows, candidates, supplied arrays, bindings, result summaries, and issue lists are defensively copied/frozen at their boundaries. Validation only observes them. No identifier, date, monetary value, mapping, or candidate row is repaired or mutated.

## Deferred Rules and Boundaries

| Deferred concern | Reason / future boundary |
|---|---|
| Unreadable/corrupt XLSX | Handled by the external CODEX-015 ingestion adapter before a normalized candidate exists. |
| Raw cell normalization | Implemented by CODEX-015 for the evidenced controlled XLSX representations; unsupported or ambiguous cells fail before domain validation. |
| Wrong export-range confirmation | `01 May 2025 → Snapshot Date` remains LOCKED, but current normalized contract has no reliable ERP filter-range evidence. This is `APPLICATION WORKFLOW VALIDATION — DEFERRED`; dates inside invoice rows must not be used to infer the selected export range. |
| Same-date identical content | Canonical fingerprint and pure classification are implemented by CODEX-014; accepted-baseline lookup and persistence no-op orchestration remain deferred. Equality is not rejected as backdated here. |
| Revised same-date snapshot | Pure fingerprint classification is implemented by CODEX-014; authorized confirmation, persistence, preserved version allocation, audit, and atomic activation remain deferred. |
| Reconciliation | Requires comparison between accepted snapshots and is not candidate validation. |
| Aging | Requires an accepted snapshot context and is not import validation. |
| Persistence/audit/activation | Future application service must coordinate repositories, authorization, audit, and atomic transaction semantics. |

No business rule is weakened by these boundaries.

## Dependency Boundary

The implementation imports only:

- `DateOnly` comparison/construction;
- `ExactDecimal` construction/arithmetic;
- textual identifier constructors;
- structured domain result helpers.

It has no XLSX, JSZip, browser, Worker, D1, Drizzle, SQL, HTTP, filesystem, network, locale, timezone, or current-time dependency.

## Verification

Forty-nine focused synthetic tests verify construction, required columns, empty dataset, duplicates, customer conflicts, outstanding signs, date chronology, Snapshot Date behavior, exact formula arithmetic, backdated candidates, 100-row all-or-nothing rejection, issue aggregation, and immutability.
