# Pantau Piutang — Technical Architecture Baseline & Foundation Plan

**Status:** PROPOSED — PENDING ROOM 09 REVIEW  
**Task:** CODEX-003 — Technical Architecture Baseline & Foundation Plan  
**Date:** 2026-09-25  
**Business authority:** [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md)  
**Scope:** Technical design only; this document does not authorize implementation, migration, dependency changes, or database mutation.

---

# 1. Executive Recommendation

Pantau Piutang should evolve incrementally as a **single deployable modular monolith**. A framework or database rewrite is not currently justified. The existing Vite, Worker API, D1/SQLite, Drizzle, and Sites packaging provide useful scaffolding, but their current internal design is prototype-only and cannot remain the domain architecture.

The target separates browser presentation, server-side application use cases, pure domain rules, persistence repositories, and infrastructure adapters. Authoritative ERP parsing and validation move to the server. Candidate data remains invisible until a final atomic activation changes an explicit active-snapshot pointer. Financial snapshot rows are immutable; operational history is append-oriented and retains point-in-time context.

| Area | Classification | Proposed baseline |
|---|---|---|
| Architecture Style | KEEP WITH RESTRUCTURE | One modular monolith and one primary database; no microservices, queues, or event bus for MVP. |
| Frontend | KEEP WITH RESTRUCTURE | Keep Vite and DOM-based UI initially; migrate code incrementally to TypeScript modules and remove domain rules from rendering code. |
| Backend | KEEP WITH RESTRUCTURE | Keep Fetch-style Worker API, decomposed into transport, application, domain, repository, and infrastructure boundaries. |
| Database | KEEP WITH RESTRUCTURE, CONDITIONAL | Retain D1/SQLite for MVP if a capability spike verifies activation transaction, concurrency, backup/export, environment isolation, and test workflow. |
| Schema/Persistence | NEW FOUNDATION REQUIRED | Introduce a versioned snapshot model, explicit active pointer, operational history, identity, audit, and authorization persistence. Do not retrofit the current `invoices` table as the final model. |
| XLSX Strategy | REPLACE | Replace the custom browser XML parser with a maintained server-compatible XLSX parser; browser performs only non-authoritative preflight. |
| Authentication | NEW FOUNDATION REQUIRED | Standards-based internal identity, preferably company OIDC, with secure server-managed session and inactive-user enforcement. Provider selection remains technical. |
| Authorization | NEW FOUNDATION REQUIRED | Central capability policy enforcing the LOCKED Section 14.5 matrix on the server; UI checks are convenience only. |
| Testing | NEW FOUNDATION REQUIRED | Vitest-compatible domain tests, isolated SQLite/D1 integration tests, and Playwright critical-path E2E later. |
| Migration Strategy | DEFER DESTRUCTIVE ACTION | Current data is UNKNOWN and potentially valuable. Use additive v2 schema, inventory/backup, explicit mapping, verified cutover, and delayed retirement of prototype tables. |

## Why no full rewrite

The existing deployment shape already matches a small internal application: static/browser assets, one server API, and one relational store. The LOCKED requirements demand better boundaries and persistence semantics, not Next.js, PostgreSQL, microservices, or a distributed workflow system. Incremental replacement of internals has lower migration risk and retains existing hosting investment.

---

# 2. Current Architecture Assessment

## 2.1 What exists

```text
index.html + public/app.js + public/styles.css
        ↓ fetch JSON
server/worker.js
        ↓ raw prepared SQL
D1 / SQLite

Build: Vite + @openai/sites-vite-plugin
Schema: Drizzle SQLite declarations + one migration
XLSX: vendored JSZip + custom browser XML parsing
Local server: static files only
Authentication: none
Tests / CI: none
```

## 2.2 Usable foundation

- pnpm lockfile and a small single-package repository;
- Vite build pipeline;
- a Fetch-compatible server entry point;
- configured D1 binding named `DB`;
- Drizzle schema/migration tooling;
- prepared SQL usage rather than string-concatenated values;
- basic manual WhatsApp deep link rather than automatic messaging;
- existing UI that can be incrementally adapted after the domain foundation exists.

## 2.3 Prototype-only behavior

- all UI state is held in browser module variables;
- XLSX is parsed in the browser and only transformed JSON reaches the server;
- server routes and use-case logic share one worker file;
- raw SQL, validation, customer mutation, snapshot selection, and HTTP handling are coupled;
- `import_batches` is used as an incomplete snapshot substitute;
- latest `completed` upload ordered by `imported_at` is treated as current data;
- local `server.mjs` serves static files but cannot exercise the Worker API;
- sample data is loaded when the database is unavailable or empty.

## 2.4 Contradictory behavior

- aging uses browser current date rather than Snapshot Date;
- customer identity is derived from normalized customer name;
- import writes are split across batches with no end-to-end activation invariant;
- required fields and fatal validation are incomplete;
- same-date no-op and revised-snapshot behavior do not exist;
- monetary values are converted through JavaScript `Number` and rounded;
- contact storage permits multiple active phone numbers per customer;
- anonymous API access is possible.

## 2.5 Missing foundation

- domain/application layers;
- candidate/accepted/active snapshot lifecycle;
- immutable financial snapshot rows;
- reconciliation records;
- operational follow-up and correction history;
- user/session identity;
- central authorization;
- durable business audit;
- automated tests and isolated test database;
- deployment capability evidence for backup/recovery and transactional activation.

---

# 3. Current Stack Evaluation

## 3.1 Vanilla JavaScript frontend

**Classification:** KEEP WITH RESTRUCTURE

- **Current state:** One large browser script handles parsing, normalization, aging, rendering, API calls, and WhatsApp draft generation.
- **Requirement pressure:** Domain behavior must be reusable, testable, server-authoritative, and consistent across dashboard/detail/API.
- **Advantages:** Small footprint, existing UI investment, no framework migration cost.
- **Problems:** Business rules are mixed with DOM code; no type boundary; increasing screens and states will become difficult to maintain.
- **Migration cost:** Low-to-medium if migrated incrementally to TypeScript modules; high if rewritten into a new framework.
- **Recommendation:** Keep the presentation technology for the first foundation phases, introduce TypeScript incrementally, and move all business rules behind application/domain interfaces. Reassess a component framework only after real UI complexity appears.
- **Reason:** The handoff requires correct behavior, not a specific frontend framework.

## 3.2 Vite

**Classification:** KEEP

- **Current state:** Builds the static frontend and integrates with the current Sites plugin.
- **Requirement pressure:** Needs TypeScript, test integration, and predictable build artifacts.
- **Advantages:** Already configured, lightweight, compatible with incremental modules and Vitest.
- **Problems:** None that require replacement; build alone does not provide server architecture.
- **Migration cost:** Replacement would be unnecessary churn.
- **Recommendation:** Keep Vite.
- **Reason:** It satisfies the browser build need without constraining the domain or server design.

## 3.3 Fetch-style Worker API

**Classification:** KEEP WITH RESTRUCTURE

- **Current state:** One `fetch` handler owns routing, validation, use cases, database access, and errors.
- **Requirement pressure:** Authentication, capability enforcement, typed errors, atomic activation, and multiple modules are required.
- **Advantages:** Existing deployable server boundary; natural server-authoritative API.
- **Problems:** Monolithic file and direct SQL coupling; no middleware/use-case/repository boundaries.
- **Migration cost:** Medium incremental extraction; a backend framework rewrite is not required.
- **Recommendation:** Keep the Worker runtime and split internals into modular-monolith layers.
- **Reason:** Runtime shape is adequate; organization and invariants are the problem.

## 3.4 D1 / SQLite

**Classification:** KEEP WITH RESTRUCTURE, CONDITIONAL

- **Current state:** One D1 binding and SQLite dialect; runtime uses raw prepared SQL.
- **Requirement pressure:** Atomic active-state switch, uniqueness, optimistic concurrency, history, isolated tests, backup/recovery, and potentially large candidate imports.
- **Advantages:** Existing binding, relational constraints, low operational complexity, appropriate scale for an internal MVP if limits fit the real ERP profile.
- **Problems:** Repository does not prove transaction semantics for the proposed activation pattern, request/runtime limits, backup/export, environment separation, or local integration testing.
- **Migration cost:** Keeping it is lower cost than PostgreSQL replacement; later migration remains possible behind repositories.
- **Recommendation:** Retain for MVP only after a dedicated non-production capability spike. Design repository interfaces so the domain does not depend on D1-specific APIs.
- **Reason:** No current requirement proves D1 is insufficient, while an immediate database rewrite would add risk.

## 3.5 Drizzle

**Classification:** KEEP WITH RESTRUCTURE

