# Persistence v2 Migration Plan

Status: `PROPOSED — PENDING ROOM 09 REVIEW`

Source: `CODEX-001–006 + authoritative Handoff`

Date: 2026-09-26

## 1. Executive Summary

```text
Current persistence state:
Five-table D1/SQLite prototype: customers, customer_contacts,
import_batches, invoices, and app_meta. The application treats the latest
completed import batch as current state.

Current data-value confidence:
LOW / PARTIAL. No local D1/SQLite database artifact exists and hosted D1 was
not accessed. A local ignored contact artifact is demonstrably non-empty and
potentially business-valuable, but lacks canonical fckdcust binding.

Migration recommendation:
Introduce v2 tables additively, verify them in a disposable local D1 lane,
copy only deterministically mappable data, cut over once, retain legacy tables
read-only, and defer destructive cleanup to a separate approved task.

Destructive cleanup allowed now:
NO

CODEX-008 readiness:
READY WITH CONDITIONS
```

The current schema must not be evolved by renaming or repurposing its tables in place. Its identity, money, snapshot, history, and authorization semantics conflict with the LOCKED contract. New v2 tables should coexist with the prototype until data value and migration results are measured.

`PRODUCTION / HOSTED DATA VALUE = UNKNOWN`

No remote D1 query, schema mutation, migration, or application-source change was performed for this plan.

## 2. Evidence Boundary

Inspected read-only:

- `db/schema.ts`;
- the one generated migration and Drizzle metadata under `drizzle/`;
- all persistence reads/writes in `server/worker.js`;
- `.openai/hosting.json`, build/hosting configuration, and packaged migration artifacts;
- CODEX-006 domain primitives for date, decimal, identifiers, and authorization;
- ignored/local artifact metadata under `.private/` and `work/`;
- public sample-data structure and application API usage.

No database-like file with extension `.db`, `.sqlite`, `.sqlite3`, or `.d1` was found outside ignored dependencies/build output. The configured D1 binding identifies a hosted resource and was not contacted.

### Local contact artifact evidence

The ignored `.private/customer-contacts.json` and `work/customer-contacts.extracted.json` have identical SHA-256 hashes and contain the same extracted dataset. Only aggregate metadata was inspected:

| Metric | Aggregate |
| --- | ---: |
| Customer-key records | 308 |
| Distinct customer keys | 308 |
| Phone values | 312 |
| Records with one phone | 304 |
| Records with multiple phones | 4 |
| Records marked `needs_review` | 4 |
| Records without preferred phone | 4 |
| E.164-like phone values | 312 |
| Phone groups shared across multiple customer keys | 15 |
| Records with multiple name aliases | 1 |

The artifact stores normalized, name-derived `customer_key`, customer display name/aliases, phones, review state, and source-sheet provenance. It does not contain canonical `fckdcust`. No name or phone value is reproduced here.

## 3. Current Persistence Inventory

| Current table | Role | Key constraints | Current usage | Primary concern |
| --- | --- | --- | --- | --- |
| `customers` | Mutable prototype customer/contact join root | Integer PK; unique `customer_key`; non-unique nullable `customer_code` index | Upserted by contact import and invoice import; full ID/key map read during import; joined for latest invoices | Business identity is normalized customer name, not `fckdcust`; code is nullable/non-unique |
| `customer_contacts` | Current phone rows | Integer PK; FK to customer with cascade delete; unique customer+phone; customer index | Upserted by contact import; preferred active row and active count read for current invoices | Multiple active/preferred rows allowed; no version history; cascade can erase valuable contacts |
| `import_batches` | Import attempt plus pseudo-snapshot metadata | Text PK; status/imported-at index | Insert processing, update completed/failed; latest completed row selected as active state | Attempt and accepted snapshot are conflated; timestamp defines current state; no Snapshot Date/version/fingerprint/user |
| `invoices` | Rows belonging to one import batch | Integer PK; batch FK cascade; customer FK no-action; unique batch+source-row | Insert-only during imports; latest batch rows read for UI | Duplicate `fcnoinv` not constrained; incomplete ERP fields; integer/rounded money; no logical invoice identity/history |
| `app_meta` | Unstructured key/value metadata | Text key PK | Writes `contact_seed_version`; no application read found | Not a durable typed audit model; semantics are implicit |

### Detailed usage trace

#### `customers`

- **Create/update:** Contact import derives `customer_key` from name and upserts name/review state. Invoice import independently derives the same key and upserts name/code.
- **Read:** Both imports load all ID/key pairs; latest-invoice query joins it for review/contact state.
- **Delete:** No code path found.
- **Business dependency:** Contact association and invoice grouping depend on name normalization.
- **Risk:** Renames, punctuation/case collapsing, and distinct customers with similar names can collide. ERP re-import can mutate display name on the contact root.

#### `customer_contacts`

- **Create/update:** Every extracted phone is upserted as active; preferred status is updated per payload.
- **Read:** Latest-invoice query left-joins one preferred active contact and counts all active contacts.
- **Delete:** No application path, but schema cascades deletion from `customers`.
- **Business dependency:** WhatsApp shortcut uses the joined preferred number.
- **Risk:** No database constraint prevents multiple active or multiple preferred rows. Contact changes overwrite current flags without retaining who changed what.

#### `import_batches`

