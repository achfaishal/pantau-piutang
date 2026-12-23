# ERP Import Canonical Business Content & Fingerprint Engine

Status: `IMPLEMENTED DOMAIN/APPLICATION FOUNDATION`

CODEX-014 implements the deterministic answer to:

> Is this eligible normalized ERP business content identical to or different from an already accepted snapshot on the same Snapshot Date?

The authoritative business contract remains [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md). This foundation does not parse XLSX, query or mutate persistence, assign a stored snapshot version, confirm a revision, activate a snapshot, reconcile invoices, authorize an actor, write audit events, or alter the legacy runtime.

## Business-Content Contract V1

Fingerprint version `v1` includes exactly these ten normalized fields, in this fixed positional order:

```text
fcnoinv
fckdcust
fdtgl
fdjt
fnthrg
fnongkir
fnpisau
fndp
fntbyr
fnsaldo
```

The following do not affect V1 business content:

- `sourceRowNumber` and optional display-only `fcnmcust`;
- `providedColumns`, validation result/warning metadata, and row order;
- filename, sheet name, upload/export timestamps, browser metadata, and user identity;
- XLSX formatting, style, hidden rows/columns, formula expression text, and raw ZIP/XML structure;
- technical database IDs.

This list is deliberate. Adding, removing, or changing the meaning of a field requires a new canonicalization version and must not silently reinterpret historical fingerprints.

## Why Snapshot Date Is Excluded

Snapshot Date is business context, but it is external to the content digest. The logical comparison key is:

```text
Snapshot Date + Business Content Fingerprint
```

Therefore identical rows under different Snapshot Dates produce the same content fingerprint while still representing different financial observations. The pure classifier uses the date separately and returns `NEWER_SNAPSHOT` for a later date even when the fingerprints are equal.

## Canonical Representation

Each normalized row becomes a JSON array of ten strings in the fixed order above. It does not rely on JavaScript object-key iteration.

- identifiers use their already-validated exact textual form; fingerprinting performs no trimming, case conversion, punctuation removal, numeric coercion, or fuzzy normalization;
- dates use canonical `DateOnly` `YYYY-MM-DD` strings without time, timezone, or locale formatting;
- monetary fields use `ExactDecimal.toString()`, so equivalent normalized values such as `1`, `1.0`, and `1.00` serialize identically without `Number`, `parseFloat`, rounding, or `toFixed`;
- rows are sorted on a copy using exact JavaScript code-unit comparison of `fcnoinv`; locale-sensitive comparison is not used;
- the complete document is compact JSON with the structure `["v1", [row arrays...]]`, then encoded as UTF-8.

Valid candidates cannot contain duplicate invoice IDs, so exact `fcnoinv` ordering is unique. Sorting never mutates the candidate or its rows.

## Hash Boundary and Output

The domain module accepts a small `Sha256Hasher` port. The application adapter uses platform-standard Web Crypto `crypto.subtle.digest("SHA-256", ...)`, keeping canonical business logic independent from Node, browser, Worker, D1, filesystem, or network APIs and adding no dependency.

The authoritative result is a structured value:

```json
{
  "version": "v1",
  "algorithm": "SHA-256",
  "digest": "<64 lowercase hexadecimal characters>"
}
```

Parsing and equality require the same version, algorithm, and digest. Unsupported versions and malformed/non-lowercase digests fail closed.

## Validation Eligibility

`fingerprintValidatedCandidate` runs the CODEX-013 validation contract before hashing:

| Validation outcome | Authoritative fingerprint allowed |
|---|---:|
| `VALID` | Yes |
| `VALID_WITH_WARNINGS` | Yes |
| `CONFIRMATION_REQUIRED` with `candidateEligible: true` | Yes |
| `REJECTED` or any `candidateEligible: false` outcome | No |

A rejected duplicate, negative outstanding, backdated candidate, or any other fatal candidate therefore cannot obtain an authoritative snapshot fingerprint. Validation warnings are not canonical content; the underlying ERP fields are.

## Pure Snapshot Classification

The classifier receives candidate date/fingerprint and latest accepted date/fingerprint as explicit pure inputs:

| Condition | Classification | Confirmation required |
|---|---|---:|
| No accepted baseline | `FIRST_SNAPSHOT` | No |
| Candidate date is newer | `NEWER_SNAPSHOT` | No |
| Same date and same typed fingerprint | `IDEMPOTENT_SAME_DATE` | No |
| Same date and different typed fingerprint | `REVISED_SAME_DATE` | Yes |
| Candidate date is older | structured `BACKDATED_SNAPSHOT_CLASSIFICATION` failure | — |

An accepted baseline date without a fingerprint fails as `MISSING_BASELINE_FINGERPRINT`. Invalid dates, inconsistent baseline context, unsupported versions, and malformed fingerprints also fail closed. The classifier allocates no database version and performs no confirmation or no-op persistence itself.

## Business Fingerprint Is Not a File Checksum

`FILE HASH ≠ BUSINESS CONTENT FINGERPRINT`.

Raw XLSX bytes are not hashed for business idempotency. Two workbooks with different ZIP layout, formatting, formulas, or metadata can normalize to identical business content. A future raw-file checksum may support technical upload audit, but it cannot replace this business-content fingerprint.

## Dependency and Mutation Boundary

The engine uses only normalized import contracts, CODEX-013 validation, domain primitives, `TextEncoder`, and an injected SHA-256 port. It introduces no database/repository code, schema or migration, XLSX library, route, UI, clock, locale, runtime state, or external I/O.

## Deferred Responsibilities

- server-side XLSX parsing and raw-cell normalization are now implemented by CODEX-015, but runtime upload/API integration remains deferred;
- accepted-baseline lookup and fingerprint persistence;
- revision authorization through `REVISED_SNAPSHOT_CONFIRM`;
- snapshot version allocation and preserved prior versions;
- atomic activation, transaction orchestration, and audit append;
- row-level reconciliation explaining which invoices changed;
- aging and dashboard behavior.

Those responsibilities must compose this pure foundation in later explicitly authorized tasks. CODEX-014 changes no business rule and performs none of them.

## Verification

Twenty-nine focused synthetic tests cover the exact V1 field list, typed SHA-256 result, row-order independence, source-row/display/provided-column independence, exact-decimal canonicalization, all ten field changes, identifier exactness, Snapshot Date exclusion, valid-with-warning eligibility, rejected-candidate failure, hash-boundary failures, typed fingerprint parsing/equality, all four classifications, backdated defense, missing baseline fingerprint, and invalid context. The full local suite contains 221 passing tests.