- **Current state:** Schema and migration generation exist, but runtime SQL bypasses the typed schema.
- **Requirement pressure:** One authoritative schema, repeatable migrations, constraints, and test databases.
- **Advantages:** Already installed; supports SQLite schema and migrations.
- **Problems:** Split ownership between Drizzle definitions and handwritten SQL can drift.
- **Migration cost:** Low to standardize around schema-generated types/repositories.
- **Recommendation:** Keep Drizzle for schema/migrations and repository implementation; allow carefully reviewed SQL where needed for atomic operations.
- **Reason:** Replacing it with Prisma would not solve domain or transaction design.

## 3.6 Current XLSX parser

**Classification:** REPLACE

- **Current state:** Browser JSZip reads first-sheet XML directly and handles a narrow set of cell types.
- **Requirement pressure:** Required fields, date systems, formulas/cached values, duplicate headers, warnings, auditability, server trust, and deterministic tests.
- **Advantages:** No additional runtime dependency and a working prototype proof.
- **Problems:** Browser-authoritative trust boundary, incomplete workbook semantics, no fixtures/tests, and client can submit arbitrary normalized JSON.
- **Migration cost:** Medium; representative workbook fixtures and a Worker-compatible parser must be evaluated.
- **Recommendation:** Replace with a maintained library running in the server import adapter. Select the exact library through a compatibility/data-profile spike.
- **Reason:** Correct authoritative parsing is a core integrity requirement.

## 3.7 Local static server

**Classification:** REMOVE FROM PRIMARY WORKFLOW

- **Current state:** Serves `public/` only and cannot execute `/api/*` behavior.
- **Requirement pressure:** Local development must exercise authentication, API, database, and import behavior.
- **Advantages:** Simple static preview.
- **Problems:** Can create false confidence because the real API path is absent.
- **Migration cost:** Low.
- **Recommendation:** Retain temporarily only as explicitly labeled static preview, then replace its primary role with the supported full-stack local Worker/test workflow.
- **Reason:** A static-only server is not a valid application integration environment.

## 3.8 Sites hosting configuration

**Classification:** KEEP, PENDING CAPABILITY VERIFICATION

- **Current state:** Project ID and D1 binding are configured; build copies the Worker and migrations into the artifact.
- **Requirement pressure:** Authenticated internal access, file processing, transaction correctness, backup/recovery, environment separation, and testability.
- **Advantages:** Existing deployment investment and simple topology.
- **Problems:** Repository does not document or prove the required platform capabilities and operational procedures.
- **Migration cost:** Low if retained; potentially high if platform limits fail the ERP profile.
- **Recommendation:** Keep configuration unchanged during foundation design. Verify platform capabilities before persistence implementation and before any production migration.
- **Reason:** Evidence is insufficient to replace it and insufficient to approve it unconditionally.

---

# 4. Target Logical Architecture

```mermaid
flowchart TD
    UI[Browser / Presentation] --> API[HTTP Transport + Auth Boundary]
    API --> APP[Application Use Cases]
    APP --> DOMAIN[Pure Domain Rules]
    APP --> PORTS[Repository and Service Ports]
    PORTS --> DB[(D1 / SQLite Repositories)]
    PORTS --> AUDIT[(Durable Business Audit)]
    PORTS --> FILE[XLSX Parser Adapter]

    ERP[ERP Workbook] --> API
    API --> FILE
    FILE --> CANON[Canonical ERP Rows]
    CANON --> VALID[Structural + Business Validation]
    VALID --> CAND[Hidden Candidate Snapshot]
    CAND --> RECON[Reconciliation + Preview]
    RECON --> CONFIRM{Confirmation Required?}
    CONFIRM -->|No / Confirmed| ACTIVATE[Atomic Active-Pointer Switch]
    CONFIRM -->|Not Confirmed| PREV[Previous Active Snapshot Remains]
    ACTIVATE --> DB

    DOMAIN --> VALID
    DOMAIN --> RECON
    DOMAIN --> AGING[Aging]
    DOMAIN --> FUP[Follow-Up Scheduling]
    DOMAIN --> POLICY[Capability Policy]
```

This is one deployable application. The boxes are logical module boundaries, not microservices.

## 4.1 Proposed layers

1. **Presentation:** DOM/components, forms, formatting, navigation, client-safe preflight, and API interaction.
2. **Transport:** HTTP route parsing, authentication, authorization entry checks, request IDs, content limits, response mapping.
3. **Application:** Use cases and transaction orchestration such as `CreateImportAttempt`, `ValidateCandidate`, `ConfirmRevision`, `RecordFollowUp`.
4. **Domain:** Pure rules for validation, reconciliation, aging, scheduling, fingerprint canonicalization, and capabilities.
5. **Ports:** Interfaces for repositories, clock, hash, parser, identity provider, and audit sink.
6. **Infrastructure:** D1/Drizzle repositories, XLSX library adapter, auth-provider adapter, hashing, and technical logging.

## 4.2 Module ownership matrix

| Concern | Proposed Owner/Layer | Reason |
|---|---|---|
| XLSX file ingestion | Transport + Import application service | Enforces auth, size/type limits, and import-attempt identity. |
| XLSX parsing | Infrastructure parser adapter, invoked server-side | Library-specific behavior stays outside domain and inside the trust boundary. |
| Canonical normalization | Domain import module | Deterministic and unit-testable across parsers. |
| Structural validation | Domain import module | Required columns/header behavior must not live in UI. |
| Business validation | Domain import module | Fatal/warning rules are authoritative business logic. |
| Snapshot lifecycle | Snapshot application service | Coordinates repositories, confirmation, and atomic activation. |
| Reconciliation | Pure domain reconciliation service | Deterministic comparison independent of database/UI. |
| Aging | Pure domain aging service | One Snapshot Date-based implementation for every view. |
| Follow-up outcomes/scheduling | Pure domain follow-up service | Centralizes workday/PTP/late rules. |
| Authentication | Transport middleware + identity/session service | Every protected request must have individual identity. |
| Authorization | Central domain/application policy service | Prevents scattered role-name checks and enforces LOCKED capabilities. |
| Persistence | Repository adapters | Keeps D1 details outside use cases/domain. |
| Business audit | Application audit service + durable repository | Audit events survive technical log expiration. |
| Technical logs | Infrastructure logger | Diagnostics without becoming business history. |
| WhatsApp draft generation | Application/domain template service | Server provides validated context; UI remains responsible for manual open/edit/send. |
| WhatsApp deep-link launch | Presentation | Human-controlled external navigation only after server revalidation. |

---

# 5. Target Persistence Model

The following are conceptual entities, not approved SQL tables.

## 5.1 User

- **Purpose:** Identifiable internal actor.
- **Business identity:** Stable internal user ID plus unique external identity subject/email as appropriate.
- **Relationships:** Owns sessions; has one current role; referenced by imports, confirmations, follow-ups, corrections, contact changes, and audit events.
- **Historical behavior:** Deactivation does not remove historical attribution.
- **Mutation rules:** Role/status changes are audited; only allowed capability may manage users/roles.
- **Why required:** LOCKED individual accountability.

## 5.2 Session

- **Purpose:** Server-verifiable authenticated session.
- **Identity:** Opaque random session ID/hash.
- **Relationships:** Belongs to User.
- **Historical behavior:** Expired/revoked sessions may be removed after policy; audit references User, not session lifetime.
- **Mutation rules:** Rotated on login/privilege change; revoked when user becomes inactive.
- **Why required:** Secure request authentication independent of browser claims.

## 5.3 Customer

- **Purpose:** Stable ERP customer identity anchor.
- **Business identity:** `fckdcust`, unique and required.
- **Relationships:** Owns logical invoices and Collection Contact history.
- **Historical behavior:** Current display name may change; snapshot/follow-up context preserves historical name when relevant.
- **Mutation rules:** Identity is never inferred from name; ERP import may update current display description but not operational contact.
- **Why required:** Deterministic reconciliation and contact safety.

## 5.4 Collection Contact

- **Purpose:** Pantau Piutang-owned active PIC/WhatsApp contact.
- **Business identity:** Internal contact/version ID associated with Customer.
- **Relationships:** Customer has many historical versions but at most one active contact.
- **Historical behavior:** Effective-from/effective-to or version history retains prior PIC/number.
- **Mutation rules:** Only `AR_SUPERVISOR` may edit; changes are audited; ERP import cannot overwrite it.
- **Why required:** One active number plus historical context.

## 5.5 Invoice Identity

- **Purpose:** Stable operational anchor across snapshots.
- **Business identity:** `fcnoinv` for MVP.
- **Relationships:** Belongs to canonical Customer; has many Snapshot Invoice versions and follow-up results.
- **Historical behavior:** Retained when not outstanding or missing.
- **Mutation rules:** Conflicting `fckdcust` is fatal; no automatic reassignment.
- **Why required:** Prevents operational history from being tied destructively to current snapshot rows.

