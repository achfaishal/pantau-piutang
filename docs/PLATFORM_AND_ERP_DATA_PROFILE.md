# Platform Capability & Sanitized ERP Data Profile

Status: `EVIDENCE REPORT — TECHNICAL`

Task: `CODEX-005 — Platform Capability & Sanitized ERP Data-Profile Spike`

Date: 2026-09-26

## 1. Executive Status

`COMPLETED — WITH UNVERIFIED PLATFORM CONSTRAINTS`

Current D1/SQLite capabilities are sufficient to support candidate staging followed by a small atomic activation transaction. The current application import flow does not yet provide that business-level atomicity because it uses several independent `db.batch()` calls.

Two local workbooks with the authoritative ERP header shape were profiled without modifying or exporting their rows. One is a direct raw export; the other is an ERP-shaped sheet embedded in an operational workbook whose provenance as a direct export is not confirmed. The specifically anticipated 17 September export filenames were not found locally.

The remaining platform uncertainty is not the SQL primitive. It is the exact OpenAI Sites deployment envelope: effective plan, request-size ceiling, memory/CPU behavior, and XLSX library compatibility under that hosted runtime have not been verified by a deployed or preview benchmark.

No feature, production schema, migration, parser, or business rule was implemented or changed.

## 2. Scope and Evidence Boundary

### Repository and configuration inspected

- `AGENTS.md`
- `README.md`
- `docs/IMPLEMENTATION_HANDOFF_V1.md`
- `docs/TECHNICAL_ARCHITECTURE_BASELINE.md`
- `docs/CURRENT_STATUS.md`
- CODEX-004 test/static-quality configuration
- `package.json`, `pnpm-lock.yaml`, `vite.config.js`, `drizzle.config.ts`
- `.openai/hosting.json` and locally installed Sites plugin documentation
- `server/**`, `db/**`, and `drizzle/**`

### Local workbook evidence inspected

| Evidence ID | Workbook | Classification | Profiling use |
| --- | --- | --- | --- |
| ERP-A | `Invoice 1 Sep 2026.xlsx` | Direct raw ERP export | Primary evidence |
| ERP-B | `monitoring 2026 blm terbayar.xlsx`, sheet `Sheet11` | ERP-shaped data embedded in a 20-sheet operational workbook; direct-export provenance unverified | Secondary/conditional evidence |
| EX-1 | `DATAMONITORING_SEP.xlsx` | Derived/manual monitoring workbook; only two authoritative fields present | Structure inspected, excluded from import-candidate profile |
| EX-2 | `INVOICE MONITORING.xlsx` | Derived cross-check workbook containing the ten fields plus manual/identifying columns | Structure inspected, excluded from raw-export profile |
| EX-3 | `INV DAN AP.xlsx` | Supplier/AP-oriented workbook | Classified out of scope for the AR import contract |

No raw row, customer name, phone number, full invoice identifier, or customer-linked balance is reproduced in this report. File hashes were recorded locally before cleanup so the two profiled workbooks can be checked for non-mutation.

### Evidence limitations

- `Invoice_20260101_sd_20260917.xlsx`, `Total_Invoice_20260101_sd_20260917.xlsx`, and `InvoiceBelumTT_20260917.xlsx` were not found in the local search.
- ERP-B is useful evidence of workbook variation, but its source lineage is unverified.
- No production D1 database, production identity provider, or production deployment was accessed.
- No local Wrangler/workerd D1 test harness exists in the repository, so official D1 semantics were corroborated with a contained in-memory SQLite experiment, not an application D1 integration run.

## 3. Current Platform Reality

| Area | Observed repository evidence |
| --- | --- |
| Runtime | Worker-style request handler in `server/worker.js`; OpenAI Sites Vite plugin is configured. |
| Hosting | `.openai/hosting.json` declares a D1 binding named `DB`; no R2 binding. |
| Persistence | Drizzle ORM `0.45.2`, SQLite dialect, D1-backed repository access. |
| Migration generation | Drizzle Kit `0.31.10`; one generated SQL migration and journal/snapshot are present. |
| Migration execution | No repository script or checked-in Wrangler configuration applies migrations locally or remotely. |
| Current import API | JSON request body; no multipart/XLSX upload route. |
| Current write behavior | Multiple sequential `db.batch()` groups of 50, plus separate status updates. This is not one full-import transaction. |
| Current parser | Browser-side custom JSZip/XML parser; it is not an authoritative server-side parser. |
| Local tests | Vitest/static checks exist; persistence integration tests and D1 emulator configuration do not. |

