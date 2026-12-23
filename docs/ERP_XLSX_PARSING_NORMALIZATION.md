# ERP XLSX Parsing & Normalization Adapter

Status: `IMPLEMENTED INGESTION ADAPTER`

CODEX-015 implements one isolated boundary:

```text
raw .xlsx bytes
→ deterministic workbook/header/data-region extraction
→ canonical normalized ERP rows
→ ImportCandidate
```

The resulting candidate is directly consumable by the CODEX-013 validator and, when eligible, the CODEX-014 business-content fingerprint engine. The adapter does not query persistence, infer Snapshot Date, apply business validation, fingerprint content, classify revisions, allocate versions, reconcile invoices, activate snapshots, authorize users, or emit audit events.

## Parser Dependency

- Library: SheetJS Community Edition package `xlsx`
- Version: `0.20.3`
- Source: pinned official SheetJS tarball `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`
- Runtime scope: imported only by `src/import/xlsx/**`; no pure domain module imports SheetJS.

SheetJS was selected because it reads `Uint8Array`/`ArrayBuffer` input, exposes raw cell type/value, formula and number-format metadata, workbook date-system metadata, merges, and multiple worksheets. This replaces extending the prototype's hand-written browser JSZip/XML logic for the new ingestion path. The prototype remains present and is not cut over.

## Input and Structured Result

`parseXlsxWorkbook` accepts:

```text
filename
bytes
snapshotDate
latestAcceptedSnapshotDate (optional)
existingInvoiceCustomerBindings (optional)
```

Snapshot Date and prior-state context are passed to the canonical candidate constructor unchanged. Filename, upload time, workbook timestamps, and current time never determine Snapshot Date.

Only a case-insensitive `.xlsx` extension plus an XLSX ZIP package is accepted. `.xls`, `.csv`, `.ods`, arbitrary text renamed to `.xlsx`, and unreadable packages return structured failure. Success contains one immutable `ImportCandidate` plus sanitized workbook metadata. Failure contains immutable issues and no candidate or successful-row subset.

## Workbook and Header Selection

For every worksheet, the adapter searches at most the first 100 used rows for the exact canonical header names exported by CODEX-013:

```text
fcnoinv, fckdcust, fdtgl, fdjt, fnthrg,
fnongkir, fnpisau, fndp, fntbyr, fnsaldo
```

`fcnmcust` is recognized only as an optional display field. Headers are case-sensitive and are not trimmed, renamed, case-folded, or fuzzy-matched.

Selection behavior:

| Evidence | Result |
|---|---|
| Exactly one sheet with exactly one complete header row | Select it |
| No complete sheet | `NO_CANDIDATE_WORKSHEET` |
| More than one complete sheet | `AMBIGUOUS_CANDIDATE_WORKSHEET` |
| Multiple complete header rows in one sheet | `AMBIGUOUS_HEADER_ROW` |
| Duplicate canonical header | `DUPLICATE_HEADER` |
| Required header participating in a merge | fail closed |

Sheet name, sheet order, sheet size, and first-sheet position are never selection criteria. `providedColumns` preserves actual stored text headers in column order; missing required columns are never manufactured.

## Logical Data Region

The region begins immediately below the selected header and ends at the last row containing any required or optional recognized ERP value.

- wholly empty relevant rows after the final business row are ignored;
- used-range inflation caused only by unrelated cells does not create candidate rows;
- a wholly blank relevant row between business rows fails as `EMPTY_ROW_IN_DATA_REGION`;
- a partially populated row is normalized and its missing/invalid cells produce structured issues;
- hidden rows are parsed normally;
- required business cells participating in a merge fail as `MERGED_REQUIRED_DATA_CELL`;
- one row failure rejects adapter output completely. No authoritative partial candidate is exposed.

A header-only workbook can construct a zero-row candidate. CODEX-013 remains responsible for the LOCKED empty-dataset rejection.

## Identifier Normalization

`fcnoinv` and `fckdcust` accept only stored text cells without formulas.

- leading zero, case, punctuation, and internal spaces are preserved;
- surrounding whitespace remains rejected by the domain identifier constructor;
- no trimming, numeric conversion, case conversion, fuzzy normalization, or customer-name substitution occurs;
- numeric identifier cells fail as `INVALID_IDENTIFIER_CELL` because exact original textual identity and lost leading zeroes cannot be guaranteed from numeric storage.

Available ERP evidence contains text identifiers only, so no numeric reconstruction rule is justified.

Optional `fcnmcust` accepts stored text only and remains display-only.

## Date Normalization

Date fields use raw cell type/value rather than formatted display text.

### Text dates

The evidenced English `DD-Mon-YY` representation is parsed with an explicit regex and fixed English month table. It does not call `new Date(rawText)` or depend on OS locale. Two-digit years map explicitly to `2000 + YY`, justified by the currently evidenced 2026 ERP export family. Any historical/pre-2000 export requires new evidence before this rule can be broadened.

### Excel date cells