## 5.6 Import Attempt

- **Purpose:** Audit every received workbook attempt, including rejected/no-op/failed.
- **Identity:** UUID/idempotency-safe attempt ID.
- **Relationships:** Uploader User; optional Candidate/Snapshot; validation messages; confirmation event.
- **Historical behavior:** Append-oriented; rejection reason and fingerprint remain traceable.
- **Mutation rules:** Status progresses through a controlled state machine; it never becomes financial truth itself.
- **Why required:** Audit failure independently from snapshot activation.

Suggested states: `RECEIVED`, `PARSING`, `VALIDATING`, `REJECTED`, `NO_OP`, `AWAITING_CONFIRMATION`, `PROCESSING`, `ACCEPTED`, `FAILED`.

## 5.7 ERP Snapshot Version

- **Purpose:** Immutable accepted/candidate ERP financial state for one Snapshot Date/version.
- **Business identity:** Internal ID; unique `(snapshot_date, version_number)`; content fingerprint.
- **Relationships:** Has many Snapshot Invoices; may replace prior same-date version; referenced by reconciliation and follow-up context.
- **Historical behavior:** Accepted versions are immutable and never destructively overwritten.
- **Mutation rules:** Candidate is invisible to current monitoring; acceptance requires complete validation and activation protocol.
- **Why required:** Same-date revision, traceability, and active state.

## 5.8 Active Snapshot Pointer

- **Purpose:** Explicitly identify the one snapshot used by all current financial views.
- **Identity:** Singleton application-state row or equivalent named pointer.
- **Relationships:** References one accepted ERP Snapshot Version and carries a monotonic revision.
- **Historical behavior:** Prior snapshots remain immutable after pointer change.
- **Mutation rules:** Changed only in the final activation transaction using compare-and-swap on expected revision.
- **Why required:** Clear invariant and concurrency-safe switching; better than “latest upload” query.

## 5.9 Snapshot Invoice

- **Purpose:** Immutable financial facts for one invoice in one snapshot.
- **Business identity:** Unique `(snapshot_id, fcnoinv)`.
- **Relationships:** References Snapshot Version, Invoice Identity, and Customer.
- **Historical behavior:** Old values remain unchanged.
- **Mutation rules:** Inserted for candidate; never edited after acceptance.
- **Why required:** Point-in-time financial history and deterministic reconciliation.

Fields conceptually include the required ERP identifiers/dates/amount components, official outstanding, source row, and optional display name.

## 5.10 Reconciliation Result

- **Purpose:** Record deterministic comparison between accepted states.
- **Identity:** Internal ID; unique logical result per transition/invoice/type.
- **Relationships:** From/to Snapshot Versions and Invoice Identity.
- **Historical behavior:** Immutable result of that transition.
- **Mutation rules:** Created before/with acceptance; not rewritten by later imports.
- **Why required:** `FINANCIAL_CHANGED`, `DUE_DATE_CHANGED`, `NO_LONGER_OUTSTANDING`, `OUTSTANDING_REOPENED`, and `MISSING_FROM_IMPORT` traceability.

## 5.11 Follow-Up Activity

- **Purpose:** One real communication/action, potentially involving multiple invoices.
- **Identity:** Internal activity ID.
- **Relationships:** User, Customer, Contact Version/context, active Snapshot Version seen, many Follow-Up Invoice Results.
- **Historical behavior:** Append-oriented; correction produces revision/audit, not destructive replacement.
- **Mutation rules:** Saving requires explicit outcomes for every selected invoice.
- **Why required:** Customer-level communication with per-invoice truth.

## 5.12 Follow-Up Invoice Result

- **Purpose:** Per-invoice outcome within one activity.
- **Identity:** Unique `(activity_id, invoice_identity_id)`.
- **Relationships:** Activity, Invoice Identity, optional schedule/current state.
- **Historical behavior:** Retains outcome, notes, Promise Date, Next Follow-Up, and selected financial context as seen.
- **Mutation rules:** Correction creates a new revision or explicit correction record preserving old values.
- **Why required:** Multi-invoice outcomes and auditability.

## 5.13 Invoice Follow-Up State

- **Purpose:** Efficient current operational scheduling projection per logical invoice.
- **Identity:** Invoice Identity.
- **Relationships:** Points to the latest effective result and schedule.
- **Historical behavior:** Derived/current projection only; source Follow-Up Activity history remains immutable.
- **Mutation rules:** Updated transactionally when a result/correction is accepted, using row version for concurrency.
- **Why required:** Queue performance without rewriting history.

## 5.14 Audit Event

- **Purpose:** Durable business audit independent of technical logs.
- **Identity:** Append-only event ID.
- **Relationships:** Actor User, action, target type/ID, timestamp, request/attempt correlation, before/after summary where appropriate.
- **Historical behavior:** Retained per policy; never used as the sole current-state store.
- **Mutation rules:** Append-only; no secrets or uncontrolled sensitive payloads.
- **Why required:** Import, confirmation, correction, contact, user/role, override, and other sensitive-action accountability.

## 5.15 Optional Import Artifact

- **Purpose:** Reference retained raw workbook only if an approved retention policy requires it.
- **Identity:** Artifact ID plus file checksum/storage key.
- **Relationships:** Import Attempt.
- **Historical behavior:** Retention/deletion follows a technical policy.
- **Mutation rules:** Do not store raw workbooks by default until privacy, size, and retention are decided.
- **Why required:** Optional forensic support; not required for financial truth.

## 5.16 Core cardinalities

```text
User 1 ── * Session
User 1 ── * Import Attempt / Audit Event / Follow-Up Activity
Customer 1 ── * Contact Versions (maximum 1 active)
Customer 1 ── * Invoice Identity
Snapshot Version 1 ── * Snapshot Invoice
Invoice Identity 1 ── * Snapshot Invoice
Snapshot Version 1 ── * Reconciliation Result
Follow-Up Activity 1 ── * Follow-Up Invoice Result
Invoice Identity 1 ── * Follow-Up Invoice Result
Invoice Identity 1 ── 0..1 current Follow-Up State
Application State 1 ── 1 Active Snapshot Version
```

---

# 6. Financial vs Operational Data Model

## 6.1 Referenced data

Operational records should reference stable identities:

- `user_id`;
- `customer_id` keyed by `fckdcust`;
- `invoice_identity_id` keyed by `fcnoinv`;
- `snapshot_version_id` representing the financial context seen;
- `contact_version_id` where available.

References preserve navigation and relational integrity but are insufficient alone when descriptive/current rows may change.

## 6.2 Point-in-time context copied into operational history

Follow-up history should preserve the minimum context necessary to understand the action later:

- Snapshot Date and snapshot version ID;
- `fcnoinv` and `fckdcust` as immutable identity strings;
- official outstanding as represented at activity time;
- Due Date where it shaped aging/collection context;
- customer display name shown at activity time;
- PIC name and phone shown/used at activity time;
- outcome, notes, Promise Date, Next Follow-Up;
- actor and activity timestamp.

This selective snapshot is justified because current customer names, contacts, balances, and due dates can change. It avoids copying every ERP field while preserving the meaning required by Section 15.

## 6.3 Mutation rule

New ERP snapshots only add immutable financial versions and update the active pointer. They never update old Follow-Up Activity context. Current operational projections may change, but append-only activities/corrections remain the source of operational history.

---

# 7. ERP XLSX Processing Strategy

## 7.1 Options

| Option | Advantages | Problems |
|---|---|---|
| A. Browser authoritative parsing | Immediate preview and low server upload work | Client is untrusted; validation can be bypassed; weak auditability; duplicates logic; current parser is incomplete. |
| B. Server authoritative parsing | One trusted implementation; consistent validation/audit; easiest to test and secure | Worker resource limits and library compatibility must be verified. |
| C. Hybrid | Browser can preflight/preview while server remains authoritative | Risk of duplicated logic and mismatched preview unless browser work is explicitly non-authoritative. |

## 7.2 Recommendation

Use **Option C with Option B as the authority**:

- browser checks extension, obvious size, and upload UX only;
- original workbook bytes are sent to an authenticated server endpoint;
- server parser adapter reads workbook without executing macros/scripts/external behavior;
- server performs canonical normalization, structural validation, business validation, fingerprinting, reconciliation, and preview creation;
- UI renders the server-produced preview;
- commit/confirmation references a server-owned candidate ID and immutable content fingerprint.

The browser may later offer a convenience preview, but it cannot determine acceptance or send trusted normalized rows.

## 7.3 Parser selection criteria