The current code also imposes `20,000` rows and approximately `8 MB` JSON limits. Those are application constants, not verified hosting limits.

## 4. Platform Capability Matrix

| Capability | Required | Status | Evidence | Risk / condition |
| --- | --- | --- | --- | --- |
| D1 binding | Yes | `VERIFIED` | `.openai/hosting.json` binds `DB`; worker reads `env.DB`. | Binding presence does not prove deployment limits. |
| SQLite dialect | Yes | `VERIFIED` | `drizzle.config.ts` uses `sqlite`; D1 uses SQLite semantics. | D1-specific behavior still needs emulator tests. |
| Multi-statement transaction / rollback | Yes | `VERIFIED` | Official D1 `batch()` documentation states the sequence is transactional and rolls back on failure; contained SQLite experiment passed. | Applies to statements within one batch, not several batch calls. |
| Atomic SQL batch | Yes | `VERIFIED` | D1 executes batch statements sequentially and commits or aborts them together. | Query/parameter/CPU limits constrain batch size. |
| Full import business transaction in current code | Yes | `INCOMPATIBLE` | Current import uses multiple `db.batch()` calls and separate final status writes. | Earlier successful batches survive a later failure. |
| Atomic active-pointer update | Yes | `VERIFIED` | Conditional SQLite `UPDATE ... WHERE revision = ?` and affected-row count provide compare-and-swap; local experiment passed. | Must be part of the same final D1 batch and assert exactly one changed row. |
| Conditional update / optimistic concurrency | Yes | `VERIFIED` | D1 returns per-statement metadata including `changes`; D1 serializes work per database. | Stale attempts must fail closed and retry/review from fresh state. |
| Migration generation | Yes | `VERIFIED` | Drizzle schema snapshot, journal, generated SQL migration, and `db:generate` script exist. | Generation alone is not deployment safety. |
| Migration application/recovery | Yes | `PARTIAL` | D1 supports local migrations, failed-migration rollback, backups, and Time Travel; repository has no apply/test/recovery workflow. | Hosting integration and operational runbook are absent. |
| Disposable local integration testing | Yes | `PARTIAL` | Wrangler local D1 is officially supported; in-memory SQLite experiment passed. | Wrangler/workerd/config is not installed or wired into this repository. |
| Server request body / file input | Yes | `PARTIAL` | Worker APIs and `ArrayBuffer`-based parsing are technically available; current endpoint accepts JSON only. | Actual Sites request ceiling and upload integration are unverified. |
| Authoritative server-side XLSX processing | Yes | `PARTIAL` | SheetJS can read `ArrayBuffer`/`Uint8Array`, expose dates/formulas, and run in worker environments. | No library is installed or benchmarked in the actual Sites runtime. |
| Runtime memory constraints | Yes | `NOT VERIFIED` | Generic Cloudflare Workers documentation states a 128 MB isolate limit. | OpenAI Sites' effective deployment plan/envelope is not locally documented. |
| Runtime execution constraints | Yes | `NOT VERIFIED` | Generic Cloudflare Workers CPU limits are plan/configuration dependent. | Effective Sites CPU limit is unknown and must be measured. |
| Request body limit | Yes | `NOT VERIFIED` | Generic Workers limits vary by plan. | Effective Sites plan and any proxy/app limit are unknown. |

Official platform sources used for this assessment:

- [D1 Worker API and transactional batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [D1 limits and concurrency characteristics](https://developers.cloudflare.com/d1/platform/limits/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 local development](https://developers.cloudflare.com/d1/best-practices/local-development/)
- [D1 Wrangler migration behavior](https://developers.cloudflare.com/d1/wrangler-commands/)
- [D1 result metadata](https://developers.cloudflare.com/d1/worker-api/return-object/)
- [D1 read-replication sessions and sequential consistency](https://developers.cloudflare.com/d1/best-practices/read-replication/)
- [D1 import/export transaction constraints](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
- [Drizzle migration generation](https://orm.drizzle.team/docs/drizzle-kit-generate) and [migration approaches](https://orm.drizzle.team/docs/migrations)
- [SheetJS parse options](https://docs.sheetjs.com/docs/api/parse-options/), [binary input](https://docs.sheetjs.com/docs/solutions/input/), [formula representation](https://docs.sheetjs.com/docs/csf/features/formulae/), and [large-data guidance](https://docs.sheetjs.com/docs/demos/bigdata/stream/)

## 5. Transaction Semantics and Atomic Activation

### Atomic SQL batch is not the same as a full import transaction

`db.batch([...])` maps to an atomic D1 SQL batch only for the statements supplied in that one call. The current worker sends multiple groups, so the whole import is not atomic. A late validation/write error can leave previously inserted data even when the import status later becomes failed.

The safe design is to make active-state visibility atomic, rather than attempt to hold all parsing and thousands of row inserts in one transaction.

### Recommended lifecycle

```text
receive file and create import attempt
→ parse and normalize server-side
→ validate and compute sanitized diagnostics
→ persist hidden candidate rows in bounded batches
→ reconcile and calculate the accepted version
→ verify candidate completeness outside active state
→ execute one small atomic activation batch
```

`RECOMMENDED TRANSACTION/STAGING PATTERN: Pattern B — candidate rows staged first, followed by a small atomic activation transaction.`

The final atomic batch should contain only state changes whose joint visibility is required:

1. conditional verification/update of the singleton active pointer using expected active snapshot ID and revision;
2. accepted snapshot/version finalization;
3. candidate snapshot-invoice visibility/finalization, preferably through snapshot-level state rather than row-by-row mutation;
4. reconciliation-result finalization/visibility;
5. revision/predecessor linkage;
6. durable business audit confirmation.

The pointer statement must be conditional, for example conceptually:

```sql
UPDATE active_snapshot
SET snapshot_id = ?, revision = revision + 1
WHERE singleton_id = 1
  AND snapshot_id = ?
  AND revision = ?;
```

Its D1 `meta.changes` must equal `1`. A result of `0` is a stale-context conflict. Because the check and all finalization statements are in one batch, a later constraint failure or a stale pointer aborts the complete visibility switch.

### Why a giant import transaction is not recommended

- D1 has per-invocation query limits, 100 bound parameters per query, 100 KB maximum SQL statement size, and a 30-second maximum query duration.
- The database processes queries serially. A very large transaction extends contention and makes retry/recovery more expensive.
- XLSX parsing and domain validation are CPU/memory work and should not hold a database transaction open.
- Candidate rows can be immutable and invisible to operational queries until the pointer is activated.

Pattern A is therefore rejected for the planned scale. Pattern C—object storage plus later database ingestion—could be revisited only if actual files exceed the measured Worker envelope; no R2 binding currently exists, and it is unnecessary for the samples available here.

### Failed candidate handling

| Failure | Allowed durable technical evidence | Active financial effect |
| --- | --- | --- |
| Upload/parse/staging failure | Failed `import_attempt`, sanitized diagnostics, optional incomplete hidden candidate keyed to the attempt | None |
| Validation failure | Rejected attempt and aggregated validation findings; hidden rows may be retained temporarily or cleaned by policy | None |
| Reconciliation/final preparation failure | Failed attempt/candidate and technical error metadata | None |
| Activation failure | Fully staged but inactive candidate marked stale/failed; old active pointer remains unchanged | None |

Candidate retention requires a cleanup/retention policy, but cleanup must never determine which snapshot is active. Operational reads must start from the explicit active pointer.

## 6. Concurrency and Active Snapshot Pointer

### Concurrent same-date imports

Admin A and Admin B may both stage candidates for Snapshot Date X. Staging does not grant either candidate active status. At confirmation each attempt supplies the active snapshot ID/revision it reviewed. Only the first matching compare-and-swap can change the pointer; the other receives a stale conflict and must re-review current state.

### Concurrent X and X+1 activations

Both activations must use the expected active predecessor and revision. Serialization plus conditional update prevents a lost update. The second writer can proceed only after it refreshes and proves that its predecessor/revision assumptions still hold.

### Concurrent revised-snapshot confirmations

The revision chain and same-date predecessor must be finalized with the pointer. Unique constraints should protect version identity, while the pointer compare-and-swap protects ordering. A distributed lock is not justified for the current single-D1 design.

### Active-pointer alternatives

| Option | Assessment |
| --- | --- |
| A — singleton metadata row/pointer | `RECOMMENDED`. One authoritative row, revisioned compare-and-swap, simple operational join, and unambiguous rollback behavior. |
| B — `active` status flag on snapshots | Risk of zero or multiple active rows unless every transition and uniqueness rule is perfect; harder stale-write detection. |
| C — derive latest accepted | `INCOMPATIBLE` with explicit confirmation/revision semantics because date or creation time does not prove administrative activation. |

## 7. Migration Feasibility

The SQLite/Drizzle foundation can support additive future entities such as users, capabilities, import attempts, snapshots, snapshot invoices, reconciliation results, follow-up activities, and audit events. This conclusion concerns capability only; no physical v2 schema is authorized here.

Recommended future migration discipline:

1. forward-only, additive migrations by default;
2. apply the same migration sequence to a disposable local D1 database first;
3. expand schema before application cutover, backfill/verify separately, then switch reads/writes;
4. use explicit constraints/indexes and idempotent operational checks;
5. capture the D1 backup identifier and confirm Time Travel/recovery eligibility before production change;
6. use a compensating forward migration instead of assuming a generated down migration exists.

Limitations: the repository can generate SQL but cannot presently demonstrate local application, hosted application order, production backup integration, or a rollback runbook. Those remain future engineering work.

## 8. Persistence Integration-Test Recommendation

Use two deterministic, disposable lanes:

1. **Fast SQLite contract lane.** Run schema/SQL constraint and repository contract tests against an in-memory or unique temporary SQLite database. Cover transaction rollback, foreign keys, uniqueness, candidate invisibility, pointer compare-and-swap, and stale revisions.
2. **Authoritative local D1 lane.** Add Wrangler/workerd in a future authorized task, create a unique temporary local persistence directory per run, apply the same migrations with `wrangler d1 migrations apply ... --local`, exercise the Worker/repository against that binding, and delete the isolated directory afterward.

The D1 lane is required before relying on SQLite compatibility alone. It must never bind production. A contained in-memory SQLite spike performed for this report confirmed:

- a forced unique-constraint failure rolled back both the candidate insert and pointer update;
- the first writer using revision 1 changed one row;
- a second writer using the stale revision changed zero rows.

## 9. Server-Side XLSX Processing

### Feasibility

Authoritative server-side parsing is technically feasible: receive the original file, bound request size before parsing where possible, load bytes as `ArrayBuffer`/`Uint8Array`, parse once, normalize deterministically, and keep the raw upload checksum separate from the business fingerprint.

### Constraints and unknowns

- Cloudflare Workers generally impose a 128 MB isolate limit, while request-body and CPU limits depend on plan/configuration.
- A compressed XLSX can expand materially in memory; workbook B is about 6.4 MB on disk but includes 20 sheets.
- Current code has no upload endpoint and no server XLSX library.
- The exact OpenAI Sites plan, proxy limit, CPU budget, and memory behavior are `PLATFORM CAPABILITY UNKNOWN` from the local repository.
- The target sheet in ERP-B reports 3,013 used rows but only 708 non-empty rows, demonstrating that used-range bounds must not be treated as invoice counts.

Required later verification: an isolated preview/deployment benchmark with representative maximum workbooks, recording request acceptance, peak memory if observable, parse time, total CPU/wall time, and failure behavior. Application upload limits should then be set below the proven envelope.

### Parser recommendation

`RECOMMENDED FUTURE AUTHORITATIVE PARSER: SheetJS/xlsx Community Edition, subject to an isolated Worker/Sites bundle and memory benchmark.`

Reasons:

- accepts `ArrayBuffer`/`Uint8Array` directly;
- exposes stored values, cell types, number formats, dates, and formulas needed for controlled normalization;
- documents worker usage and dense-sheet modes;
- is a closer fit for extraction/profiling than ExcelJS's broader workbook-authoring model;
- is much more maintainable than the current hand-written ZIP/XML parser.

The production parser should select a sheet explicitly, detect the header row, preserve identifier strings, normalize mixed date cell types with an explicit English `DD-Mon-YY` path, reject duplicate headers, ignore wholly blank formatted rows, and never evaluate formulas as business logic. This report does not install or replace any parser.

## 10. Sanitized ERP Workbook Profile

### Workbook structure and scale

| Metric | ERP-A | ERP-B |
| --- | ---: | ---: |
| File size | 51,895 bytes | 6,419,174 bytes |
| Workbook sheets | 1 | 20 |
| Profiled sheet | `Sheet1` | `Sheet11` |
| Hidden sheets | 0 | 0 |
| Sheet used extent | 684 rows × 12 columns | 3,013 rows × 17 columns |
| Header row | 1 | 1 |
| Blank leading rows | 0 | 0 |
| Duplicate headers | 0 | 0 |
| Merged cells affecting table | 0 | 0 |
| Required-field formula cells | 0 | 0 |
| Rows below header | 683 | 3,012 |
| Non-empty rows | 683 | 708 |
| Invoice-row candidates | 683 | 706 |
| Required-column coverage | 10/10 exact | 10/10 exact |
| Distinct invoices | 683 | 706 |
| Duplicate invoice groups | 0 | 0 |
| Duplicate invoice rows | 0 | 0 |
| Distinct customers | 204 | 203 |
| Invalid/missing date values in candidates | 0 | 0 |
| Negative outstanding rows | 0 | 1 |
| Formula mismatches | 0/683 | 0/706 |
| Observed maximum monetary decimal scale | 0 | 0 |

ERP-B contains two non-empty non-record rows with required fields blank, including one text anomaly in a monetary column. They are excluded from the 706 candidate rows but are relevant parser-hardening evidence.

### Required-column inventory

| Required field | ERP-A | ERP-B |
| --- | --- | --- |
| `fcnoinv` | `PRESENT` | `PRESENT` |
| `fckdcust` | `PRESENT` | `PRESENT` |
| `fdtgl` | `PRESENT` | `PRESENT` |
| `fdjt` | `PRESENT` | `PRESENT` |
| `fnthrg` | `PRESENT` | `PRESENT` |
| `fnongkir` | `PRESENT` | `PRESENT` |
| `fnpisau` | `PRESENT` | `PRESENT` |
| `fndp` | `PRESENT` | `PRESENT` |
| `fntbyr` | `PRESENT` | `PRESENT` |
| `fnsaldo` | `PRESENT` | `PRESENT` |

Both profiled sheets use exact authoritative header labels. No alias is justified by this evidence.

### Identifier profile

| Metric | ERP-A | ERP-B |
| --- | ---: | ---: |
| Blank candidate `fcnoinv` | 0 | 0 |
| `fcnoinv` cell type | Text only | Text only |
| `fcnoinv` length range | 9–9 | 9–9 |
| Observed leading-zero invoice IDs | 0 | 0 |
| Invoice whitespace/control anomalies | 0 | 0 |
| Blank candidate `fckdcust` | 0 | 0 |
| `fckdcust` cell type | Text only | Text only |
| `fckdcust` length range | 3–10 | 3–10 |
| Observed leading-zero customer IDs | 0 | 0 |
| Customer-ID whitespace/control anomalies | 0 | 0 |
| One ID mapped to multiple display names | 0 | 0 |

Although this sample has no leading-zero identifiers, both identifiers must remain strings. Customer display names were used only to calculate the aggregate consistency count and were not persisted in profiler output.

### Date profile

| Metric | ERP-A | ERP-B |
| --- | ---: | ---: |
| Candidate `fdtgl` values | 683 text `DD-Mon-YY` | 706 text `DD-Mon-YY` |
| Candidate `fdjt` values | 682 text `DD-Mon-YY`; 1 real Excel date cell | 706 text `DD-Mon-YY` |
| Missing/unparseable candidate dates | 0 | 0 |
| `fdjt < fdtgl` | 0 | 0 |
| Invoice-date range | 2026-01-02 through 2026-08-31 | 2026-01-02 through 2026-08-03 |
| Due-date range | 2026-01-02 through 2026-09-30 | 2026-01-02 through 2026-09-02 |

For ERP-A only, the filename contains a 2026-09-01 context. No invoice date is after that filename date, while 78 due dates are later. This is an observation only; filename text is not an authoritative Snapshot Date. ERP-B has no authoritative context date suitable for this comparison.

The mixed `fdjt` cell types in ERP-A prove that a parser must normalize by cell type/value, not assume a single Excel encoding.

### Monetary profile

All six fields—`fnthrg`, `fnongkir`, `fnpisau`, `fndp`, `fntbyr`, and `fnsaldo`—are numeric for every candidate row in both profiles.

| Metric | ERP-A | ERP-B |
| --- | ---: | ---: |
| Candidate monetary blanks | 0 | 0 |
| Invalid candidate monetary values | 0 | 0 |
| Fractional candidate values | 0 | 0 |
| Maximum observed decimal scale | 0 | 0 |
| Scientific-notation/text-separator anomalies | 0 | 0 |
| Maximum magnitude observed across fields | 38,000,000 | 38,000,000 |
| `fnsaldo > 0` | 170 | 196 |
| `fnsaldo = 0` | 513 | 509 |
| `fnsaldo < 0` | 0 | 1 |

`Math.round()` does not lose source precision in these candidate rows because their observed scale is zero. That does not prove that all future ERP exports are integer-only, and JavaScript `Number`/D1 integer reads have safe-integer limits. The current rounding behavior remains unsafe as a general import rule because it silently transforms rather than preserves input.

### Formula reconciliation profile

The aggregate comparison used:

```text
fnthrg + fnongkir + fnpisau - fndp - fntbyr
```

against `fnsaldo`.

| Metric | ERP-A | ERP-B |
| --- | ---: | ---: |
| Eligible candidate rows | 683 | 706 |
| Matches | 683 | 706 |
| Mismatches | 0 | 0 |
| Mismatch percentage | 0% | 0% |
| Maximum absolute mismatch | 0 | 0 |

This supports retaining the LOCKED rule that a mismatch is a warning; it does not reclassify the rule.

### Cross-workbook variation

- Column labels and order are identical for the 12 ERP columns in both profiled sheets.
- ERP-A has one mixed real-date cell; ERP-B's candidate dates are text.
- ERP-B has a substantially inflated used range and two non-record rows.
- The two datasets share 541 invoice identifiers; 142 occur only in ERP-A and 165 only in ERP-B.
- Among shared identifiers, 112 have a different fingerprint across the ten required fields. This is strong evidence that the same invoice can evolve between extracts and that immutable snapshot versions plus canonical business fingerprints are necessary.
- No compatibility alias or aggregation behavior is authorized by these differences.

## 11. Monetary Representation Recommendation

Preserve the exact normalized decimal, not a rounded JavaScript number.

Recommended logical representation:

- parse input into a decimal string using controlled grammar;
- canonicalize sign and scale without binary floating-point arithmetic;
- store an unscaled integer plus explicit scale, or an equivalently exact canonical decimal text with strict constraints;
- perform domain arithmetic with integer/decimal-safe operations;
- include canonical decimal values in the business fingerprint;
- reject values outside the proven storage range rather than coerce them.

For these samples, scale `0` is sufficient and magnitudes are well below JavaScript's safe-integer ceiling. Exact source precision across all production export variants remains unverified, so a schema must not hard-code scale zero from this sample alone.

## 12. Data Profile Conflicts

### DATA PROFILE CONFLICT — DPC-001

**Observed Evidence:** One ERP-B candidate row has `fnsaldo < 0`.

**Affected LOCKED Rule:** Negative outstanding balance is a HARD REJECT for an import candidate.

**Frequency:** 1 of 706 ERP-B candidate rows (approximately 0.14%); 0 of 683 ERP-A rows.

**Potential Impact:** If ERP-B is representative of a direct ERP export, a candidate containing this row will be rejected until the source data/export is corrected or intentionally excluded upstream under an authorized rule.

**Possible Explanations:** Credit/correction state, stale operational copy, manual workbook transformation, or a row that was never intended as a direct import candidate.

**Business/Data Owner Verification Required:** Confirm ERP-B lineage and whether the negative row exists in an authoritative raw ERP export. Do not weaken or silently normalize the HARD REJECT rule.

Status: `PROVISIONAL — SOURCE PROVENANCE VERIFICATION REQUIRED`.

No required-column conflict was found in ERP-A or the profiled ERP-B sheet.

## 13. Technical Findings

### TECHNICAL FINDING — TF-001

**Finding:** The current import flow is not end-to-end atomic.

**Evidence:** It performs multiple independent `db.batch()` calls and separate status writes.

**Affected Technical Decision:** TD-007.

**Impact:** A later failure can leave earlier prototype records committed.

**Recommendation:** Stage hidden immutable candidates, then perform one small atomic activation batch.

**Confidence:** High.

### TECHNICAL FINDING — TF-002

**Finding:** D1 atomic batch plus conditional pointer update can implement all-or-nothing activation.

**Evidence:** Official D1 transactional-batch semantics, per-statement `changes`, serial database execution, and passing SQLite rollback/CAS experiment.

**Affected Technical Decision:** TD-007, TD-015.

**Impact:** No distributed lock is required for the current single-D1 architecture.

**Recommendation:** Use expected pointer ID/revision and require `changes === 1` inside the final batch.

**Confidence:** High for D1 semantics; medium-high until an application local-D1 integration test exists.

### TECHNICAL FINDING — TF-003

**Finding:** Thousands of rows should not be inserted during final activation.

**Evidence:** D1 invocation/query/parameter/statement/CPU constraints and serial processing.

**Affected Technical Decision:** TD-007.

**Impact:** A giant transaction increases limit, contention, and retry risk.

**Recommendation:** Bounded candidate staging with snapshot-level atomic visibility.

**Confidence:** High.

### TECHNICAL FINDING — TF-004

**Finding:** The repository lacks an authoritative local D1 integration-test lane.

**Evidence:** No Wrangler/workerd/miniflare configuration or D1 test script is present.

**Affected Technical Decision:** TD-013.

**Impact:** SQLite-compatible tests alone cannot prove D1/runtime integration.

**Recommendation:** Add disposable Wrangler local D1 testing in a future authorized task, while retaining a fast SQLite contract lane.

**Confidence:** High.

### TECHNICAL FINDING — TF-005

**Finding:** Exact OpenAI Sites request, CPU, and memory constraints remain unverified.

**Evidence:** Generic Cloudflare limits are published, but the repository and installed Sites documentation do not identify the effective deployment plan/envelope.

**Affected Technical Decision:** TD-003.

**Impact:** Maximum safe XLSX file size cannot yet be set from evidence.

**Recommendation:** Benchmark representative and maximum-size workbooks in isolated Sites preview/deployment before setting the import limit.

**Confidence:** High.

### TECHNICAL FINDING — TF-006

**Finding:** Real dates use mixed cell representations.

**Evidence:** Most cells are English `DD-Mon-YY` text; one ERP-A due date is a real Excel date cell.

**Affected Technical Decision:** TD-003, TD-008.

**Impact:** Locale-dependent parsing or a single-type assumption can corrupt dates/fingerprints.

**Recommendation:** Normalize dates by cell type with strict, deterministic parsing.

**Confidence:** High.

### TECHNICAL FINDING — TF-007

**Finding:** Available monetary candidates are whole numbers, but this is not sufficient to authorize rounding or scale-zero storage globally.

**Evidence:** 1,389 candidate rows have maximum observed scale zero; expected September 17 exports are unavailable.

**Affected Technical Decision:** TD-009.

**Impact:** A future fractional export could be silently damaged by `Math.round()`.

**Recommendation:** Exact decimal normalization and storage; validate range/scale explicitly.

**Confidence:** High for the samples, limited for the full ERP population.

### TECHNICAL FINDING — TF-008

**Finding:** Workbook used ranges may contain formatted blanks and non-record rows.

**Evidence:** ERP-B reports 3,012 rows below its header but only 708 non-empty rows and 706 candidates.

**Affected Technical Decision:** TD-003.

**Impact:** Counting every used row can inflate volume and produce false validation errors.

**Recommendation:** Use required-field presence and explicit blank-row handling; report non-record anomalies separately.

**Confidence:** High.

### TECHNICAL FINDING — TF-009

**Finding:** Migration generation exists, but migration application and recovery are not operationalized.

**Evidence:** Drizzle migration artifacts exist; no local/hosted apply script or recovery runbook exists.

**Affected Technical Decision:** TD-014.

**Impact:** Schema evolution cannot yet be demonstrated as repeatable and recoverable.

**Recommendation:** Future migration task must add local apply verification, deployment ordering, backup capture, and recovery rehearsal.

**Confidence:** High.

### TECHNICAL FINDING — TF-010

**Finding:** ERP evidence coverage is useful but incomplete.

**Evidence:** One direct raw export and one unverified embedded dataset were found; the anticipated September 17 files were absent.

**Affected Technical Decision:** TD-003, TD-009.

**Impact:** Parser variation and monetary precision conclusions remain conditional.

**Recommendation:** Repeat the same sanitized profiler on confirmed direct exports before fixing production upload limits or decimal scale.

**Confidence:** High.

## 14. Implementation Findings

`NONE`

Observed data does not require a new business behavior decision. DPC-001 requires source/business verification but is already governed by the LOCKED negative-balance rejection rule.

## 15. Technical Decision Update

| Decision | Classification | Evidence update |
| --- | --- | --- |
| TD-003 | `SUPPORTED WITH CONDITION` | Server-side XLSX parsing is feasible; SheetJS is recommended, but actual Sites bundle/memory/CPU compatibility needs a benchmark. |
| TD-007 | `SUPPORTED` | Candidate staging plus one atomic D1 activation batch is feasible; current prototype flow must not be reused as-is. |
| TD-008 | `SUPPORTED` | 112 shared invoice keys changed required-field fingerprints between datasets; raw checksum and canonical business fingerprint should remain separate. |
| TD-009 | `SUPPORTED WITH CONDITION` | Samples show scale zero, but exact-decimal preservation remains mandatory until broader confirmed exports prove scale/range. |
| TD-013 | `SUPPORTED WITH CONDITION` | Disposable SQLite plus Wrangler local D1 is realistic; the authoritative D1 lane is not configured yet. |
| TD-014 | `SUPPORTED WITH CONDITION` | Additive Drizzle migrations are feasible; application/recovery workflow and existing production-data inventory remain unverified. |
| TD-015 | `SUPPORTED` | Conditional pointer update, revision, affected-row assertion, and atomic batch provide stale-context protection. |

No Room 09 technical decision is silently modified by this report.

## 16. Risk Update

| Risk | Updated assessment | Evidence / required mitigation |
| --- | --- | --- |
| TR-001 | Reduced, still open | Core D1 transaction primitives are supported; exact Sites runtime envelope and deployed integration remain unknown. |
| TR-002 | Unchanged, open | Production schema/data was intentionally not accessed. A future read-only inventory is still required before migration design. |
| TR-003 | Reduced, still open | One confirmed raw ERP file aligns with all ten required columns; expected September 17 exports and broader variants are unavailable. |
| TR-004 | Reduced, still open | Samples have scale zero and safe magnitudes, but broader precision and JavaScript/D1 safe-integer handling remain risks. |
| TR-005 | Mitigable, not implemented | Explicit pointer plus hidden staging preserves active-state atomicity; integration tests are still required. |
| TR-008 | Evidence strengthened | 112 shared invoices changed between datasets; fingerprint canonicalization must cover every authoritative required value. |
| TR-009 | Mitigable, not implemented | D1 serialization plus pointer compare-and-swap prevents lost activation; race tests must be added in the D1 lane. |
| TR-011 | Open | Failed/stale candidate retention and cleanup policy is not implemented; inactive rows must never be reachable through active-state queries. |

## 17. Repository Mutation and Safety Check

```text
Git status before:
## main...origin/main [ahead 2]
 M README.md
 M package.json
 M pnpm-lock.yaml
?? AGENTS.md
?? docs/
?? tests/
?? tsconfig.check.json
?? vitest.config.js

Git status after:
## main...origin/main [ahead 2]
 M README.md
 M package.json
 M pnpm-lock.yaml
?? AGENTS.md
?? docs/
?? tests/
?? tsconfig.check.json
?? vitest.config.js

Application source modified:
NONE

Business documentation modified:
NONE

Database/schema modified:
NONE

Production migrations:
NONE

Production database mutations:
NONE

Raw ERP workbooks modified:
NONE

Sensitive data committed:
NONE

Production resources accessed:
NONE

Commits:
NONE
```

`docs/PLATFORM_AND_ERP_DATA_PROFILE.md` and `docs/CURRENT_STATUS.md` are the only intended permanent CODEX-005 mutations. Temporary profiler and SQLite experiment files are removed after verification. Git status after is recorded in the completion response because the repository already contained uncommitted work before this task.

## 18. CODEX-006 Readiness

`READY WITH TECHNICAL CONDITIONS`

Evidence is sufficient to proceed to pure domain foundations because CODEX-006 can remain persistence- and runtime-independent. Conditions for later persistence/import work are:

- configure and pass the disposable local D1 integration lane;
- benchmark SheetJS and maximum representative XLSX files under actual Sites runtime constraints;
- obtain confirmed direct exports beyond ERP-A, including the missing September 17 variants;
- resolve ERP-B provenance and DPC-001;
- retain exact decimal/date canonicalization rather than copying prototype transformations.

These conditions do not block pure domain logic, provided CODEX-006 does not create persistence v2, migrations, or the import pipeline.