- **Create/update:** Inserted as `processing`; later updated to `completed` or `failed`.
- **Read:** `ORDER BY imported_at DESC LIMIT 1` among completed batches selects the displayed financial state.
- **Delete:** No code path found.
- **Business dependency:** It acts as both attempt history and snapshot identity.
- **Risk:** Several independent D1 batches can partially commit. Imported timestamp is not Snapshot Date or explicit activation.

#### `invoices`

- **Create:** Inserted in independent chunks after customer upserts.
- **Update/delete:** No application path found. Cascade exists from `import_batches`.
- **Read:** Only rows from the latest completed batch are returned, ordered by source row.
- **Business dependency:** Current dashboard source.
- **Risk:** Only invoice number, customer fields, due date, and rounded positive balance are stored. Required ERP components, invoice date, exact amounts, and revision relationships are absent.

#### `app_meta`

- **Create/update:** Upserts `contact_seed_version` after contact rows are written.
- **Read/delete:** No application path found.
- **Risk:** A seed marker is not evidence that all contact writes succeeded atomically and is not a substitute for audit history.

## 4. Data Value and Disposition Matrix

| Existing data | Value classification | Future equivalent | Proposed treatment | Destructive? | Verification required |
| --- | --- | --- | --- | --- | --- |
| `customers` rows | `UNKNOWN`; some codes/names may assist deterministic mapping | v2 `customers` keyed by `fckdcust` | `COPY-THEN-DEPRECATE` only for rows with one proven valid `fckdcust`; otherwise migration conflict | No | Row counts, code uniqueness, null/blank counts, code-to-name variation, contact linkage |
| `customer_contacts` rows | `POTENTIALLY BUSINESS-VALUABLE` | immutable/versioned collection contacts | `MIGRATE` only after deterministic customer binding and active-contact review | No | Active/preferred counts, duplicate/shared phones, valid values, customer mapping, actor/provenance availability |
| Local contact artifact | `POTENTIALLY BUSINESS-VALUABLE` | migration input for contact history | Preserve read-only; map only through verified `fckdcust`; manual-review queue for unresolved rows | No | Authoritative source, owner approval, ERP-ID crosswalk, 4 multi-phone and 15 shared-phone conflicts |
| `import_batches` | `UNKNOWN`; incomplete audit/import evidence | v2 `import_attempts` and accepted snapshots | `COPY-THEN-DEPRECATE` if hosted rows exist; retain legacy reference even when not promotable to snapshot | No | Status counts, timestamps, file provenance, row completeness, linkage to invoices |
| `invoices` | `UNKNOWN`; reconstructable only if authoritative source exports are retained | v2 invoice identity + snapshot invoices | Do not auto-promote to accepted v2 snapshots without Snapshot Date and exact required fields; retain legacy read-only | No | Counts, duplicates, customer mapping, raw-export availability, exact money/date provenance |
| `app_meta` | `PROTOTYPE-ONLY` metadata, possibly useful provenance | typed migration/audit metadata | `DEPRECATE-IN-PLACE`; copy recognized seed provenance into migration evidence if trustworthy | No | Enumerate hosted keys and meanings |
| `public/sample-data.json` | `DERIVED / RECONSTRUCTABLE` demo fixture | Test fixtures/build assets | Keep outside migration; not production evidence | No | Confirm it was never imported as business data |
| Old tables after successful cutover | `UNKNOWN` until gates pass | None | `DISPOSABLE ONLY AFTER VERIFICATION` and separate approval | Yes, later only | Full cleanup gate in Section 17 |

Unknown hosted data is never classified as disposable.

## 5. Current-vs-Target Gap Matrix

| Concern | Current prototype | Required v2 direction |
| --- | --- | --- |
| Customer identity | Unique normalized name key; nullable/non-unique code | Canonical text `fckdcust`; names are mutable display/history attributes |
| Contacts | Multiple active rows possible; mutable flags; cascade delete | Versioned contact history; at most one active per customer; old follow-up context preserved |
| Imports | Batch doubles as attempt/snapshot | Separate import attempt, staged candidate, accepted snapshot, and rejection evidence |
| Snapshots | Latest completed `imported_at` wins | Immutable versioned snapshots, explicit Snapshot Date, fingerprint, predecessor/revised-from, active pointer |
| Invoices | Batch row, partial fields, uniqueness by source row | Logical invoice identity plus immutable complete snapshot row; unique `fcnoinv` within snapshot |
| Reconciliation | Absent | Durable transition results linked to immutable before/after context |
| Follow-up | Absent | Append-oriented activities/results independent of snapshot replacement |
| Users/auth | Absent | Individual user, active state, exactly the two LOCKED roles; session/provider handled later |
| Audit | Console logs and seed metadata only | Durable sanitized business audit events with individual attribution |
| Money | `Math.round(Number(...))` and SQLite INTEGER | Canonical exact decimal storage round-tripped through CODEX-006 ExactDecimal |
| Dates | Due date only; sliced text; import timestamp controls current state | Canonical date-only fields `YYYY-MM-DD`; timestamps only for events |
| Concurrency | Last-write/latest-time behavior | Expected active ID/revision CAS in one final atomic batch |
| Delete behavior | Customer→contact and batch→invoice cascades | Restrict/deactivate immutable history; cascades only for proven disposable staging data |

## 6. Proposed Persistence v2 Model