- compatible with the deployed Worker runtime;
- handles Excel 1900/1904 date systems explicitly;
- reads cached formula values without executing formulas/macros;
- supports shared/inline strings, numeric and string cells, multiple worksheets, and duplicate headers;
- bounded memory behavior for the verified ERP file profile;
- maintained and security-reviewable;
- deterministic under fixture tests.

Exact library selection is deferred to the data/platform compatibility task. The vendored custom JSZip parser should not remain authoritative.

---

# 8. Import Transaction Design

The required invariant is **zero candidate financial state becomes active** on fatal validation or processing failure. Rejected attempt audit may still be durable.

## 8.1 Proposed lifecycle

1. **Authenticate and authorize** `ERP_UPLOAD`.
2. **Create Import Attempt** with uploader, request ID, filename metadata, supplied Snapshot Date, and `RECEIVED`. This is audit metadata, not financial state.
3. **Parse server-side** into canonical typed rows. Parse failure marks the attempt `REJECTED`; active pointer is untouched.
4. **Run all structural/business validation** before activation. Collect fatal errors and warnings deterministically.
5. **Canonicalize and fingerprint** business content after duplicate/identity validation.
6. **Read active pointer and revision** and compare Snapshot Date/content:
   - older date → reject;
   - same date + same fingerprint → mark attempt `NO_OP` referencing existing snapshot;
   - same date + different fingerprint → stage `AWAITING_CONFIRMATION` Revised Snapshot;
   - newer valid date → continue.
7. **Build candidate snapshot** and candidate rows under a non-active candidate ID. Large files may be written in chunks because candidate rows are never queried as current state.
8. **Verify candidate completeness** using expected row count, totals where meaningful, unique constraints, and candidate status.
9. **Compute reconciliation** against the expected active snapshot. Results remain candidate-bound.
10. **Present preview/warnings** generated from server-owned candidate state.
11. **Confirm where required.** Revised Snapshot confirmation must be authenticated, authorized for both locked roles, audit-recorded, and bound to candidate fingerprint plus expected active revision.
12. **Final atomic activation transaction:**
    - re-read/lock or compare the active-pointer revision;
    - verify candidate status, completeness, Snapshot Date, and confirmation;
    - assign/finalize snapshot version;
    - transition candidate to accepted immutable state;
    - finalize reconciliation records;
    - switch explicit active pointer to the new snapshot;
    - increment active revision;
    - append acceptance/replacement audit event.
13. **Commit.** Only after this transaction do dashboard/aging/follow-up financial context observe the new snapshot.
14. **Failure behavior:** Roll back the final transaction. Mark the Import Attempt failed/rejected in a separate safe operation. Partial hidden candidate rows may be cleaned later but never become active.

## 8.2 Why staging can be chunked

“All or nothing” applies to active financial state. Candidate data may be persisted incrementally if every current-state query starts from the explicit active pointer and candidate rows cannot be mistaken for accepted data. This avoids relying on one enormous transaction while preserving the LOCKED invariant.

## 8.3 Database constraints supporting the invariant

- unique `(snapshot_id, fcnoinv)`;
- unique `(snapshot_date, version_number)`;
- unique or indexed `(snapshot_date, business_fingerprint)` for no-op detection;
- exactly one active pointer row;
- snapshot status transition checks in application plus constraints where supported;
- foreign keys from snapshot rows/reconciliation to their candidate/snapshot;
- compare-and-swap using `active_revision`;
- accepted snapshot rows immutable by repository policy.

---

# 9. Snapshot Versioning and Fingerprint

## 9.1 Versioning

- `snapshot_date`: business date selected by admin.
- `version_number`: starts at 1 for a date; increments only for an accepted Revised Snapshot.
- `business_fingerprint`: hash of canonical business content.
- `replaces_snapshot_id`: points to prior accepted same-date version when revised.
- `status`: candidate lifecycle versus accepted; status alone is not the active selector.
- `active_snapshot_id`: explicit pointer in application state.
- `active_revision`: monotonic concurrency token.

An explicit pointer is preferred over “latest date/upload” queries because it is atomic, inspectable, and able to distinguish accepted historical versions from current state.

## 9.2 Business-equivalent content

Canonical content should include values that can affect validation, financial display, reconciliation, or current descriptive context:

- `fcnoinv`;
- `fckdcust`;
- `fdtgl`;
- `fdjt`;
- `fnthrg`;
- `fnongkir`;
- `fnpisau`;
- `fndp`;
- `fntbyr`;
- `fnsaldo`;
- optional customer display name when supplied and displayed as current descriptive data.

Canonicalization rules:

- reject duplicate invoice keys before hashing;
- preserve identifiers as validated strings, including meaningful leading zeros;
- do not uppercase/case-fold identity unless the real ERP contract proves equivalence;
- trim only documented non-semantic surrounding whitespace;
- represent dates as ISO calendar dates `YYYY-MM-DD` without time zones;
- represent monetary values as canonical decimal strings, never binary float output;
- represent missing optional values consistently as `null`;
- sort rows deterministically by `fcnoinv`, then `fckdcust` as a tie-breaker only for canonical serialization;
- serialize fields in a fixed order and hash canonical UTF-8 bytes with SHA-256.

Excluded from the business fingerprint:

- workbook filename;
- upload/export timestamps;
- row order;
- worksheet styling/formatting;
- workbook metadata;
- irrelevant/unrecognized columns;
- file ZIP byte layout.

File-byte checksum may be retained separately for audit/security, but it is not the idempotency definition.

---

# 10. Monetary Representation

## 10.1 Finding

The repository contains integer-looking demo balances, but no representative ERP workbook proves actual scale, precision, separators, maximum magnitude, or whether formula components can contain fractions. JavaScript `Number` plus `Math.round()` is not acceptable.

**DATA PROFILE VERIFICATION REQUIRED — DP-001:** Verify source precision, maximum magnitude, currency convention, blank/null semantics, and numeric/string serialization using sanitized representative exports.

This is a data-profile unknown, not a Business OPEN.

## 10.2 Options

| Option | Assessment |
|---|---|
| Integer minor units | Best simplicity and database aggregation after fixed ERP scale and maximum magnitude are proven. Unsafe to assume scale now. |
| SQLite numeric/real | Binary floating behavior can lose exact source precision; not recommended for authoritative values. |
| Canonical decimal text only | Preserves source precision but complicates indexed totals and database aggregation. |
| Unscaled integer string + scale | Preserves arbitrary decimal precision and avoids JS number loss; arithmetic occurs through a decimal/BigInt domain type. |

## 10.3 Recommendation

Use a decimal-safe domain type from parser through persistence. Until DP-001 establishes a fixed safe scale, persist each amount as a canonical **unscaled integer string plus scale**, optionally retaining the normalized source decimal text for import audit. Do all validation, comparison, and aggregation through a decimal-safe library/domain abstraction—not JavaScript `Number`.

If DP-001 proves one fixed scale and all values fit signed 64-bit minor units, the implementation may simplify physical storage to integer minor units while retaining exact round-trip tests. Any conversion must reject unsupported precision rather than round.

---

# 11. Authentication & RBAC Technical Design

## 11.1 Authentication strategy

- Prefer standards-based company identity via OIDC/OAuth 2.0 if an organizational IdP exists.
- Use a provider adapter so the selected IdP does not leak into domain/application code.
- After callback, create a short-lived, opaque server-managed session using a `Secure`, `HttpOnly`, `SameSite` cookie.
- Store only session hash/identifier server-side; rotate on login and privilege change.
- Every AR/API route is deny-by-default and resolves an active User.
- Inactive user causes immediate session rejection/revocation and cannot create new business activity.
- Avoid building a custom password system unless no approved IdP is available and a separate security review authorizes it.
- Provider choice and session lifetime are technical decisions to finalize during the auth implementation task.

## 11.2 Capability model

Proposed capability names:

```text
ERP_UPLOAD
REVISED_SNAPSHOT_CONFIRM
CONTACT_EDIT
FOLLOW_UP_CORRECT
USER_ROLE_MANAGE
SUPERVISORY_OVERRIDE
OTHER_SENSITIVE_ACTION
```

LOCKED mapping:

| Capability | AR_ADMIN | AR_SUPERVISOR |
|---|---:|---:|
| `ERP_UPLOAD` | Allow | Allow |
| `REVISED_SNAPSHOT_CONFIRM` | Allow | Allow |
| `CONTACT_EDIT` | Deny | Allow |
| `FOLLOW_UP_CORRECT` | Allow | Allow |
| `USER_ROLE_MANAGE` | Deny | Allow |
| `SUPERVISORY_OVERRIDE` | Allow | Allow |
| `OTHER_SENSITIVE_ACTION` | Deny | Allow |