Numeric cells are interpreted through SheetJS `SSF.parse_date_code` using `Workbook.WBProps.date1904`. Both 1900 and 1904 systems are tested. Parsed year/month/day is passed to `DateOnly` without UTC/local conversion. Negative/non-finite serials, impossible dates, and serials with a time component fail as `INVALID_DATE_CELL`.

Arbitrary ISO/localized strings and JavaScript implicit date parsing are not accepted.

## Monetary Normalization

The six monetary fields accept:

- numeric cells whose finite value is within `Number.MAX_SAFE_INTEGER` magnitude and whose canonical JavaScript representation is plain decimal notation;
- stored formula results meeting the same rule;
- strict plain-decimal text accepted by `ExactDecimal`.

For numeric cells, SheetJS exposes the XLSX IEEE-754 stored value as a JavaScript number. The adapter serializes that raw parsed value using deterministic `String(value)`, rejects exponent notation and unsafe magnitude, then immediately constructs `ExactDecimal`. It performs no arithmetic, rounding, `Math.round`, `parseFloat`, locale replacement, or `toFixed` conversion.

Strings containing grouping/currency conventions such as `1,234.56`, `1.234,56`, or `Rp 1.000` fail rather than being guessed. Equivalent strict text values canonicalize through `ExactDecimal`.

## Formula Policy

The adapter never evaluates formulas. A financial or date formula cell may use only its parser-exposed stored result. A formula with no stored result fails as `FORMULA_RESULT_MISSING`. Formula expression text is not used as the business value or fingerprint content. Formula-based identifier and display cells are rejected.

## Parser vs Validator Boundary

The adapter checks file/workbook structure and faithful cell normalization only. It deliberately does not implement:

- duplicate invoice business validation;
- negative outstanding rejection;
- date chronology against invoice date or Snapshot Date;
- formula reconciliation;
- customer identity conflict;
- backdated Snapshot Date behavior;
- fingerprint sorting, SHA-256, or same-date classification.

Those remain single-sourced in CODEX-013 and CODEX-014. Synthetic integration proves:

```text
XLSX → ImportCandidate → eligible validation → deterministic fingerprint
```

## Read-Only Local ERP Evidence

Four locally available workbooks were inspected read-only. No raw row, invoice/customer identifier, customer name, or balance was logged or copied. SHA-256 checksums matched before and after inspection.

| Workbook | Provenance status | Adapter result | Logical rows / aggregate reason |
|---|---|---|---|
| `Invoice 1 Sep 2026.xlsx` | Previously established direct raw ERP export | Success; CODEX-013 `VALID` | 683 rows; zero validation issues |
| `Invoice_20260101_sd_20260917.xlsx` | Locally available anticipated variant; direct lineage not independently re-verified | Fail closed | Best header row contains 8/10 required columns; `fntbyr` and `fnsaldo` absent |
| `Total_Invoice_20260101_sd_20260917.xlsx` | Locally available specialized export | Fail closed | Best header row contains 1/10 required columns |
| `InvoiceBelumTT_20260917.xlsx` | Locally available specialized export | Fail closed | Best header row contains 3/10 required columns |

The latter three workbooks are not silently reinterpreted as canonical import candidates. No alias, default, calculation, or weakened required-column rule was introduced.

### TECHNICAL FINDING — TF-015-001

**Finding:** The locally available September 17 workbook variants are not interchangeable with the canonical ten-column import export.

**Evidence:** Exact required-header coverage is respectively 8/10, 1/10, and 3/10; each fails deterministic worksheet selection.

**Impact:** Selecting a workbook by filename or sheet size could ingest an incompatible export and manufacture missing financial meaning.

**Recommendation:** Keep exact header-based selection. The future upload workflow must tell users which canonical ERP export is required and surface sanitized missing-header diagnostics without creating aliases.

**Confidence:** High for the inspected files; their broader operational provenance remains limited.

## Local Development Measurement

`LOCAL DEVELOPMENT MEASUREMENT ONLY`

| Workbook | Size | Result | Local elapsed time |
|---|---:|---|---:|
| `Invoice 1 Sep 2026.xlsx` | 51,895 bytes | 1 sheet, 683 normalized rows | approximately 168–202 ms |
| `Invoice_20260101_sd_20260917.xlsx` | 166,936 bytes | rejected during header selection | approximately 306–322 ms |
| `Total_Invoice_20260101_sd_20260917.xlsx` | 23,683 bytes | rejected during header selection | approximately 23–27 ms |
| `InvoiceBelumTT_20260917.xlsx` | 22,703 bytes | rejected during header selection | approximately 33–81 ms |

Process-memory deltas were not reported because garbage collection made the single-process samples unreliable. These desktop measurements do not verify OpenAI Sites/Worker request, CPU, or memory limits and do not establish a production file-size limit.

## Remaining Boundaries

- exact deployed Sites/Worker resource envelope and maximum safe workbook size remain unverified;
- wrong ERP export-range confirmation remains an application workflow responsibility;
- accepted-state lookup, persistence, confirmation, audit, reconciliation, and atomic activation remain separately controlled tasks;
- the legacy browser parser remains `LEGACY PROTOTYPE — KNOWN / NOT CUT OVER`.