The diagram is logical. Names are proposed and may be adjusted during reviewed schema implementation without changing relationships or invariants.

```mermaid
erDiagram
    USERS ||--o{ IMPORT_ATTEMPTS : initiates
    USERS ||--o{ AUDIT_EVENTS : acts
    USERS ||--o{ FOLLOW_UP_ACTIVITIES : records
    CUSTOMERS ||--o{ COLLECTION_CONTACTS : has_versions
    CUSTOMERS ||--o{ INVOICE_IDENTITIES : owns
    IMPORT_ATTEMPTS ||--o| ERP_SNAPSHOTS : produces_candidate
    ERP_SNAPSHOTS ||--o{ SNAPSHOT_INVOICES : contains
    ERP_SNAPSHOTS ||--o{ RECONCILIATION_RESULTS : transition_to
    ERP_SNAPSHOTS ||--o| ACTIVE_SNAPSHOT_STATE : selected_by
    INVOICE_IDENTITIES ||--o{ SNAPSHOT_INVOICES : appears_as
    INVOICE_IDENTITIES ||--o{ RECONCILIATION_RESULTS : concerns
    CUSTOMERS ||--o{ FOLLOW_UP_ACTIVITIES : contacted
    COLLECTION_CONTACTS ||--o{ FOLLOW_UP_ACTIVITIES : contact_context
    ERP_SNAPSHOTS ||--o{ FOLLOW_UP_ACTIVITIES : financial_context
    FOLLOW_UP_ACTIVITIES ||--o{ FOLLOW_UP_INVOICE_RESULTS : contains
    INVOICE_IDENTITIES ||--o{ FOLLOW_UP_INVOICE_RESULTS : concerns
    SNAPSHOT_INVOICES ||--o{ FOLLOW_UP_INVOICE_RESULTS : seen_context
```

Proposed physical entities:

1. `users`;
2. `customers` (v2 namespace/name to be selected safely during implementation);
3. `collection_contacts` as immutable contact versions;
4. `import_attempts`;
5. `erp_snapshots`;
6. `invoice_identities`;
7. `snapshot_invoices`;
8. `active_snapshot_state`;
9. `reconciliation_results`;
10. `follow_up_activities`;
11. `follow_up_invoice_results`;
12. `audit_events`.

Session persistence and optional current-state projections should be added only by their authorized implementation tasks.

## 7. Entity Specifications

### `users`

- **Purpose:** Stable individual actor and authorization subject.
- **Business identity:** Provider-scoped immutable subject or another approved unique corporate identity; provider choice remains deferred.
- **Primary relationships:** Imports, follow-ups, contact versions, audit events.
- **Mutability:** Display attributes, role, and active state may change through audited actions.
- **Retention:** Soft-deactivate; never delete an actor referenced by history.
- **Important constraints:** Role is exactly `AR_ADMIN` or `AR_SUPERVISOR`; identity unique; active boolean/state explicit.
- **Important indexes:** Unique provider/subject; active state; role where operationally useful.

### `customers`

- **Purpose:** Canonical customer identity independent of names and snapshots.
- **Business identity:** Exact text `fckdcust`.
- **Primary relationships:** Contacts, invoice identities, follow-up activities.
- **Mutability:** Current display name may update; identity does not.
- **Retention:** Deactivate/retain; do not cascade-delete history.
- **Important constraints:** Unique non-empty `fckdcust`; no numeric coercion or fuzzy key.
- **Important indexes:** Unique `fckdcust`; optional current display-name search index only if needed.

Historical customer names need not become a separate table initially: immutable snapshot invoices already preserve names observed in financial context, while audit events record manual master-data changes. Add a dedicated name-history table only if a later authorized use case needs it.

### `collection_contacts`

- **Purpose:** Versioned Collection Contact/PIC history.
- **Business identity:** Internal contact-version ID; customer plus version/effective sequence.
- **Primary relationships:** Customer, creator/reviser user, predecessor version, follow-up activity context.
- **Mutability:** Insert new version; close/deactivate prior version in the same transaction. Historical row content remains unchanged.
- **Retention:** Indefinite while referenced by follow-up/audit; no customer cascade.
- **Important constraints:** At most one active version per customer, valid normalized phone when active, explicit review status for unresolved migration rows.
- **Important indexes:** Customer/history order; partial unique active-customer constraint; phone lookup only if required for conflict review.

### `import_attempts`

- **Purpose:** Every received import, including rejected/failed/no-op attempts.
- **Business identity:** Internal immutable attempt ID.
- **Primary relationships:** Uploader, optional candidate/accepted snapshot, audit events.
- **Mutability:** Controlled state transitions and sanitized diagnostic summary; raw financial state never becomes active through this row.
- **Retention:** Durable per approved retention policy.
- **Important constraints:** Status set is explicit; source checksum/file metadata separated from business fingerprint; expected active revision recorded for confirmation paths.
- **Important indexes:** Status/time; uploader/time; source checksum; Snapshot Date when supplied.

### `erp_snapshots`