## 11.3 Enforcement design

- Define one version-controlled role-to-capability policy module.
- Server application use cases call `authorize(actor, capability, resourceContext)` before mutation.
- Transport middleware verifies authentication but does not contain business authorization logic.
- UI may hide/disable actions using the same policy projection, but server enforcement remains authoritative.
- Every sensitive allowed action emits a durable audit event with actor, capability, target, and result.
- Denied attempts produce a safe authorization error and a minimal security log; whether denied attempts become durable audit events is an operational logging decision.
- Do not infer supervisor-only behavior from capability names: `SUPERVISORY_OVERRIDE` is allowed for both roles as LOCKED.

---

# 12. Testing Architecture

## 12.1 Test pyramid

### Domain/unit tests

Recommended tool: **Vitest** because the repository already uses Vite and TypeScript is installed. Tests should be pure, deterministic, and avoid database/browser dependencies.

**Implemented foundation (CODEX-004):** Vitest now runs local Node-based `.js`/`.ts` tests, an infrastructure smoke suite verifies ESM execution and deterministic fake time, and `pnpm check` provides no-emit validation without typechecking the JavaScript prototype. Domain, database-integration, E2E, lint, and CI coverage remain future controlled work.

First automated contract coverage:

- AC-IMP-02 through AC-IMP-16 validation/date/identity/idempotency rules;
- AC-AGE-01 through AC-AGE-07;
- AC-FUP-09 through AC-FUP-21 scheduling/outcome/correction rules;
- AC-AUTH-04 through AC-AUTH-10 locked capability mapping;
- fingerprint canonicalization: row order, dates, decimals, optional values;
- reconciliation state classification.

### Persistence/integration tests

Use an isolated temporary SQLite/D1-compatible database with real generated migrations. Test repositories and transaction orchestration, not mocked SQL.

Critical coverage:

- AC-SNP-01 through AC-SNP-10;
- candidate rows never appear through active-snapshot queries;
- failed final activation preserves the old pointer;
- same-date no-op creates attempt audit but no duplicate snapshot effect;
- revised snapshot requires confirmation and preserves prior version;
- customer/invoice uniqueness and identity conflict;
- follow-up history survives activation and contact changes;
- optimistic concurrency rejects stale pointer/follow-up updates;
- correction preserves prior values;
- authorization is enforced server-side.

### E2E tests

Recommended later tool: **Playwright** against a disposable full-stack environment.

Critical journeys:

1. login → upload valid workbook → preview → accept → dashboard uses Snapshot Date;
2. rejected workbook → prior snapshot remains;
3. same-date identical → no-op;
4. same-date revised → explicit confirmation → prior version traceable;
5. customer/invoice drill-down and stale warning;
6. contact validation → manual WhatsApp draft → no automatic follow-up result;
7. record multi-invoice outcomes → scheduling → correction/history;
8. role matrix allow/deny behavior.

## 12.2 Database test strategy

- create a unique temporary database per test worker/suite;
- apply the same migration files used by the application;
- reset by dropping the disposable database/file, never production data;
- use deterministic clock and explicit Snapshot Dates;
- maintain small builders for users, customers, snapshots, and follow-ups;
- store representative sanitized `.xlsx` fixtures for 1900/1904 dates, numeric/string amounts, formulas/cached values, empty cells, duplicate headers, and multiple sheets;
- inject failure at defined activation steps to assert rollback/pointer invariants;
- add a platform-specific isolated D1 compatibility suite after the hosting capability spike;
- normal automated tests must not require production credentials or production D1 access.

## 12.3 CI later

CI is not implemented. CODEX-004 established only the local test/static-check workflow. A later task should run formatting/typecheck, domain tests, integration tests, build, and a small E2E smoke suite in CI. Production deployment must remain separate from test execution.

---

# 13. Migration / Existing Data Strategy

## 13.1 Classification

**Current data situation: UNKNOWN — TREAT AS POTENTIALLY VALUABLE DATA.**

Evidence:

- repository contains a hosting project ID and D1 binding;
- commits explicitly added D1 receivables and private contact import behavior;
- an ignored `.private` customer-contact file exists;
- no production database was accessed;
- no authoritative Snapshot Date exists in the prototype schema;
- no documentation proves the database is disposable.

Therefore destructive replacement is not authorized.

## 13.2 Recommended path

1. Obtain explicit authorization for a read-only environment/data inventory.
2. Export/backup each relevant non-production/production database using the platform-approved method.
3. Record row counts, statuses, key distributions, nulls, duplicate invoice/customer signals, and whether any records are business-valued.
4. Introduce additive **v2** entities rather than mutating prototype rows into false authoritative history.
5. Preserve legacy tables during migration and label them legacy/non-authoritative.
6. Map customers only when `customer_code` is demonstrably `fckdcust`; never derive identity from normalized names.
7. Do not manufacture Snapshot Dates from `imported_at`. Prototype batches lacking an owner-verified Snapshot Date cannot become authoritative accepted snapshots automatically.
8. Map contacts only after deterministic customer identity and the one-active-contact rule are verified; ambiguous/multiple contacts require supervised cleanup.
9. Run backfill in a controlled environment, produce reconciliation counts, and obtain approval for any records that cannot be mapped safely.
10. Cut application reads/writes to v2 only after automated migration verification.
11. Keep legacy tables and rollback path through an agreed retention window.
12. Drop/archive prototype tables only through a separately authorized destructive task after successful cutover.

## 13.3 Why not evolve tables in place

Current tables encode incorrect identities, no Snapshot Date/version, integer-rounded balances, and multiple contacts. In-place semantic conversion would make it difficult to distinguish proven ERP facts from inferred legacy values. Additive v2 tables reduce irreversible data corruption risk.

---

# 14. Security, Concurrency, Error Ownership & Observability

## 14.1 Security baseline

- authenticated internal access for every AR page/API;
- deny-by-default capability enforcement server-side;
- secure session cookies and CSRF/origin defenses for state-changing routes;
- workbook extension, content signature, compressed/uncompressed size, row, and processing limits;
- parser must not execute macros, scripts, formulas, or external links;
- secrets only through environment/platform bindings, never logs/source;
- technical logs exclude workbook rows, balances, phone numbers, session tokens, and credentials by default;
- phone/PIC data returned only to authenticated authorized UI contexts;
- generic user-facing errors; detailed correlation IDs for support;
- durable audit for imports, confirmations, corrections, contact edits, role changes, overrides, and other sensitive operations.

## 14.2 Concurrency baseline

| Scenario | Proposed control |
|---|---|
| Two simultaneous imports | Candidate IDs isolate work; final activation uses expected `active_revision` compare-and-swap. Loser re-evaluates against the new active snapshot. |
| Two same-date identical imports | Unique date/fingerprint detection; both attempts may be audited, only one business snapshot effect. |
| Revised confirmation during another activation | Confirmation token binds candidate fingerprint and expected active revision; stale confirmation receives conflict. |
| Two follow-up edits/corrections | Row/version token or expected latest revision; reject stale write with current activity context. |
| Stale browser WhatsApp action | Revalidate selected invoices, active snapshot revision, contact version, and outstanding state immediately before returning draft/deep-link context. |
| Contact edit concurrency | Unique one-active-contact invariant plus optimistic version; preserve old contact version. |

Use optimistic concurrency for normal internal use. Pessimistic/global locks are not justified unless the capability spike shows pointer compare-and-swap cannot be made atomic.

## 14.3 Error ownership

| Error class | Owner | API behavior | Audit/log behavior |
|---|---|---|---|
| Business validation | Domain import module | Structured rejection/warning with safe row/field references | Durable Import Attempt validation result. |
| Technical parsing/processing | Infrastructure/application | Generic safe failure plus correlation ID | Technical log; durable failed attempt without stack trace. |
| Database failure | Repository/application transaction | Fail operation; preserve active pointer | Technical error log; failed attempt/audit where safe. |
| Authentication failure | Auth middleware | 401 / redirect without data | Minimal security log; no sensitive details. |
| Authorization failure | Policy/application | 403 safe denial | Security log; durable audit for selected sensitive denial events if policy chooses. |
| Stale-context conflict | Application concurrency guard | 409 with refresh/retry instruction | Correlated technical/business event where sensitive action was attempted. |

## 14.4 Technical log versus business audit

**Technical logs** are diagnostic and may be ephemeral: request ID, route, duration, error class, platform signal, and sanitized stack/error correlation.

**Business audit events** are durable application data: actor, capability/action, target, business time/context, result, and relevant before/after summary. Audit events must not depend on server console retention and must not become a general dumping ground for secrets or full workbooks.

---

# 15. Deployment / Hosting Assessment

Current evidence shows Vite/Sites packaging, a Worker server artifact, bundled migrations, and one D1 binding. This topology is conceptually capable of hosting a modular monolith, but repository evidence alone does not prove all production requirements.

Before approving D1/Sites for the foundation, verify in an isolated environment:

1. atomic compare-and-swap or equivalent transaction for active pointer plus snapshot acceptance/audit;
2. uniqueness/foreign-key/check behavior actually enforced in the runtime;
3. request body, CPU, memory, statement, batch, and execution-duration limits against representative workbooks;
4. server-side XLSX library compatibility;
5. secure cookies, OIDC callback, and environment-secret support;
6. separate local/test/staging/production bindings;
7. backup/export, retention, recovery, and restore validation;
8. migration execution and rollback procedure;
9. local or isolated integration-test workflow;
10. technical logging and request correlation facilities.

If any hard platform limit prevents safe server-side parsing or activation, first evaluate bounded upload/object-storage/background alternatives within the same modular monolith. Database/framework replacement is a last resort and requires evidence from this verification.

---

# 16. Technical Decision Proposals

All proposals below have status **PROPOSED — PENDING ROOM 09 REVIEW**.

## TD-001 — Overall application architecture

- **Decision Area:** Deployment and architecture style.
- **Current State:** Static/Vite frontend plus one Worker and one D1 database.
- **Requirements:** Small internal MVP, atomic financial state, audit, authentication, maintainability.
- **Options Considered:** A) modular monolith; B) microservices; C) full-stack framework rewrite.
- **Recommended Option:** A — one deployable modular monolith with explicit internal modules.
- **Reason:** Meets all requirements with the least operational complexity.
- **Trade-offs:** Requires discipline around boundaries inside one repository/process.
- **Migration Impact:** Incremental extraction from current Worker/UI.
- **Risk:** Monolith can become tangled without dependency rules/tests.
- **Prerequisites:** TD-004 module boundaries and test foundation.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-002 — Existing stack retain/restructure/replace decision

- **Decision Area:** Current technology baseline.
- **Current State:** Vanilla JS, Vite, Worker, D1, Drizzle, custom XLSX parser.
- **Requirements:** Avoid unnecessary rewrite while satisfying LOCKED behavior.
- **Options Considered:** A) preserve as-is; B) incremental restructure; C) Next.js/PostgreSQL rewrite.
- **Recommended Option:** B — retain Vite/Worker/D1/Drizzle conditionally; restructure internals; replace custom parser; introduce TypeScript incrementally.
- **Reason:** Current runtime shape is adequate but current behavior/data model is not.
- **Trade-offs:** Temporary coexistence of prototype and v2 modules.
- **Migration Impact:** Medium, additive.
- **Risk:** Platform verification may require revisiting D1.
- **Prerequisites:** Capability/data-profile spike.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-003 — XLSX ingestion and authoritative parsing location

- **Decision Area:** File trust boundary.
- **Current State:** Custom browser parsing sends normalized JSON.
- **Requirements:** Authoritative validation, auditability, security, deterministic tests.
- **Options Considered:** A) browser; B) server; C) hybrid.
- **Recommended Option:** C, with server as sole authority and browser preflight only.
- **Reason:** Preserves UX while preventing client bypass and rule divergence.
- **Trade-offs:** Server resource use and parser compatibility must be measured.
- **Migration Impact:** Replace upload contract and parser adapter later.
- **Risk:** Worker limits for large files.
- **Prerequisites:** Sanitized workbook fixtures and platform spike.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-004 — Domain/business-rule organization

- **Decision Area:** Rule ownership.
- **Current State:** Rules scattered across UI and Worker.
- **Requirements:** One reusable implementation for validation, aging, reconciliation, scheduling, and policy.
- **Options Considered:** A) keep route/UI logic; B) pure domain modules plus application use cases; C) external rules engine.
- **Recommended Option:** B.
- **Reason:** Deterministic rules become unit-testable without unnecessary infrastructure.
- **Trade-offs:** Requires explicit types and dependency boundaries.
- **Migration Impact:** Extract/reimplement rules incrementally; do not port contradictory behavior.
- **Risk:** Accidental infrastructure imports into domain.
- **Prerequisites:** TypeScript/test foundation.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-005 — Persistence architecture

- **Decision Area:** Database access and schema ownership.
- **Current State:** Drizzle schema plus scattered raw SQL.
- **Requirements:** Constraints, migration repeatability, repository testability, audit/history.
- **Options Considered:** A) raw SQL everywhere; B) Drizzle repositories with reviewed SQL for atomic paths; C) replace ORM/database.
- **Recommended Option:** B.
- **Reason:** Uses existing investment and keeps transaction-critical SQL explicit.
- **Trade-offs:** Repository abstractions add code; raw SQL and schema types must remain aligned.
- **Migration Impact:** New v2 repository adapters and additive schema.
- **Risk:** Leaky abstractions or migration drift.
- **Prerequisites:** TD-014 data inventory and integration tests.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-006 — Snapshot versioning/active-state model

- **Decision Area:** Current financial state selection.
- **Current State:** Latest completed import by upload timestamp.
- **Requirements:** Snapshot Date, revisions, history, one active snapshot, concurrency.
- **Options Considered:** A) deterministic latest query; B) state flag on snapshots; C) explicit pointer with revision.
- **Recommended Option:** C — singleton explicit pointer plus immutable versioned snapshots.
- **Reason:** Small atomic update, observable invariant, and safe revised versions.
- **Trade-offs:** Pointer consistency must be protected transactionally.
- **Migration Impact:** New application-state and snapshot entities.
- **Risk:** Queries bypassing the pointer could expose candidates.
- **Prerequisites:** Central repositories and integration tests.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-007 — Atomic import transaction strategy

- **Decision Area:** All-or-nothing activation.
- **Current State:** Multiple batches and mutable customer writes.
- **Requirements:** Zero failed candidate state active; previous snapshot preserved.
- **Options Considered:** A) one huge transaction; B) hidden chunked staging plus atomic final switch; C) replace database.
- **Recommended Option:** B.
- **Reason:** Protects active financial state without requiring an unbounded transaction.
- **Trade-offs:** Failed candidate cleanup and strict query scoping are required.
- **Migration Impact:** Candidate lifecycle, pointer revision, and activation use case.
- **Risk:** Platform transaction capability must be proven.
- **Prerequisites:** D1 capability spike and failure-injection tests.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-008 — Business-content fingerprint/idempotency strategy

- **Decision Area:** Equivalent-content detection.
- **Current State:** None.
- **Requirements:** Same-date identical no-op; formatting/order differences ignored.
- **Options Considered:** A) raw file hash; B) canonical business-row SHA-256; C) database comparison only.
- **Recommended Option:** B, with separate optional raw-file checksum.
- **Reason:** Matches business equivalence and is deterministic/testable.
- **Trade-offs:** Canonicalization contract must be versioned and carefully tested.
- **Migration Impact:** Fingerprint and canonicalization module/columns.
- **Risk:** Incorrect normalization may create false no-op or false revision.
- **Prerequisites:** Data profile fixtures and decimal representation.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-009 — Monetary representation

- **Decision Area:** Exact ERP monetary storage/computation.
- **Current State:** JavaScript Number rounded to integer.
- **Requirements:** Preserve source precision; no convenience rounding.
- **Options Considered:** A) JS float/SQLite real; B) assumed integer minor units; C) decimal-safe unscaled string plus scale, with later simplification if proven.
- **Recommended Option:** C pending DP-001.
- **Reason:** Preserves unknown precision and magnitude without floating loss.
- **Trade-offs:** More application-side arithmetic and indexing complexity.
- **Migration Impact:** New amount type and physical representation.
- **Risk:** Real ERP format may expose additional scale/currency assumptions.
- **Prerequisites:** Sanitized ERP data profile.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-010 — Authentication strategy

- **Decision Area:** Individual internal identity.
- **Current State:** None.
- **Requirements:** No anonymous AR access, inactive-user handling, attribution.
- **Options Considered:** A) custom passwords; B) standards-based company OIDC with server session; C) platform-specific identity only.
- **Recommended Option:** B through a provider adapter; provider selection deferred until organizational/platform verification.
- **Reason:** Reduces credential-management risk and preserves portability.
- **Trade-offs:** Depends on IdP availability and callback/cookie support.
- **Migration Impact:** User/session entities and protected routing.
- **Risk:** No confirmed IdP/platform integration yet.
- **Prerequisites:** Identity-provider inventory and hosting capability test.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-011 — Authorization/RBAC architecture