- **Purpose:** Candidate-to-accepted immutable financial snapshot version.
- **Business identity:** `(snapshot_date, version)` plus internal ID.
- **Primary relationships:** Attempt, predecessor, same-date `revised_from`, creator, invoice rows, reconciliation.
- **Mutability:** Candidate/finalization metadata may transition atomically; accepted business content is immutable.
- **Retention:** Accepted snapshots retained; failed/stale candidates follow a separate cleanup policy and are never active.
- **Important constraints:** Canonical Snapshot Date; positive version; content fingerprint; accepted timestamp/actor; unique date+version.
- **Important indexes:** Snapshot date/version unique; fingerprint lookup; predecessor/revised-from; acceptance timestamp.

### `invoice_identities`

- **Purpose:** Stable logical invoice identity across snapshot versions.
- **Business identity:** Exact text `fcnoinv`, associated with canonical customer.
- **Primary relationships:** Customer, snapshot rows, reconciliation, follow-up results.
- **Mutability:** Identity/customer binding immutable after creation.
- **Retention:** Permanent while any history exists.
- **Important constraints:** Unique `fcnoinv`; conflicting `fckdcust` is a migration/import conflict, never an automatic reassignment.
- **Important indexes:** Unique `fcnoinv`; customer+invoice lookup.

### `snapshot_invoices`

- **Purpose:** Complete immutable ERP financial row for one snapshot.
- **Business identity:** `(snapshot_id, fcnoinv)`.
- **Primary relationships:** Snapshot, invoice identity, customer.
- **Mutability:** Hidden candidate rows may be inserted in chunks; rows become immutable when accepted.
- **Retention:** Same as accepted snapshot; no cascade from mutable customer/contact masters.
- **Important constraints:** Unique snapshot+invoice; exact customer identity match; required `fcnoinv`, `fckdcust`, `fdtgl`, `fdjt`, `fnthrg`, `fnongkir`, `fnpisau`, `fndp`, `fntbyr`, `fnsaldo`.
- **Important indexes:** Snapshot+invoice unique; snapshot+customer; invoice identity; due date for active-snapshot queries.

Dates are canonical `YYYY-MM-DD` text. All six money fields use the accepted exact representation from TD-009-PERSISTENCE.

### `active_snapshot_state`

- **Purpose:** The sole authoritative active financial-state pointer.
- **Business identity:** One fixed singleton row.
- **Primary relationships:** Active accepted snapshot and last updater.
- **Mutability:** CAS-only update in final activation transaction.
- **Retention:** Permanent singleton.
- **Important constraints:** Exactly one row; pointer targets an accepted snapshot; monotonically incremented revision.
- **Important indexes:** Primary singleton key is sufficient; snapshot FK index may support integrity.

### `reconciliation_results`

- **Purpose:** Durable result for one transition and logical invoice.
- **Business identity:** Transition/invoice/result type as appropriate.
- **Primary relationships:** From/to snapshots, invoice identity, optional immutable before/after snapshot rows.
- **Mutability:** Immutable after target snapshot acceptance.
- **Retention:** Same as snapshot/audit history.
- **Important constraints:** Deterministic result code; no invented paid status for missing invoices; transition uniqueness.
- **Important indexes:** To/from snapshot; invoice identity; result type.

### `follow_up_activities`

- **Purpose:** One real operational communication/action or an explicit correction revision.
- **Business identity:** Internal activity ID with root/revision or supersedes linkage for corrections.
- **Primary relationships:** User, customer, contact version used, active snapshot observed.
- **Mutability:** Append-oriented; corrections create a revision/superseding record.
- **Retention:** Durable operational history.
- **Important constraints:** Actor, occurrence time, customer, contact context, and seen snapshot required where applicable.
- **Important indexes:** Customer/time; user/time; root/revision; snapshot context.

### `follow_up_invoice_results`

- **Purpose:** Explicit per-invoice outcome within an activity.
- **Business identity:** `(activity_id, invoice_identity_id)`.
- **Primary relationships:** Activity, invoice identity, optional immutable snapshot row seen.
- **Mutability:** Immutable with its activity revision.
- **Retention:** Durable; independent from later snapshots.
- **Important constraints:** One result per selected invoice per activity; conditional Promise Date/Next Follow-Up rules enforced in domain/application tasks.
- **Important indexes:** Invoice/time through activity; next-follow-up date; outcome; activity unique pair.

### `audit_events`

- **Purpose:** Durable, sanitized accountability record for business-critical actions.
- **Business identity:** Internal event ID plus stable event type/correlation ID.
- **Primary relationships:** Actor user and optional typed entity references.
- **Mutability:** Append-only.
- **Retention:** Per approved audit policy; actor deletion restricted.
- **Important constraints:** Event type, occurred-at, actor, outcome, correlation ID; small allow-listed metadata rather than full payloads.
- **Important indexes:** Occurred-at; actor/time; event type/time; correlation/entity reference.

Event types must cover import accepted/rejected, revised-snapshot confirmation, contact edit, follow-up/correction, role management, and supervisory override.

## 8. Customer and Contact Migration Rules

### Prototype customer cases

| Case | Deterministic action |
| --- | --- |
| One current row has exactly one proven valid `customer_code` equal to ERP `fckdcust` | Create/link the v2 customer using the exact code; retain legacy ID mapping evidence |
| Row lacks a verified ERP customer ID | Emit `CUSTOMER_ID_UNRESOLVED`; do not assign by name |
| Same legacy row/code maps inconsistently, or several legacy customers claim one code incompatibly | Emit `CUSTOMER_ID_CONFLICT`; manual review required |
| Same name occurs under different verified IDs | Keep separate customers; display name is not identity |