- **Decision Area:** Permission enforcement.
- **Current State:** No authorization.
- **Requirements:** Exact LOCKED matrix including override allowed to both roles.
- **Options Considered:** A) scattered role checks; B) centralized capability policy; C) database-configurable policy.
- **Recommended Option:** B with version-controlled policy and server enforcement.
- **Reason:** Matrix is LOCKED and small; database-configurable permissions add accidental business mutability.
- **Trade-offs:** Policy changes require reviewed deployment, which is desirable for LOCKED rules.
- **Migration Impact:** Authorization service and capability checks in use cases.
- **Risk:** Missing a use-case check if enforcement is not deny-by-default.
- **Prerequisites:** Authentication actor context and policy unit tests.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-012 — Automated testing strategy

- **Decision Area:** Test foundation.
- **Current State:** CODEX-004 established Vitest, infrastructure smoke tests, and a local no-emit static check; domain, integration, E2E, and CI coverage do not yet exist.
- **Requirements:** Fast rule tests, database invariants, critical E2E.
- **Options Considered:** A) manual only; B) Vitest + integration DB + Playwright; C) E2E-heavy suite.
- **Recommended Option:** B with a unit-heavy pyramid.
- **Reason:** Fits Vite/TypeScript and isolates deterministic business rules.
- **Trade-offs:** Requires fixtures and environment setup.
- **Migration Impact:** New configs/scripts/tests; no runtime behavior initially.
- **Risk:** False confidence if D1-specific behavior is never tested.
- **Prerequisites:** Platform-specific integration lane.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-013 — Database integration-test strategy

- **Decision Area:** Persistence verification without production.
- **Current State:** No test database.
- **Requirements:** Repeatable migrations, rollback/failure, D1 compatibility.
- **Options Considered:** A) mocks; B) temporary SQLite only; C) temporary SQLite plus isolated platform D1 compatibility tests.
- **Recommended Option:** C.
- **Reason:** Fast local feedback plus protection against platform differences.
- **Trade-offs:** Two lanes and platform test credentials/environment.
- **Migration Impact:** Disposable DB harness and fixtures.
- **Risk:** Schema behavior can diverge if platform lane is skipped.
- **Prerequisites:** Confirm supported local/isolated D1 workflow.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-014 — Existing prototype migration/data-preservation strategy

- **Decision Area:** Legacy schema/data.
- **Current State:** Prototype tables may have hosted data; value is unknown.
- **Requirements:** No silent data loss or invented Snapshot Dates/identities.
- **Options Considered:** A) destructive rebuild; B) in-place semantic conversion; C) additive v2 schema with inventory/backfill/cutover.
- **Recommended Option:** C.
- **Reason:** Safest under unknown data value and incompatible current semantics.
- **Trade-offs:** Temporary duplicate structures and longer cleanup timeline.
- **Migration Impact:** Read-only inventory, backup, v2 migration, verified backfill, delayed retirement.
- **Risk:** Some legacy records may be unmappable without owner verification.
- **Prerequisites:** Authorized data inventory and backup.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-015 — Concurrency/stale-context strategy

- **Decision Area:** Multi-user correctness.
- **Current State:** Last-write behavior and browser-local state.
- **Requirements:** Concurrent imports/actions must not corrupt state or use stale financial/contact context.
- **Options Considered:** A) assume single user; B) global pessimistic lock; C) optimistic revisions plus final atomic checks.
- **Recommended Option:** C.
- **Reason:** Appropriate for low-volume internal use and prevents stale actions without unnecessary locking infrastructure.
- **Trade-offs:** Clients must handle 409 refresh/retry paths.
- **Migration Impact:** Revision columns/tokens and use-case checks.
- **Risk:** Platform SQL semantics must support atomic compare-and-swap.
- **Prerequisites:** TD-007 capability verification.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

## TD-016 — Audit versus technical logging strategy

- **Decision Area:** Operational evidence and diagnostics.
- **Current State:** Console errors and limited import status.
- **Requirements:** Durable business accountability without sensitive log leakage.
- **Options Considered:** A) console logs only; B) audit table only; C) durable business audit plus sanitized technical logs.
- **Recommended Option:** C.
- **Reason:** The two data types have different retention, audience, and integrity requirements.
- **Trade-offs:** Correlation and retention policies must be maintained.
- **Migration Impact:** Audit service/repository and structured logger.
- **Risk:** Duplicate or sensitive payloads if boundaries are unclear.
- **Prerequisites:** Data classification and audit event catalog.
- **Status:** PROPOSED — PENDING ROOM 09 REVIEW.

---

# 17. Technical Risks

## TECHNICAL RISK — TR-001

- **Risk:** D1/Sites capability may not support the proposed transaction, runtime, test, or recovery needs as assumed.
- **Evidence:** Repository has bindings/config but no capability tests or runbook.
- **Impact:** Atomic activation or safe operations could fail late in implementation.
- **Mitigation:** Dedicated isolated platform spike before persistence work.
- **When it must be resolved:** Before approving TD-005/TD-007 implementation.

## TECHNICAL RISK — TR-002

- **Risk:** Existing hosted/prototype data may be valuable and incompatible with the v2 model.
- **Evidence:** D1 project configuration, contact import commit, and private contact artifact; database not inspected.
- **Impact:** Destructive migration could lose operational data or create false financial history.
- **Mitigation:** Read-only inventory, backup, additive schema, explicit mapping/cutover.
- **When it must be resolved:** Before creating/running production migration.

## TECHNICAL RISK — TR-003

- **Risk:** Real ERP workbooks exceed parser/runtime assumptions.
- **Evidence:** Only small normalized demo JSON exists; no representative workbook fixture.
- **Impact:** Incorrect parsing, timeouts, memory failures, or rejected valid files.
- **Mitigation:** Sanitized representative profile and benchmark fixtures.
- **When it must be resolved:** Before selecting XLSX library and upload limits.

## TECHNICAL RISK — TR-004

- **Risk:** Monetary precision/magnitude loss.
- **Evidence:** Current code uses `Number` and `Math.round`; source precision unknown.
- **Impact:** Financial display/reconciliation diverges from ERP.
- **Mitigation:** Decimal-safe representation and DP-001 verification.
- **When it must be resolved:** Before target schema and import normalization.

## TECHNICAL RISK — TR-005

- **Risk:** Candidate data may leak into current queries.
- **Evidence:** Current architecture selects by batch status and lacks a pointer/repository boundary.
- **Impact:** Partial or unconfirmed financial state could appear active.
- **Mitigation:** Explicit pointer, repository query policy, constraints, and failure-injection tests.
- **When it must be resolved:** During persistence foundation.

## TECHNICAL RISK — TR-006

- **Risk:** Anonymous or under-authorized data access during incremental migration.
- **Evidence:** Current endpoints have no authentication or RBAC.
- **Impact:** Sensitive AR/contact disclosure or mutation.
- **Mitigation:** Implement authentication and deny-by-default authorization before exposing v2 operations; protect legacy endpoints during transition.
- **When it must be resolved:** Before any non-development use of new features.

## TECHNICAL RISK — TR-007

- **Risk:** Rule drift between UI, API, and tests.
- **Evidence:** Current aging/parsing rules are browser-owned.
- **Impact:** Contradictory results and acceptance failures.
- **Mitigation:** Pure shared domain modules and server-authoritative use cases.
- **When it must be resolved:** Before implementing core rules.

## TECHNICAL RISK — TR-008

- **Risk:** Fingerprint canonicalization creates false equivalence or false revision.
- **Evidence:** Business-equivalent hashing is unimplemented and real formatting variants are unknown.
- **Impact:** Duplicate effects or missed revised content.
- **Mitigation:** Version canonicalization, include all relevant fields, and fixture/property tests.
- **When it must be resolved:** Before same-date import implementation.

## TECHNICAL RISK — TR-009

- **Risk:** Concurrent activation or stale browser action produces incorrect outcome.
- **Evidence:** Current code has no revisions/locks and uses client state.
- **Impact:** Lost updates, wrong contact, or action against outdated financial data.
- **Mitigation:** Optimistic revisions, atomic pointer switch, final context revalidation.
- **When it must be resolved:** During snapshot and follow-up foundations.

## TECHNICAL RISK — TR-010

- **Risk:** Business audit and technical logs expose excessive financial/contact data.
- **Evidence:** Current code logs whole error objects and no data-classification policy exists.
- **Impact:** Sensitive-data leakage and unclear retention.
- **Mitigation:** Structured sanitized logger, explicit audit event schemas, and retention policy.
- **When it must be resolved:** Before production logging/audit rollout.

## TECHNICAL RISK — TR-011

- **Risk:** Failed/stale candidate rows accumulate indefinitely.
- **Evidence:** Staged-candidate design deliberately permits non-active partial data.
- **Impact:** Storage growth and operator confusion.
- **Mitigation:** Candidate status/expiry, safe cleanup job/manual operation, and retention metrics; cleanup never affects accepted history.
- **When it must be resolved:** Before import volume grows.