No punctuation removal, case folding, similarity scoring, or display-name matching may establish `fckdcust`.

### Contact migration

1. Build an explicit legacy-customer/contact inventory.
2. Link contact only after canonical customer mapping is proven.
3. Treat one valid unambiguous contact as a candidate active version.
4. If multiple contacts are active/preferred or the local artifact has multiple phones, emit `CONTACT_MULTI_ACTIVE_CONFLICT` and choose none automatically.
5. If a phone appears across multiple customer keys, emit `CONTACT_PHONE_SHARED_ACROSS_CUSTOMERS`; this is review evidence, not proof of invalidity.
6. Preserve source/provenance and old values; record migration actor/tool and correlation in audit/migration evidence.

The observed four multi-phone rows and fifteen shared-phone groups make automatic first-phone selection unsafe.

## 9. Monetary Storage Decision Proposal

### TECHNICAL DECISION PROPOSAL — TD-009-PERSISTENCE

Status: `PROPOSED — PENDING ROOM 09 REVIEW`

| Option | Exactness | D1/SQLite behavior | Query behavior | Assessment |
| --- | --- | --- | --- | --- |
| A — canonical decimal `TEXT` | Exact and arbitrary scale/magnitude; directly parsed by CODEX-006 | Safe from SQLite/JavaScript integer conversion | Equality works; numeric SQL sum/order must not use lexical order | `RECOMMENDED` for authoritative values |
| B — SQLite `INTEGER` unscaled + scale | Exact only within signed 64-bit and binding/JS safety bounds | Risk from unknown future scale/magnitude and JavaScript safe-integer boundary | Efficient numeric operations within proven bounds | Not approved from current evidence |
| C — unscaled signed digits `TEXT` + scale | Exact and direct BigInt mapping | Safe, but doubles every monetary column | Still requires application arithmetic; more schema ceremony | Valid fallback if preserving scale metadata becomes a requirement |

**Recommendation:** Store each authoritative monetary value as a canonical decimal `TEXT` produced/validated by CODEX-006 ExactDecimal. Use exact domain arithmetic for validation, reconciliation, totals, and priority calculations. Never cast authoritative values through SQLite `REAL` or JavaScript `Number`.

Rationale:

- available ERP samples show scale zero, but broader scale/magnitude remains unverified;
- canonical text round-trips exact value without a 64-bit or 53-bit limit;
- monetary fields do not require standalone database indexing in known MVP access patterns;
- the active snapshot volume is currently small enough for bounded application/domain aggregation;
- exact aggregate values may also be persisted as canonical text, but remain derived/rebuildable.

If future measured performance requires database-side numeric ordering, add a non-authoritative derived projection only after maximum magnitude and scale are proven. It must be checked against authoritative text on every write and can be rebuilt.

## 10. Active Snapshot Storage Proposal

### TECHNICAL DECISION PROPOSAL — TD-006-PERSISTENCE

Status: `PROPOSED — PENDING ROOM 09 REVIEW`

Use a singleton `active_snapshot_state` row containing at least:

- fixed singleton key;
- active accepted snapshot ID;
- monotonically increasing revision;
- updated timestamp;
- updating user/activation audit correlation.

Final activation conceptually requires:

```text
WHERE singleton key matches
  AND active snapshot ID equals the reviewed predecessor
  AND revision equals the reviewed revision
```

Exactly one changed row means the CAS won. Zero changed rows means stale context and must abort the same atomic D1 batch that finalizes the snapshot, reconciliation, and audit confirmation.

An `active` flag on snapshot rows is rejected because zero/multiple active rows and stale transitions are harder to prevent. Deriving current state from latest date/import timestamp is incompatible with explicit confirmation.

## 11. Reconciliation Storage Proposal

Recommendation: **persist durable reconciliation results and retain pure recomputation capability**.

- The domain algorithm remains deterministic and independently testable.
- Accepted transition results are stored because missing invoices, reopened balances, revised snapshots, and troubleshooting must remain explainable later.
- Results reference immutable before/after snapshot rows where available instead of copying every financial field.
- Missing-from-import may have a prior row reference and no target row; it must not be relabeled paid.
- Recomputed test results must equal persisted results for the same immutable transition and algorithm version.

Deriving every request would lose the exact historical decision context if logic evolves. Persist-only without recomputation would weaken verification. The hybrid approach gives auditability and testability.

## 12. Historical Operational Context Proposal

Follow-up history must not point only to a transient/current snapshot row.

### Referenced

- stable customer ID/`fckdcust`;
- stable invoice identity/`fcnoinv`;
- activity actor;
- contact version used;
- active snapshot ID/revision observed;
- immutable snapshot-invoice row when it existed.

### Snapshotted into follow-up result/activity

- exact outstanding-at-contact;
- due-date-at-contact;
- contact/PIC display context actually used;
- outcome, notes, Promise Date, and Next Follow-Up;
- correction/supersedes relationship.

Do not copy every ERP amount component into follow-up history. The immutable snapshot row preserves full financial context; the minimal copied fields keep historical meaning intelligible even if a reference is unavailable during export/reporting.

Re-import creates a new snapshot and never updates an old activity/result. Customer contact changes insert a new contact version; prior activities keep the old version/context. Foreign-key policy must therefore restrict deletion of referenced snapshots, invoice identities, contacts, users, and customers.

## 13. Foreign-Key, Delete, Index, and Uniqueness Plan

### Dangerous cascades

`ON DELETE CASCADE` is unsafe from:

- customer to contact history, invoice identities, follow-up, or audit;
- import attempt to an accepted snapshot;
- snapshot to accepted invoice/reconciliation/history rows;
- invoice identity to follow-up/reconciliation;
- user to business history;
- contact version to follow-up history.

Use restrict/no-action plus soft deactivation for master entities. Cascade is acceptable only for clearly disposable candidate/staging children before acceptance, with an enforced status precondition and no audit/history references.

### Integrity/index plan

| Pattern | Proposed constraint/index |
| --- | --- |
| Customer identity | Unique exact `fckdcust` |
| Invoice identity | Unique exact `fcnoinv`; customer binding immutable |
| Snapshot version | Unique `(snapshot_date, version)` |
| Same-date/content lookup | Index `(snapshot_date, content_fingerprint)` |
| Snapshot invoice duplicate protection | Unique `(snapshot_id, invoice_identity_id)` and/or exact `fcnoinv` |
| Snapshot/customer browsing | Index `(snapshot_id, customer_id)` |
| Active pointer | Singleton PK/check; revision used in CAS |
| Reconciliation | Index by transition snapshots, invoice identity, result type |
| Follow-up invoice history | Index invoice identity plus activity time; unique activity+invoice |
| Next follow-up | Index canonical next-follow-up date, with latest/current selection defined by revision semantics |
| Audit | Index occurred-at, actor+time, type+time, correlation/entity reference |

No standalone monetary index is proposed until a proven query requires one.

## 14. Additive Migration Sequence

Long-lived dual-write is not recommended. It would combine two incompatible identity/snapshot models and make consistency failures difficult to detect. Prefer a verified one-time copy plus short controlled cutover.

### Phase 0 — Evidence and local-D1 preconditions

- **Goal:** Establish disposable Wrangler/workerd D1 tests and obtain separately authorized read-only hosted inventory before data movement.
- **Writes:** Local disposable database only.
- **Reads:** Repository schema; later authorized aggregate hosted metadata only.
- **Data movement:** None.
- **Rollback:** Delete the disposable local test database.
- **Verification gate:** Same migrations apply from empty state; FK/constraint/transaction/CAS tests pass; hosted row/null/conflict counts recorded without sensitive output.

### Phase 1 — Introduce additive v2 schema

- **Goal:** Add new namespaced v2 tables without touching prototype tables.
- **Writes:** New empty v2 structures through a separately reviewed migration.
- **Reads:** Prototype runtime continues using old tables.
- **Data movement:** None.
- **Rollback:** Application ignores v2; use forward compensating migration only if needed.
- **Verification gate:** Migration applies to empty and prototype-shaped disposable databases; old smoke/runtime behavior remains intact; schema constraints match reviewed plan.

### Phase 2 — Deploy read-independent v2 repositories and validators

- **Goal:** Prove v2 persistence contracts without production cutover.
- **Writes:** Disposable/local v2 test data; no production dual-write by default.
- **Reads:** Tests read v2; production remains old.
- **Data movement:** Synthetic fixtures only.
- **Rollback:** Remove/disable unused new application path; old runtime unchanged.
- **Verification gate:** Exact decimal/date round-trip, duplicate invoice constraint, contact active uniqueness, immutable snapshot behavior, activation CAS, and rollback tests pass.

### Phase 3 — Inventory and deterministic copy preparation

- **Goal:** Generate a sanitized migration manifest and conflicts from an authorized source snapshot.
- **Writes:** Migration staging/evidence only, separate from active v2 state.
- **Reads:** Frozen legacy/source snapshot.
- **Data movement:** Classify/map customers, contacts, attempts, and legacy invoices without activating anything.
- **Rollback:** Discard staging/manifest; legacy remains authoritative.
- **Verification gate:** Every source row is mapped, rejected with a stable conflict, or explicitly classified non-migratable; totals equal source inventory.

### Phase 4 — Copy deterministically migratable operational data

- **Goal:** Preserve proven customers/contacts and useful legacy provenance.
- **Writes:** v2 customers/contact versions and migration audit evidence.
- **Reads:** Frozen legacy snapshot/manifest.
- **Data movement:** Only verified `fckdcust` mappings; unresolved contacts remain in conflict queue.
- **Rollback:** v2 remains non-authoritative and can be cleared only in the controlled migration environment; legacy untouched.
- **Verification gate:** Mapped counts match manifest, no duplicate canonical customer, at most one active contact, all conflicts retained, FK integrity passes.

### Phase 5 — Build/accept first authoritative v2 financial snapshot

- **Goal:** Establish v2 financial state from an authoritative ERP file, not by upgrading incomplete legacy invoice rows.
- **Writes:** Import attempt, staged snapshot rows, reconciliation as applicable, then small atomic activation.
- **Reads:** v2 path in verification/staging; prototype remains recoverable.
- **Data movement:** Fresh authoritative import; legacy invoices retained for comparison only.
- **Rollback:** Failed activation leaves old path/previous pointer unchanged; no partial active v2 state.
- **Verification gate:** Required-field coverage, row counts, exact totals/components, fingerprint, zero duplicate invoices, active-pointer CAS, and audit confirmation all pass.