## TECHNICAL RISK — TR-012

- **Risk:** Proposed TypeScript/module transition stalls in a mixed architecture.
- **Evidence:** Existing browser/Worker code is monolithic JavaScript.
- **Impact:** Duplicate rules and prolonged maintenance complexity.
- **Mitigation:** Small vertical migrations with dependency rules; new business logic only in v2 modules; explicit legacy retirement plan.
- **When it must be resolved:** Throughout Phase 1–3 reviews.

---

# 18. Data Profile Unknowns

These are real-data/technical unknowns, not new Business OPEN items:

1. exact monetary scale, separators, maximum magnitude, negative formatting, and blank/null behavior;
2. representative row count, workbook size, compressed/uncompressed ratio, and number of sheets;
3. actual worksheet selection rule and header-row placement;
4. Excel 1900 versus 1904 date system usage;
5. dates represented as serials, strings, formulas, or mixed values;
6. formula cells versus cached values and whether required fields can be formulas;
7. duplicate/blank headers and merged-cell behavior;
8. `fcnoinv` formatting, leading zeros, casing, surrounding whitespace, and observed collisions;
9. `fckdcust` formatting, leading zeros, casing, and missing/display-name variants;
10. whether zero-outstanding rows are included consistently in complete exports;
11. presence/meaning of extra columns and customer display-name fields;
12. data indicating the required `01 May 2025 → Snapshot Date` export range;
13. multiple currency presence, if any, and whether ERP values are always one currency;
14. encoding/control characters and localized number/date formats;
15. maximum warning/error count that remains usable in preview;
16. whether raw workbook retention is operationally or legally required;
17. current hosted D1 row counts and whether existing contacts/imports are valuable.

Required evidence should be sanitized representative files plus an authorized read-only environment inventory. Production access is not required for normal automated tests.

---

# 19. Implementation Findings

**NONE.**

The repository reveals technical/data-profile unknowns but no missing business decision. The authoritative handoff and resolved AUTH-01 matrix determine required behavior.

---

# 20. Recommended Controlled Execution Sequence

These are proposals only and do not authorize execution.

## CODEX-004

- **Title:** Automated Test & Typecheck Foundation
- **Objective:** Add the smallest TypeScript/Vitest test harness, scripts, deterministic clock helpers, and repository test conventions without changing runtime behavior.
- **Dependencies:** CODEX-003 Room 09 review.
- **Files likely affected:** `package.json`, lockfile, test/typecheck config, `tests/` or equivalent, documentation.
- **Business behavior changed?:** NO.
- **Database mutation?:** NO.
- **Risk:** Low; dependency/tool compatibility.
- **Why this order:** Every later foundation change needs executable regression protection.

## CODEX-005

- **Title:** Platform Capability & Sanitized ERP Data-Profile Spike
- **Objective:** Verify D1/Sites transaction/concurrency/test/backup capabilities and profile representative sanitized `.xlsx` files, including DP-001 monetary precision.
- **Dependencies:** CODEX-004 test harness where useful; approved sanitized fixtures and isolated environment.
- **Files likely affected:** spike tests/scripts, fixtures, technical decision addendum, no production config change.
- **Business behavior changed?:** NO.
- **Database mutation?:** NO production mutation; disposable isolated test database may be used if explicitly authorized.
- **Risk:** Medium; evidence may invalidate conditional D1/parser recommendations.
- **Why this order:** Persistence/parser choices must be based on real capabilities and data shape.

## CODEX-006

- **Title:** Pure Domain Foundation
- **Objective:** Introduce TypeScript domain types and pure tested rules for identifiers, exact money, dates, import validation, aging, fingerprint canonicalization, scheduling, and capability mapping. Do not wire them into production routes yet.
- **Dependencies:** CODEX-004; CODEX-005 precision/date findings for affected types.
- **Files likely affected:** new domain modules and unit tests only.
- **Business behavior changed?:** NO runtime behavior; implements existing LOCKED rules in isolation.
- **Database mutation?:** NO.
- **Risk:** Medium; inaccurate data normalization if CODEX-005 is incomplete.
- **Why this order:** Persistence and API orchestration need stable domain contracts.

## CODEX-007

- **Title:** Prototype Data Inventory & Additive Migration Plan
- **Objective:** Perform authorized read-only inventory/backup planning, classify valuable data, and finalize explicit old-to-v2 mapping without running production migrations.
- **Dependencies:** CODEX-005 platform evidence; explicit data-access authorization.
- **Files likely affected:** migration plan/documentation; optional read-only inventory script.
- **Business behavior changed?:** NO.
- **Database mutation?:** NO.
- **Risk:** Medium due sensitive data handling.
- **Why this order:** Final v2 schema cannot safely ignore existing data.

## CODEX-008

- **Title:** Persistence v2 Schema & Integration-Test Foundation
- **Objective:** Define additive v2 Drizzle schema/migrations and repositories for identity, snapshots, active pointer, attempts, reconciliation, follow-up, and audit; validate only against disposable databases.
- **Dependencies:** CODEX-004–007; Room 09 approval of TD-005–TD-009 and TD-014.
- **Files likely affected:** `db/`, migration files, repositories, integration tests, documentation.
- **Business behavior changed?:** NO user-facing behavior until wired.
- **Database mutation?:** YES in disposable test databases; NO production mutation.
- **Risk:** High; schema and transaction invariants.
- **Why this order:** Schema follows proven domain types, platform capabilities, and migration evidence.

## CODEX-009

- **Title:** Authentication & Session Foundation
- **Objective:** Implement individual internal authentication, User/session lifecycle, inactive-user enforcement, and protected server routes using the approved provider.
- **Dependencies:** CODEX-005 provider/platform evidence; CODEX-008 User/session persistence.
- **Files likely affected:** server/application/auth modules, UI login flow, schema migration if not included, tests/config/docs.
- **Business behavior changed?:** YES — anonymous access becomes prohibited as already LOCKED.
- **Database mutation?:** YES in test/staging; production only under separately authorized migration/deployment.
- **Risk:** High; security and provider integration.
- **Why this order:** RBAC/audit and sensitive use cases require an authenticated actor.

## CODEX-010

- **Title:** Central Capability Authorization Foundation
- **Objective:** Implement and test the LOCKED AUTH-01 capability matrix with deny-by-default server enforcement and UI policy projection.
- **Dependencies:** CODEX-006 capability policy; CODEX-009 actor identity.
- **Files likely affected:** policy/application/transport modules, tests, limited UI permission affordances.
- **Business behavior changed?:** YES — LOCKED permission matrix becomes enforced.
- **Database mutation?:** NO beyond existing User role assignment model.
- **Risk:** High; accidental over-permission.
- **Why this order:** Sensitive foundation/use cases must not be introduced before central authorization exists.

## CODEX-011

- **Title:** Durable Business Audit Foundation
- **Objective:** Implement typed append-only audit events and sanitized technical logging/correlation for auth, authorization, contacts, imports, confirmations, corrections, and overrides.
- **Dependencies:** CODEX-008 persistence; CODEX-009 identity; CODEX-010 capabilities.
- **Files likely affected:** audit/logging modules, repositories, tests, configuration/docs.
- **Business behavior changed?:** NO primary workflow behavior; adds required accountability.
- **Database mutation?:** YES in test/staging; production only through authorized migration.
- **Risk:** Medium; sensitive-data overcollection.
- **Why this order:** Import and follow-up implementations need audit primitives from the start.

## CODEX-012

- **Title:** Phase 1 Foundation Integration Gate
- **Objective:** Verify architecture boundaries, auth/RBAC, audit, migrations, concurrency primitives, and isolated test workflow against Section 19.1 before authorizing ERP Import implementation.
- **Dependencies:** CODEX-004–011.
- **Files likely affected:** integration tests and foundation documentation; fixes limited to approved foundation defects.
- **Business behavior changed?:** NO new behavior.
- **Database mutation?:** Disposable test databases only.
- **Risk:** Medium; may expose platform/schema redesign needs.
- **Why this order:** Prevents Phase 2 from building on an unverified foundation.

---

# 21. Review Gate

Room 09 should explicitly review:

1. incremental modular-monolith direction;
2. conditional retention of D1/Sites;
3. server-authoritative XLSX parsing;
4. additive v2 data model and non-destructive migration posture;
5. explicit active-snapshot pointer and staged activation;
6. decimal-safe monetary strategy pending DP-001;
7. OIDC/server-session direction;
8. capability-based enforcement of the LOCKED matrix;
9. test and controlled-task sequence.

Approval of this proposal does not by itself authorize any CODEX-004+ task.