### Phase 6 — Controlled application cutover

- **Goal:** Switch runtime reads/writes once to v2.
- **Writes:** New business writes use v2 only after the cutover point.
- **Reads:** Runtime uses explicit v2 active pointer; old tables become read-only.
- **Data movement:** None during request handling.
- **Rollback:** Application version can revert to old read path only within a declared rollback window and only if no irreconcilable v2-only operational writes occurred; otherwise roll forward.
- **Verification gate:** End-to-end comparison, access control, audit, performance, and rollback rehearsal pass; cutover timestamp/correlation recorded.

### Phase 7 — Observation and legacy deprecation

- **Goal:** Prove v2 stability while retaining legacy evidence.
- **Writes:** v2 only; legacy write endpoints disabled.
- **Reads:** v2 primary; authorized legacy comparison queries only.
- **Data movement:** Reconciliation/correction through controlled migration tooling, never manual silent edits.
- **Rollback:** Prefer forward fix; old schema remains available for forensic comparison.
- **Verification gate:** Observation window completes with no unexplained count/financial/history differences and all conflicts resolved or accepted explicitly.

### Phase 8 — Destructive cleanup, separate approval

- **Goal:** Remove old structures only after they are proven unnecessary.
- **Writes:** Destructive schema work in its own reviewed task.
- **Reads:** Final archived/exported evidence before removal.
- **Data movement:** Approved archival only.
- **Rollback:** D1 backup/Time Travel plus tested recovery plan; cleanup must not begin without restore verification.
- **Verification gate:** Every condition in Section 17 and explicit owner approval.

## 15. Migration Verification Gates

Required measurable evidence includes:

1. legacy table row counts and status distributions;
2. null/blank/duplicate counts for customer code/key, contact flags, invoice number, dates, and money;
3. source-to-manifest count equality;
4. mapped, unresolved, conflicting, and intentionally non-migrated counts that sum to source totals;
5. zero fuzzy/name-only customer mappings;
6. at most one active contact for every migrated `fckdcust`;
7. contact history count and source provenance preservation;
8. exact decimal round-trip for every amount and aggregate equality using domain arithmetic;
9. canonical date validity;
10. unique `(snapshot, fcnoinv)` and stable invoice/customer binding;
11. candidate row count/fingerprint equality before activation;
12. exactly one active pointer and successful stale-CAS rejection;
13. persisted reconciliation equals deterministic recomputation;
14. follow-up/activity/contact/audit FK integrity and history counts;
15. accepted snapshot and operational history survive re-import/revised snapshot;
16. backup identifier, restoration procedure, and rollback rehearsal evidence.

“Migration command succeeded” is not an acceptance gate.

## 16. Migration Conflict Categories

| Code | Meaning / required action |
| --- | --- |
| `CUSTOMER_ID_UNRESOLVED` | No proven `fckdcust`; manual/source-owner mapping required |
| `CUSTOMER_ID_CONFLICT` | Legacy rows or evidence disagree on canonical customer ID |
| `CONTACT_MULTI_ACTIVE_CONFLICT` | More than one candidate active/preferred contact; choose none automatically |
| `CONTACT_CUSTOMER_BINDING_UNKNOWN` | Contact cannot be linked to canonical customer deterministically |
| `CONTACT_PHONE_SHARED_ACROSS_CUSTOMERS` | Same normalized phone occurs under several customer identities; review required |
| `CONTACT_VALUE_INVALID` | Phone/PIC data fails approved validation |
| `INVOICE_CUSTOMER_IDENTITY_CONFLICT` | Same `fcnoinv` maps to conflicting `fckdcust`; do not migrate/accept |
| `DUPLICATE_INVOICE_IN_LEGACY_BATCH` | Repeated invoice key in one legacy candidate/batch |
| `LEGACY_BATCH_STATUS_INCONSISTENT` | Batch status, rows, or totals do not reconcile |
| `SNAPSHOT_CONTEXT_UNRESOLVED` | Legacy rows lack authoritative Snapshot Date/version/content needed for acceptance |
| `MONETARY_VALUE_UNREPRESENTABLE` | Value cannot be parsed/round-tripped as exact decimal |
| `DATE_VALUE_INVALID` | Value cannot become canonical date-only |
| `HISTORY_LINK_UNRESOLVED` | Operational/audit record lacks a deterministic actor/customer/invoice/contact link |

Migration tooling must emit sanitized counts and stable conflict references. It must never silently coerce, fuzzy-match, select the first contact, or round money.

## 17. Hosted/Prototype Data Unknowns and Destructive Cleanup Gate

### Hosted unknowns

Without remote access, the following remain unknown:

- whether the generated migration was applied to the hosted D1 database;
- hosted row counts for all five tables;
- customer-code nulls, duplicates, or conflicts;
- active/preferred contact multiplicity and orphan relationships;
- import status distribution, partial failed batches, and current displayed batch;
- duplicate invoices and invoice/customer conflicts;
- whether rounded balances can be reconstructed from retained ERP files;
- `app_meta` keys and their operational meaning;
- whether users rely on any current hosted contacts or financial rows;
- backup/Time Travel eligibility and actual deployment migration history.

### Destructive cleanup status

`NOT AUTHORIZED`

Old tables may be dropped only when all of the following are documented:

1. explicit Room 09/owner approval for a separately scoped cleanup task;
2. authorized read-only hosted inventory and data-owner classification;
3. complete source-to-target migration manifest with zero unexplained rows;
4. every conflict resolved, explicitly accepted as retained legacy-only, or excluded by owner decision;
5. exact financial row/component/aggregate reconciliation from an authoritative export;
6. customer/contact mapping and history preservation verified;
7. user/audit/follow-up history integrity verified;
8. old write paths disabled and an observation window completed;
9. no runtime/reference/query depends on legacy objects;
10. restorable backup and recovery rehearsal completed;
11. archival/retention obligations satisfied;
12. final schema/data snapshot hashes and evidence retained.

Deprecation may occur earlier by making old tables read-only. Deletion may not.

## 18. Rollback Strategy

### Schema migration rollback

Additive v2 migrations leave old objects untouched. If new tables are defective before cutover, stop using them and issue a reviewed forward compensating migration; do not depend on ad-hoc down SQL. Capture D1 backup/Time Travel evidence before any hosted migration.

### Application cutover rollback

Keep the pre-cutover application artifact and old schema available during a short declared rollback window. Reverting reads is safe only before v2-only operational writes create history that the old model cannot represent. After that point, prefer a forward application fix while keeping v2 data authoritative; do not attempt reverse dual-write.

### Data-copy rollback

Copy operations are repeatable from a frozen source and migration manifest. Until cutover, copied v2 rows are non-authoritative. Any cleanup/retry targets must be an explicitly identified migration run/candidate and tested in disposable D1 first; legacy data remains unchanged.

## 19. CODEX-008 Proposed Scope

`READY WITH CONDITIONS`

Recommended next task:

```text
CODEX-008 — Persistence v2 Schema + Local Integration-Test Foundation
```

Authorized scope should be limited to:

- configure a disposable Wrangler/workerd local D1 lane;
- encode the reviewed v2 schema additively under new table names;
- generate, but not remotely apply, the first v2 migration;
- implement repository contracts only where needed for schema integration tests;
- test exact decimal/date round-trip, constraints, FK/delete policy, immutable snapshots, active-pointer CAS, rollback, contact active uniqueness, and audit append-only behavior;
- leave current UI/Worker runtime paths on prototype tables;
- perform no hosted data access, production migration, legacy copy, cutover, or cleanup.

Prerequisites:

1. Room 09 reviews TD-009-PERSISTENCE and TD-006-PERSISTENCE;
2. physical table naming and exact checks/indexes are reviewed;
3. local D1 tooling is authorized as a development dependency/config change;
4. migration generation is clearly separated from remote execution;
5. any later hosted inventory or data-copy task receives separate explicit authorization.

The absence of hosted inventory does not block building/testing an additive empty v2 schema locally. It does block data migration, cutover, and destructive cleanup.

### CODEX-008 implementation record — 2026-09-26

Status: `COMPLETED — WITH LOCAL D1 LIMITATION`

- The 12 approved physical v2 tables were implemented additively beside the five unchanged legacy tables.
- Option A was selected: `PREPARED` snapshots and invoice rows remain non-active until a future atomic pointer activation.
- All authoritative monetary columns use canonical exact decimal `TEXT`; business dates use canonical date-only text.
- The generated migration is `drizzle/0001_persistence_v2.sql`; it was reviewed and augmented with additive integrity triggers. It contains no table drop, destructive alter, legacy transformation, or legacy copy.
- The fast in-memory SQLite lane applies the same migrations and passes identity, decimal, uniqueness, contact cardinality, immutable-history, active-pointer CAS, FK, audit, and rollback tests.
- The Wrangler test configuration and runner are local-only, use a unique disposable persistence directory, and use synthetic fixtures. On this Windows host, both current and conservative Wrangler/workerd combinations terminated with access violation `0xc0000005` at local D1 startup. The repository pins Wrangler 4.34.0 and records this remaining host/runtime issue as `TF-008-001`; no remote D1 fallback was attempted.
- Current Worker/UI reads and writes remain on the prototype schema.

See [PERSISTENCE_V2_SCHEMA.md](PERSISTENCE_V2_SCHEMA.md) for the physical table and constraint record.

### CODEX-009 additive authentication record — 2026-09-26

- `auth_sessions` was added through `drizzle/0002_auth_sessions.sql` with a restrictive user FK, unique digest, absolute expiry, and optional revocation timestamp.
- Session persistence stores only the SHA-256 digest of a 256-bit opaque token; no raw token or password field was added.
- The complete migration chain remains additive and passes the disposable SQLite lane while preserving all legacy and persistence-v2 tables.
- No existing Worker route, legacy persistence path, hosted D1 database, or production identity system was changed or accessed.
- `TF-008-001` remains open for the local D1/workerd execution lane.

## 20. Implementation Findings

`NONE`

Current evidence exposes migration conflicts and technical unknowns, but no missing business behavior decision. The authoritative Handoff already prohibits name-based identity, multiple active contacts, rounded money, implicit active snapshots, destructive history loss, and unaudited privileged actions.

## 21. Repository Mutation Check

```text
Application source modified:
NONE

Schema modified:
NONE

Migration created:
NONE

Migration executed:
NONE

Database mutated:
NONE

Remote/production database accessed:
NONE

Dependencies modified:
NONE

Commits:
NONE
```
