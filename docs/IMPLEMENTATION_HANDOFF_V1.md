# Pantau Piutang — Implementation Handoff v1 — AUTHORITATIVE LOCKED

**Document Status:** LOCKED IMPLEMENTATION CONTRACT
**Source:** Room 01–08 latest LOCKED decisions
**Purpose:** Authoritative input for Codex implementation
**Remaining Business OPEN:** None
**Latest Business Decision:** `AUTH-01 — RESOLVED / LOCKED` by project owner on 2026-09-25
**Supersedes:** Prototype behavior, stale repository documentation, earlier proposed rules, and earlier rules explicitly revised by later LOCKED decisions.

---

# DOCUMENT AUTHORITY

Dokumen ini adalah **authoritative business and implementation-behavior contract** untuk Pantau Piutang.

Codex/engineering boleh menentukan **HOW** secara teknis selama tidak mengubah behavior yang ditetapkan dokumen ini.

Source-of-truth requirement precedence:

1. **Dokumen ini — Implementation Handoff v1 AUTHORITATIVE LOCKED**
2. Latest LOCKED decisions Room 01–08 apabila dibutuhkan untuk tracing keputusan
3. Repository documentation yang telah direkonsiliasi terhadap dokumen ini
4. Existing prototype/source code

Existing prototype, repository code, demo data, UI lama, atau behavior yang sudah terimplementasi **bukan source of truth requirement**.

Apabila existing code bertentangan dengan dokumen ini:

> existing code yang harus direkonsiliasi terhadap handoff, bukan handoff yang diubah agar mengikuti prototype.

Status yang digunakan:

- **LOCKED** — keputusan final yang wajib dipenuhi implementation.
- **OPEN** — keputusan bisnis belum tersedia.
- **ASSUMPTION** — asumsi yang diterima sementara tetapi belum menjadi fakta permanen.
- **RISK** — risiko yang harus diketahui implementation/operation.
- **TECHNICAL OPEN** — engineering boleh menentukan HOW selama business behavior tidak berubah.
- **PROPOSED** — solusi yang pernah direkomendasikan tetapi tidak menjadi mandatory business requirement.

---

# SECTION 1 — PROJECT OBJECTIVE, SCOPE, ACTORS & SOURCE-OF-TRUTH

## 1.1 Project Objective

### LOCKED

**Pantau Piutang** adalah internal web untuk membantu tim Account Receivable melakukan monitoring dan follow-up piutang secara lebih terstruktur berdasarkan data ERP.

Pantau Piutang berfungsi sebagai:

> **AR monitoring and operational decision-support tool.**

Pantau Piutang bukan:

- financial system of record;
- ERP replacement;
- autonomous collection agent;
- payment verification engine.

Primary business flow:

`ERP export → upload → validation → reconciliation/snapshot → aging → dashboard → customer/invoice monitoring → follow-up → WhatsApp shortcut → admin manual communication → admin records result/history`

Sistem membantu admin memahami kondisi AR dan mengelola aktivitas follow-up.

Keputusan collection dan komunikasi tetap dilakukan manusia.

---

## 1.2 MVP Scope

### LOCKED

MVP mencakup:

- file-based ERP AR import;
- validation terhadap file dan dataset;
- candidate snapshot;
- reconciliation terhadap previous accepted snapshot;
- import preview/confirmation;
- accepted ERP snapshot;
- active snapshot;
- AR aging;
- dashboard;
- customer monitoring;
- invoice monitoring;
- follow-up queue;
- operational follow-up activity;
- next follow-up scheduling;
- Promise to Pay tracking;
- customer collection contact management;
- WhatsApp shortcut;
- manual message review/edit/send oleh admin;
- follow-up history;
- import/audit history;
- authenticated internal access;
- individual admin accountability.

ERP integration MVP menggunakan:

> **export file → upload**

bukan real-time ERP API integration.

ERP exporter dan Pantau Piutang uploader tidak harus orang yang sama.

---

## 1.3 Explicit Out-of-Scope

### LOCKED

MVP tidak mencakup:

- WhatsApp automatic messaging;
- WhatsApp automatic send;
- AI customer chatbot;
- AI-generated autonomous customer reply;
- AI yang membalas customer;
- autonomous collection agent;
- automatic payment verification;
- automatic ERP financial write-back;
- real-time ERP synchronization;
- customer portal;
- PO management;
- Sales Order management;
- menggantikan ERP;
- mengubah financial truth ERP dari Pantau Piutang.

Engineering tidak boleh memasukkan capability tersebut hanya karena secara teknis mudah dilakukan.

---

## 1.4 Actors

### LOCKED — AR Admin

AR Admin adalah actor operasional utama.

Aktivitas dapat mencakup:

- login;
- upload ERP file;
- review import;
- monitoring dashboard;
- customer/invoice review;
- follow-up;
- WhatsApp shortcut;
- manual communication;
- record result;
- manage collection contact sesuai authorization.

---

### LOCKED — AR Supervisor

Role `AR_SUPERVISOR` ada dalam role model.

Permission detail dibanding `AR_ADMIN` telah di-LOCKED melalui `AUTH-01`.

Lihat Section 14.5.

---

### LOCKED — Finance / ERP User

Finance/ERP User dapat menghasilkan ERP export.

Actor ini tidak wajib menjadi user Pantau Piutang.

---

### LOCKED — Customer / Collection Contact

Customer bukan authenticated user Pantau Piutang.

Customer:

- tidak login;
- tidak mempunyai portal;
- tidak mengubah data Pantau Piutang;
- tidak menerima pesan otomatis dari sistem.

Interaksi dilakukan oleh admin melalui WhatsApp.

---

## 1.5 Source-of-Truth Boundary

### LOCKED — ERP Financial Source of Truth

ERP authoritative untuk financial state, termasuk:

- invoice;
- invoice date;
- due date;
- outstanding;
- payment status;
- nilai transaksi;
- financial fields lainnya.

Pantau Piutang tidak boleh mengarang, memperbaiki, atau mengubah financial truth secara sepihak.

---

### LOCKED — Pantau Piutang Operational Source of Truth

Pantau Piutang authoritative untuk operational monitoring state yang dibuat melalui Pantau Piutang, seperti:

- follow-up history;
- outcome follow-up;
- notes;
- Promise Date;
- Next Follow-Up;
- collection contact master;
- performed_by;
- operational audit trail.

---

## 1.6 Derived Data

### LOCKED

Pantau Piutang boleh menghasilkan derived monitoring information seperti:

- aging days;
- aging bucket;
- overdue state;
- dashboard aggregation;
- follow-up due state.

Derived monitoring data tidak menjadikan Pantau Piutang financial source of truth.

---

# SECTION 2 — END-TO-END BUSINESS PROCESS

## 2.1 Canonical Process

### LOCKED

Canonical flow:

`ERP`

→ ERP AR export

→ Admin receives/selects file

→ Upload

→ Candidate Import

→ File/structure validation

→ Row/business validation

→ Reconciliation against previous accepted snapshot

→ Preview

→ Confirmation where required

→ Atomic commit

→ Accepted Snapshot

→ Active Snapshot

→ Aging

→ Dashboard

→ Customer/Invoice Monitoring

→ Follow-Up Queue

→ Admin selects customer/invoice(s)

→ Latest-context revalidation

→ WhatsApp contact resolution

→ WhatsApp shortcut

→ Admin reviews recipient/message

→ Admin manually edits/sends

→ Admin returns to Pantau Piutang

→ Admin records result per invoice

→ Operational history / next follow-up

→ Future ERP export

→ New reconciliation cycle.

---

## 2.2 Core End-to-End Invariants

### LOCKED — INV-01

Rejected import must not affect active financial data.

---

### LOCKED — INV-02

Import is all-or-nothing.

No partial import.

---

### LOCKED — INV-03

Current monitoring uses one consistent accepted active snapshot.

---

### LOCKED — INV-04

Missing invoice is not automatically paid.

---

### LOCKED — INV-05

Operational history survives ERP re-import.

---

### LOCKED — INV-06

Historical follow-up context must not be rewritten using latest data.

---

### LOCKED — INV-07

Aging uses Snapshot Date.

It does not move continuously using current system date.

---

### LOCKED — INV-08

WhatsApp shortcut/click does not mean message was sent.

---

### LOCKED — INV-09

Message sent does not mean:

- customer received;
- customer responded;
- customer agreed;
- customer paid.

---

### LOCKED — INV-10

Follow-up activity must not mutate financial state.

---

### LOCKED — INV-11

Customer without a valid WhatsApp number remains visible in AR monitoring.

---

### LOCKED — INV-12

Human admin remains collection decision/action owner.

---

# SECTION 3 — FUNCTIONAL MODULES

### LOCKED

Pantau Piutang MVP contains these logical functional modules:

1. ERP Import
2. Import Validation
3. Snapshot & Reconciliation
4. Aging Engine
5. Dashboard
6. Customer & Invoice Monitoring
7. Follow-Up Management
8. WhatsApp Shortcut
9. Operational History / Audit
10. Authentication & Access Control

These are logical capability boundaries.

They do **not** require:

- ten microservices;
- ten databases;
- ten separate applications.

Technical decomposition is TECHNICAL OPEN.

---

## 3.1 ERP Import Module

Must support:

- `.xlsx` upload;
- candidate import;
- Snapshot Date context;
- import status;
- preview;
- confirmation;
- accepted/rejected result;
- import audit.

---

## 3.2 Import Validation Module

Must support:

- structural validation;
- required columns;
- required values;
- data type/date validation;
- duplicate detection;
- chronological validation;
- financial sanity validation;
- fatal vs warning result.

---

## 3.3 Snapshot & Reconciliation Module

Must support:

- accepted snapshots;
- active snapshot;
- historical snapshot preservation;
- reconciliation;
- idempotency;
- same-date revision;
- atomic activation;
- missing invoices;
- reopened invoices.

---

## 3.4 Aging Engine

Must support:

- Snapshot Date-based aging;
- Not Yet Due;
- Due Today;
- overdue buckets;
- stale snapshot behavior;
- consistent result across UI.

---

## 3.5 Dashboard

Must support:

- AR overview;
- outstanding;
- overdue;
- aging;
- customer prioritization;
- invoice drill-down;
- freshness status;
- follow-up visibility.

---

## 3.6 Customer & Invoice Monitoring

Must support:

- customer-level monitoring;
- invoice-level monitoring;
- deterministic customer identity;
- current financial context;
- historical operational context.

---

## 3.7 Follow-Up Management

Must support:

- per-invoice tracking;
- follow-up due state;
- multi-invoice communication;
- per-invoice outcome;
- notes;
- Promise Date;
- Next Follow-Up;
- duplicate warning;
- correction;
- follow-up history.

---

## 3.8 WhatsApp Shortcut

Must support:

- customer/invoice context;
- active collection contact;
- number validation;
- context preview;
- latest-state validation;
- editable draft;
- manual Send.

---

## 3.9 Operational History / Audit

Must preserve:

- import activity;
- follow-up activity;
- contact context;
- performed_by;
- correction trace;
- historical state.

---

## 3.10 Authentication & Access Control

Must support:

- authenticated access;
- individual identity;
- role mechanism;
- authorization capability;
- activity attribution.

Exact permission matrix is LOCKED in Section 14.5.

---

# SECTION 4 — ERP INPUT / DATA CONTRACT

## 4.1 Supported Format

### LOCKED

MVP supported input:

> `.xlsx`

Unsupported/unreadable/corrupt workbook:

> IMPORT REJECTED.

Workbook is treated as data.

System must not rely on executing:

- macros;
- embedded scripts;
- external workbook executable behavior.

---

## 4.2 Snapshot Semantics

### LOCKED

`Snapshot Date` means:

> tanggal kondisi ERP yang direpresentasikan file.

Snapshot Date is conceptually the ERP filter end date / tanggal data ERP.

Example:

Data ERP: 17 Sep 2026
Exported: 18 Sep 2026
Uploaded: 18 Sep 2026

Then:

`Snapshot Date = 17 Sep 2026`

Snapshot Date is **not**:

- file modification date;
- export timestamp;
- upload timestamp;
- import timestamp;
- current server date.

Upload/export timestamps may still be retained for audit.

---

## 4.3 Snapshot Date Input

### LOCKED

Admin must explicitly provide/select:

> **Data ERP per tanggal / Snapshot Date**

during import.

Filename must not silently become the authoritative Snapshot Date.

---

## 4.4 Export Baseline

### LOCKED

Baseline export period:

> **01 May 2025**

Normal expected ERP export range:

`01 May 2025 → Snapshot Date`

The ERP export is expected to represent the complete relevant outstanding snapshot for the baseline-to-snapshot period.

---

## 4.5 Required ERP Fields

### LOCKED

Required fields:

| ERP FieldSemantic |                                         |
| ----------------- | --------------------------------------- |
| `fcnoinv`         | Invoice identifier / reconciliation key |
| `fckdcust`        | Canonical ERP customer identifier       |
| `fdtgl`           | Invoice Date                            |
| `fdjt`            | Due Date                                |
| `fnthrg`          | Transaction amount component            |
| `fnongkir`        | Freight component                       |
| `fnpisau`         | Additional transaction component        |
| `fndp`            | Down-payment component                  |
| `fntbyr`          | Payment component                       |
| `fnsaldo`         | Official ERP outstanding                |

Missing required column:

> FATAL → ENTIRE IMPORT REJECTED.

---

## 4.6 Optional Display Data

Customer name such as `fcnmcust` may be used for display where available.

### LOCKED

Customer name is **not** canonical customer identity.

Canonical customer identity:

`fckdcust`.

---

## 4.7 Official Outstanding

### LOCKED

`fnsaldo` is the authoritative outstanding value imported from ERP.

Monitoring eligibility:

`fnsaldo > 0`

means active outstanding.

`fnsaldo = 0`

means not active outstanding.

`fnsaldo < 0`

is invalid for Pantau Piutang import and causes rejection.

---

## 4.8 Formula Check

### LOCKED

Validation formula:

`fnthrg + fnongkir + fnpisau - fndp - fntbyr = fnsaldo`

If formula does not reconcile:

> WARNING.

Pantau Piutang must **not** replace `fnsaldo` with its own calculated value.

---

## 4.9 Invoice Key

### LOCKED

`fcnoinv` is the invoice reconciliation key for MVP.

### ASSUMPTION / RISK

Global uniqueness of `fcnoinv` across every possible historical ERP period is not proven as an absolute ERP guarantee.

For current MVP, it is treated as the business invoice key.

If a real collision inconsistent with this assumption is found:

> create `IMPLEMENTATION FINDING — IF-XXX`.

---

# SECTION 5 — CORE DATA ENTITIES

These entities define business concepts, not mandatory physical database tables.

## 5.1 User

Represents an identifiable Pantau Piutang user.

Business attributes include:

- user identity;
- role;
- active/inactive state.

---

## 5.2 Customer

### LOCKED

Canonical customer key:

`fckdcust`

Names are display attributes, not identity.

---

## 5.3 Collection Contact

### LOCKED

Operational AR contact associated deterministically with `fckdcust`.

MVP rule:

> one ERP customer has one active WhatsApp collection contact.

Historical contact information may be preserved for audit.

---

## 5.4 Invoice

### LOCKED

Logical invoice identified for reconciliation using `fcnoinv`.

Invoice financial attributes are snapshot-derived ERP facts.

---

## 5.5 Import Batch

Represents one upload/import attempt.

Must support traceability for:

- uploader;
- timestamp;
- Snapshot Date;
- validation result;
- import result;
- content identity/fingerprint;
- rejection reason where applicable.

---

## 5.6 ERP Snapshot

Represents an accepted ERP financial state as of one Snapshot Date.

One accepted snapshot is designated current active snapshot.

---

## 5.7 Snapshot Invoice

Represents an invoice's ERP state within one snapshot.

Historical snapshot values must remain historical.

---

## 5.8 Reconciliation Result

Represents changes detected between accepted states.

Current supported business semantics are defined in Section 8.

---

## 5.9 Follow-Up Activity

Represents one operational collection communication/action.

Follow-Up Activity is not a financial transaction.

---

## 5.10 Follow-Up Invoice Result

One communication may involve multiple invoices.

Outcome still remains traceable per selected invoice.

---

## 5.11 Audit Event

Represents business-critical traceability events such as:

- import;
- replacement confirmation;
- follow-up;
- correction;
- relevant contact change;
- authorization-relevant activity.

---

# SECTION 6 — CORE BUSINESS RULES

### LOCKED — BR-01

ERP remains financial source of truth.

### LOCKED — BR-02

Pantau Piutang does not write financial truth back into ERP.

### LOCKED — BR-03

Only accepted snapshot data may become active financial monitoring data.

### LOCKED — BR-04

Rejected imports cannot modify active snapshot.

### LOCKED — BR-05

No partial import.

### LOCKED — BR-06

Missing invoice is not automatically paid.

### LOCKED — BR-07

Follow-up history survives re-import.

### LOCKED — BR-08

Historical operational context is not rewritten by latest ERP values.

### LOCKED — BR-09

Aging uses Snapshot Date.

### LOCKED — BR-10

Follow-up does not modify financial state.

### LOCKED — BR-11

WhatsApp opening/sending is separate from Pantau Piutang follow-up completion.

### LOCKED — BR-12

Invalid/missing WhatsApp contact does not remove an AR item from monitoring.

### LOCKED — BR-13

`fckdcust` is canonical customer identity.

### LOCKED — BR-14

No fuzzy identity matching for financial/customer reconciliation.

### LOCKED — BR-15

Admin remains final human collection decision maker.

---

# SECTION 7 — IMPORT & VALIDATION RULES

## 7.1 Validation Severity

Three relevant outcomes:

### FATAL

Entire import rejected.

### WARNING

Import may continue but anomaly must be visible.

### CONFIRMATION

User must explicitly acknowledge/confirm before proceeding.

---

## 7.2 File Read Failure

### LOCKED

If `.xlsx` cannot be safely/readably processed:

> IMPORT REJECTED.

Active snapshot unchanged.

---

## 7.3 Required Columns

### LOCKED

Any missing required field defined in Section 4:

> ENTIRE IMPORT REJECTED.

No partial processing into active data.

---

## 7.4 Empty Dataset

### LOCKED — DF-IMP-03

A file containing valid required headers but:

`0 invoice rows`

is invalid.

Result:

> IMPORT REJECTED.

It must **not** be interpreted as:

> all invoices paid.

Previous active snapshot remains active.

---

## 7.5 Required Row Values

### LOCKED

Candidate row must have valid values for business-critical required fields.

Fatal examples include:

- blank/invalid `fcnoinv`;
- blank/invalid `fckdcust`;
- missing/non-numeric `fnsaldo`;
- invalid/missing `fdtgl`;
- invalid/missing `fdjt`.

System must not silently manufacture substitute values.

---

## 7.6 Duplicate `fcnoinv`

### LOCKED

If duplicate `fcnoinv` appears in the same candidate dataset:

> FATAL.

Entire import rejected.

System must not:

- silently keep first;
- keep last;
- aggregate duplicate rows;
- guess intended invoice.

---

## 7.7 Customer Identity Conflict

### LOCKED

If an invoice matching an existing `fcnoinv` maps to a conflicting `fckdcust`:

> Customer Identity Conflict → HARD REJECT.

Entire import rejected.

System must not:

- fuzzy-match customer;
- auto-transfer invoice;
- choose one customer automatically.

This rule supersedes earlier interpretations of `CUSTOMER_CHANGED` as a normal reconciliation transition.

---

## 7.8 Negative Outstanding

### LOCKED

If:

`fnsaldo < 0`

candidate import is invalid.

Result:

> ENTIRE IMPORT REJECTED.

Pantau Piutang does not reinterpret negative balance.

---

## 7.9 Zero Outstanding

### LOCKED

`fnsaldo = 0`

is a valid financial state where provided by ERP.

It is not active outstanding.

---

## 7.10 Due Date Earlier Than Invoice Date

### LOCKED — HARD REJECT

If any row contains:

`fdjt < fdtgl`

then:

- validation fails;
- entire import is rejected;
- no partial commit;
- previous latest valid snapshot stays active;
- no automatic date correction.

Pantau Piutang must not:

- replace Due Date with Invoice Date;
- apply default term;
- continue aging from the invalid date;
- drop only the bad row.

Locked user-facing message:

> **“Import ditolak: ditemukan Due Date yang lebih awal dari Invoice Date. Periksa kembali data pada ERP/export. Tidak ada data yang berubah.”**

This supersedes the old warning-only rule.

---

## 7.11 Future Invoice Date

### LOCKED

If:

`fdtgl > Snapshot Date`

candidate contains an invoice from the future relative to represented ERP state.

Result:

> ENTIRE IMPORT REJECTED.

No automatic correction.

---

## 7.12 Future Due Date

### LOCKED

If:

`fdjt > Snapshot Date`

the row is valid.

It becomes:

> Not Yet Due.

---

## 7.13 Formula Validation

### LOCKED — WARNING ONLY

Formula:

`fnthrg + fnongkir + fnpisau - fndp - fntbyr`

is compared to:

`fnsaldo`.

Mismatch produces:

> WARNING.

Import is not automatically rejected solely due to this formula mismatch.

`fnsaldo` remains official ERP outstanding.

---

## 7.14 Wrong Export Range

### LOCKED — HIGH-RISK CONFIRMATION

Expected export baseline:

`01 May 2025 → Snapshot Date`

The application may not always be able to prove from workbook content that the ERP range was selected correctly.

Therefore wrong-range risk is controlled by:

- clear import instruction;
- warning/context;
- explicit admin confirmation where required.

System must not fabricate missing historical range.

---

## 7.15 No Partial Commit

### LOCKED

If any fatal validation condition exists:

> entire candidate rejected.

Example:

100 rows
99 valid
1 fatal

Result:

> 0 rows become active from that candidate.

---

## 7.16 Backdated Snapshot

### LOCKED

If:

`Candidate Snapshot Date < latest accepted Snapshot Date`

result:

> REJECT.

Historical snapshots may be retained, but an older candidate must not replace current active financial state.

---

# SECTION 8 — SNAPSHOT LIFECYCLE & RECONCILIATION

## 8.1 Lifecycle

### LOCKED

Standard lifecycle:

`Upload`

→ Candidate Import

→ Parse

→ Structural Validation

→ Row/Business Validation

→ Reconciliation

→ Preview

→ Admin Confirmation where required

→ Atomic Commit

→ Accepted Snapshot

→ Active Snapshot.

Candidate data is not active financial data before commit.

---

## 8.2 Accepted Snapshot

### LOCKED

Only fully validated and successfully committed snapshot may become accepted.

---

## 8.3 Active Snapshot

### LOCKED

One current accepted snapshot is the active financial state for:

- dashboard;
- aging;
- customer monitoring;
- invoice monitoring;
- follow-up financial context.

---

## 8.4 Atomic Activation

### LOCKED

Activation must be atomic.

If processing fails before successful commit:

> active snapshot remains previous valid snapshot.

No mixed financial state is allowed.

---

## 8.5 Snapshot Preservation

### LOCKED

Previous accepted snapshots must not be destructively overwritten such that historical audit/version tracing becomes impossible.

---

## 8.6 Same Snapshot Date + Identical Business Content

### LOCKED

If Snapshot Date is the same and business content is identical:

> IDEMPOTENT / NO-OP.

Must not create:

- duplicate financial state;
- duplicate reconciliation effects;
- duplicate operational history;
- duplicated missing/reopened transitions.

Implementation may use technical fingerprint/hash to detect this.

Fingerprint mechanism is TECHNICAL OPEN.

---

## 8.7 Same Snapshot Date + Different Content

### LOCKED

This is:

> **Revised Snapshot**

The system must not silently overwrite accepted data.

Flow:

Same Snapshot Date

- content differs

→ detect revised candidate

→ show material change/context

→ require explicit replacement/confirmation by an authorized user

→ run required validation/reconciliation

→ atomic activation only after success.

If confirmation is not provided:

> active snapshot remains unchanged.

Old accepted version must remain traceable for audit/version history.

`SNP-01 / E2E-01` is therefore RESOLVED.

---

## 8.8 Reconciliation — FINANCIAL_CHANGED

### LOCKED

Trigger:

same invoice remains present but relevant ERP financial values change.

Example:

previous `fnsaldo = 10m`
latest `fnsaldo = 5m`

Result:

`FINANCIAL_CHANGED`

Current monitoring follows latest accepted ERP financial state.

Historical operational records retain historical context.

---

## 8.8A Reconciliation — INVOICE_DATE_CHANGED

### LOCKED / RESOLVED — IF-016-001

Trigger:

same exact `fcnoinv` and same exact `fckdcust` remain present, but ERP Invoice Date (`fdtgl`) changes.

Result:

`INVOICE_DATE_CHANGED`

The finding preserves both canonical DateOnly values:

- `previousInvoiceDate`;
- `currentInvoiceDate`.

The candidate is not rejected solely because Invoice Date changed. Candidate validation remains mandatory, including `fdjt >= fdtgl` and `fdtgl <= Snapshot Date`.

This finding describes only a changed ERP Invoice Date for the same canonical invoice/customer. It does not mean Pantau Piutang corrected, replaced, recreated, or invalidated the invoice.

If the same `fcnoinv` has a different `fckdcust`, the existing Customer Identity Conflict hard-reject rule still applies and no `INVOICE_DATE_CHANGED` finding is produced.

---

## 8.9 Reconciliation — DUE_DATE_CHANGED

### LOCKED

Trigger:

same invoice/customer remains but ERP Due Date changes.

Result:

`DUE_DATE_CHANGED`

Current aging recalculates using latest accepted ERP Due Date.

Historical follow-up remains tied to prior context.

Pantau Piutang does not independently determine which Due Date is “correct”.

ERP remains financial source.

---

## 8.10 `CUSTOMER_CHANGED` — SUPERSEDED INTERPRETATION

### SUPERSEDED / NOT AN ACTIVE NORMAL RECONCILIATION PATH

An earlier design interpretation treated:

same `fcnoinv`

- different `fckdcust`

as `CUSTOMER_CHANGED`.

Latest LOCKED rule supersedes that interpretation.

Current authoritative behavior:

> **Customer Identity Conflict → HARD REJECT entire import.**

Therefore Codex must **not** implement automatic customer reassignment for the same invoice.

If only customer display name changes while `fckdcust` remains the same:

- customer identity remains the same;
- latest name may be displayed as current descriptive data;
- historical operational context must not be rewritten.

---

## 8.11 Reconciliation — NO_LONGER_OUTSTANDING

### LOCKED

Where ERP explicitly represents the invoice with:

`fnsaldo = 0`

after previously being outstanding:

result:

`NO_LONGER_OUTSTANDING`.

Invoice exits active collection monitoring.

Operational history remains.

This is based on ERP state, not Pantau Piutang payment inference.

---

## 8.12 Reconciliation — OUTSTANDING_REOPENED

### LOCKED

If an invoice that previously ceased being outstanding later appears with:

`fnsaldo > 0`

result:

`OUTSTANDING_REOPENED`.

Invoice re-enters active monitoring.

Historical follow-up remains attached to its history.

---

## 8.13 Reconciliation — MISSING_FROM_IMPORT

### LOCKED

Trigger:

invoice existed in previous accepted snapshot with:

`fnsaldo > 0`

but is absent from the latest complete candidate export.

Result:

`MISSING_FROM_IMPORT`

Important:

> `MISSING_FROM_IMPORT ≠ PAID`

Behavior:

- exclude from latest active Total Outstanding;
- exclude from current aging;
- remove from active follow-up collection queue;
- place into Pending Reconciliation / verification;
- preserve previous financial/history context;
- do not automatically mark paid.

Admin verification occurs against ERP/Daftar Pembayaran using appropriate identifiers such as:

- Customer ID;
- Invoice Number.

User-facing action wording:

> **“Konfirmasi sudah lunas di ERP”**

not:

> “Set Paid”.

The confirmation records an operational verification; it must not rewrite imported ERP financial facts.

---

# SECTION 9 — AR AGING

## 9.1 Aging Formula

### LOCKED

`aging_days = Snapshot Date - Due Date`

Aging is evaluated against represented ERP state.

Not against continuously advancing current date.

---

## 9.2 Buckets

### LOCKED

Current buckets:

1. **Not Yet Due**
2. **Due Today**
3. **1–30 Days Overdue**
4. **31–60 Days Overdue**
5. **61–90 Days Overdue**
6. **>90 Days Overdue**

---

## 9.3 Classification

### Not Yet Due

`Snapshot Date < Due Date`

### Due Today

`Snapshot Date = Due Date`

### Overdue

`Snapshot Date > Due Date`

---

## 9.4 Eligibility

### LOCKED

Only current active snapshot invoices with:

`fnsaldo > 0`

participate in current active AR aging.

`MISSING_FROM_IMPORT` is excluded from current active aging.

---

## 9.5 Default Invoice Sort

### LOCKED

Overdue invoice default sort:

> **Oldest Overdue Days DESC**

Most overdue invoices appear first.

---

## 9.6 Stale Snapshot

### LOCKED

Snapshot becomes STALE when:

> more than 1 operational day passes without a new accepted snapshot.

Operational workdays:

> Monday–Saturday.

Sunday is skipped.

MVP does not model national holidays/cuti bersama as a separate workday calendar.

---

## 9.7 Stale Behavior

### LOCKED

Stale snapshot does not hard-block application.

System must:

- keep last valid active snapshot available;
- display clear STALE warning;
- show Snapshot Date;
- continue showing data as of that Snapshot Date.

System must **not**:

- advance aging automatically using today's date;
- imply stale snapshot is current ERP truth.

---

# SECTION 10 — DASHBOARD & CUSTOMER/INVOICE MONITORING

## 10.1 Dashboard Purpose

### LOCKED

Dashboard provides:

> visibility and decision support.

It does not autonomously decide that a customer must be contacted.

---

## 10.2 Required AR Areas

### LOCKED

Dashboard must provide visibility for:

- Total Outstanding;
- Not Yet Due;
- Overdue;
- Aging distribution.

---

## 10.3 Customer-Level Monitoring

### LOCKED

Customer monitoring must provide enough information to understand:

- customer identity;
- current outstanding;
- overdue amount;
- aging composition;
- oldest overdue;
- invoice composition/count;
- relevant follow-up context/history.

---

## 10.4 Customer Priority

### LOCKED

Customer priority combines AR severity and nominal exposure.

Current locked ordering:

1. **Total Overdue — DESC**
2. **Oldest Overdue — DESC**

This is decision support.

It must not be presented as an autonomous or AI-driven collection instruction.

No hidden AI scoring may silently override this behavior.

---

## 10.5 Invoice Visibility

### LOCKED

Customer aggregation must not hide critical invoices.

User must be able to drill down:

`Dashboard → Customer → Invoice`

and view individual invoice condition.

---

## 10.6 Invoice-Level Monitoring

Must display current financial context from active snapshot, including relevant:

- invoice identity;
- customer;
- invoice date;
- due date;
- outstanding;
- aging;
- follow-up state/history.

---

## 10.7 Current vs Operational Data

### LOCKED

Current financial fields come from active accepted ERP snapshot.

Operational follow-up fields come from Pantau Piutang.

UI must not present operational claims as ERP financial truth.

---

## 10.8 Follow-Up Visibility

### LOCKED

System must distinguish relevant invoices/customers that:

- have never been followed up;
- have follow-up history;
- have a future Next Follow-Up;
- are currently Due for Follow-Up.

---

## 10.9 Freshness

### LOCKED

Dashboard must make visible:

- current Snapshot Date;
- Fresh / STALE status.

STALE must produce visible warning.

---

# SECTION 11 — FOLLOW-UP MANAGEMENT

## 11.1 Tracking Unit

### LOCKED

Operational follow-up tracking is:

> **per invoice**

Customer acts as communication parent/context.

---

## 11.2 Customer as Communication Parent

### LOCKED

A customer may have several invoices.

Admin may communicate about several invoices in one conversation.

Therefore:

- one follow-up activity may link to multiple selected invoices;
- each invoice must remain traceable;
- outcome may differ by invoice.

---

## 11.3 Queue

### LOCKED

Main follow-up queue is focused on:

> overdue invoices.

However:

> overdue does not automatically mean contact immediately.

An overdue invoice is **Due for Follow-Up** when, for example:

- it has never been followed up; or
- its Next Follow-Up date is due/reached/past.

An overdue invoice with future Next Follow-Up:

- remains financially overdue;
- is not yet operationally Due for Follow-Up.

Financial aging and follow-up scheduling are separate concepts.

---

## 11.4 Not-Yet-Due Invoice Context

### LOCKED

When contacting a customer for overdue invoices, admin may include other not-yet-due invoices as informational context.

Primary collection focus remains overdue invoices.

---

## 11.5 Initiating Follow-Up

Before WhatsApp is opened:

- customer/invoice context must be current;
- latest active snapshot must be checked;
- contact must resolve to correct customer;
- duplicate/recent activity context must be visible.

---

## 11.6 Follow-Up Completion

### LOCKED

`WA clicked`

is not:

`follow-up completed`.

`WA opened`

is not:

`follow-up completed`.

Follow-up is operationally recorded only after admin returns and saves the actual result.

---

## 11.7 Locked Outcome Set

### LOCKED

Each followed invoice must have an outcome.

Supported business outcome semantics:

### `NO_RESPONSE` — Tidak Ada Respons

No customer response.

---

### `NO_CLEAR_RESPONSE` — Menunggu Konfirmasi

Customer interaction did not produce a clear commitment/date.

This is also used when a supposed Promise to Pay does not contain a clear Promise Date.

---

### `PROMISE_TO_PAY` — Janji Bayar

Customer explicitly provides a payment commitment with a clear Promise Date.

Promise Date is mandatory.

---

### `CLAIMED_PAID` — Mengaku Sudah Bayar

Customer states payment has been made.

This is operational information only.

It does not change ERP outstanding.

---

### `DISPUTE_ISSUE` — Ada Kendala

Customer raises an issue, dispute, process problem, document issue, or similar collection obstacle.

Notes are mandatory.

---

### `OTHER` — Lainnya

For meaningful follow-up results not covered above.

Notes are mandatory.

---

## 11.8 Notes

### LOCKED

Notes:

- allowed for all outcomes;
- mandatory for `DISPUTE_ISSUE`;
- mandatory for `OTHER`.

Notes must not be interpreted as financial truth.

---

## 11.9 Multi-Invoice Outcome

### LOCKED

One communication may include:

`INV-A + INV-B + INV-C`

but result remains representable per invoice.

Example:

- INV-A → PROMISE_TO_PAY
- INV-B → DISPUTE_ISSUE
- INV-C → NO_CLEAR_RESPONSE

System must not force a single customer-level outcome when invoice outcomes differ.

---

## 11.10 Apply Same Result

### LOCKED

Admin may apply the same result to multiple selected invoices when the actual communication outcome is the same.

Per-invoice override must remain possible.

---

## 11.11 Duplicate Follow-Up Prevention

### LOCKED

System must surface duplicate/recent follow-up context using information such as:

- latest follow-up date;
- result;
- Next Follow-Up;
- recent activity;
- relevant concurrent activity.

Control is:

> soft warning.

Not a permanent hard lock.

If admin continues legitimately:

> new activity must still receive its own audit trail.

---

## 11.11A Same-Business-Date Warning Definition

### RESOLVED / LOCKED

Source:

> Explicit project-owner decision, 2026-10-01 (`IF-022-001`).

Recent follow-up means an effective follow-up already exists for the same exact invoice on the same explicit Business Date.

```text
same invoice
+ same Business Date
→ RECENT_FOLLOW_UP_WARNING
```

This is a soft warning requiring explicit proceed, not deduplication, a hard block, a rolling-hour window, or a database uniqueness guarantee. A confirmed second customer interaction creates a separate append-only activity and normal audit trail.

Correction lineage is resolved using effective-history semantics. A correction is not itself a second customer communication, while its corrected effective result is the warning context for the original communication.

Business Date must be persisted and compared directly. `activity_at`, `created_at`, audit timestamp, server time, and elapsed-hour calculations must not substitute for it.

The canonical persistence fact is one nullable DateOnly `business_date` on the follow-up activity. Every new normal communication must persist its explicit trusted Business Date atomically with its invoice results and audit. Pre-migration activities remain valid with `business_date = NULL`; no timestamp backfill or inference is allowed, and such legacy-null history cannot prove a same-Business-Date warning.

A correction is not a new communication date. It inherits the root communication's Business Date, including `NULL` for a legacy lineage. Conflicting Business Dates inside one correction lineage are an operational integrity error and must fail closed.

---

## 11.12 Late Follow-Up

### LOCKED

If scheduled Next Follow-Up is already past:

> show Late Follow-Up / overdue follow-up indication.

System does not silently move the scheduled date forward to hide lateness.

---

## 11.13 Follow-Up Correction

### LOCKED

Correction is allowed.

Correction must not destructively erase historical accountability.

Traceability must allow reconstruction of:

- previous value;
- corrected value;
- correcting user;
- correction time;
- reason/context.

---

## 11.14 Invoice Disappearance

### LOCKED

If invoice becomes:

`MISSING_FROM_IMPORT`

then:

- remove it from active collection queue;
- do not mark paid automatically;
- preserve history;
- route it into Pending Reconciliation / ERP verification.

---

# SECTION 12 — PTP & FOLLOW-UP SCHEDULING

## 12.1 Operational Workday

### LOCKED

Follow-up workday calendar:

> Monday–Saturday.

Sunday is skipped.

---

## 12.2 No Response

### LOCKED

`NO_RESPONSE`

→ Next Follow-Up = next operational day.

Examples:

Friday → Saturday

Saturday → Monday

---

## 12.3 No Clear Response / Menunggu Konfirmasi

### LOCKED

`NO_CLEAR_RESPONSE`

→ Next Follow-Up = next operational day.

If customer says they may pay but gives no clear date:

> do not record PROMISE_TO_PAY.

Use:

> Menunggu Konfirmasi / NO_CLEAR_RESPONSE.

---

## 12.4 Promise to Pay

### LOCKED

`PROMISE_TO_PAY` requires:

> Promise Date.

No clear Promise Date:

> PROMISE_TO_PAY is not valid.

---

## 12.5 PTP Next Follow-Up

### LOCKED

For Promise to Pay:

`Next Follow-Up = Promise Date`

---

## 12.6 Promise Date Status

### LOCKED

On the Promise Date itself:

> **“Janji Bayar Hari Ini”**

This is not yet a missed promise.

---

## 12.7 PTP Date Passed

### LOCKED

If:

- Promise Date has passed; and
- latest ERP state still shows the invoice outstanding;

then show operational attention such as:

> **PTP Date Passed — Outstanding Remains**

and the invoice becomes due for further follow-up.

Pantau Piutang does not independently conclude payment failed before checking ERP state.

---

## 12.8 Claimed Paid

### LOCKED

`CLAIMED_PAID`

→ operational state:

> Needs Verification.

It must not:

- set outstanding to zero;
- mark ERP payment status;
- remove financial balance by itself.

Admin verifies via ERP/payment records.

An operational **Next Check Date** may be set by admin for the verification workflow.

### RESOLVED / LOCKED — IF-021-001

Customer follow-up scheduling and ERP verification scheduling are separate operational dimensions:

```text
dueForFollowUp ≠ verificationDue
```

While the active ERP snapshot still shows `fnsaldo > 0`, an effective `CLAIMED_PAID` result means:

- financial state remains outstanding;
- `needsVerification = true`;
- it does not automatically become due for customer follow-up;
- no Next Check Date means ERP verification is due immediately and is not late;
- a future Next Check Date means verification is not yet due;
- a Next Check Date equal to the current business date means verification is due and not late;
- a passed Next Check Date means verification is due and late, with the persisted date unchanged.

The Needs Verification worklist is separate from the Customer Follow-Up Queue. No automatic Next Check Date or payment conclusion is created.

When a newer ERP snapshot subsequently shows:

`fnsaldo = 0`

the invoice exits active collection.

If newer ERP snapshot still shows:

`fnsaldo > 0`

the item requires attention again.

If invoice disappears:

> follow MISSING_FROM_IMPORT reconciliation, not automatic paid inference.

---

## 12.9 Issue / Dispute

### LOCKED

`DISPUTE_ISSUE`

requires:

- notes;
- admin-selected Next Follow-Up where continued action is needed.

---

## 12.10 Other

### LOCKED

`OTHER`

requires:

- notes;
- Next Follow-Up where action remains pending.

---

## 12.11 Scheduling Does Not Change Aging

### LOCKED

Follow-up date and invoice aging are separate.

A future Next Follow-Up does not make an overdue invoice financially non-overdue.

---

# SECTION 13 — WHATSAPP SHORTCUT

## 13.1 Shortcut Level

### LOCKED

Shortcut is available from:

- customer context;
- invoice context.

---

## 13.2 Contact Source

### LOCKED

WhatsApp number comes from:

> curated Monitoring AR / Collection Contact Master.

It is not automatically taken from every available customer phone number in ERP.

---

## 13.3 Contact Model

### LOCKED

MVP:

> **1 ERP Customer = 1 active collection PIC / WhatsApp number.**

PIC/number can be edited.

---

## 13.4 Identity Binding

### LOCKED

Contact is deterministically associated with:

`fckdcust`.

System must not fuzzy-match contacts using customer-name similarity.

---

## 13.5 ERP Re-import

### LOCKED

ERP import must not overwrite Collection Contact Master.

Operational contact data remains Pantau Piutang-owned operational data.

---

## 13.6 Historical Contact Context

### LOCKED

If PIC/number changes later, historical follow-up must still be understandable in its original context.

Latest contact change must not rewrite past activity meaning.

---

## 13.7 Invalid / Missing Number

### LOCKED

If WhatsApp number is:

- empty;
- malformed;
- unusable according to application validation;

system must:

- warn admin;
- not open shortcut using an invalid number.

Customer/invoice remains visible in AR monitoring.

---

## 13.7A Indonesia Phone Normalization

### RESOLVED / LOCKED

Source:

> Explicit project-owner decision, 2026-10-01 (`IF-023-001`).

Default country for an unqualified local mobile number is Indonesia.

Canonical WhatsApp target is international digits only:

```text
08...  → 628...
+62... → 628...
62...  → 628...
```

The domestic trunk prefix `0`, leading `+`, spaces, hyphens, parentheses, and supported cosmetic separators are not part of the canonical target. Non-Indonesian numbers require explicit international country digits, with or without a leading `+`; the application must not infer another country from local-looking data.

Normalization proves syntax only. It does not prove phone ownership, existence, WhatsApp registration, or message reachability.

---

## 13.7B Active Contact Phone Validity

### RESOLVED / LOCKED

Source:

> Explicit project-owner decision, 2026-10-01 (`IF-023-002`).

A missing or invalid phone must not be saved as a new active Collection Contact. Invalid replacement fails before any mutation, so the previous active contact remains active and no contact-change audit is created.

Zero active contacts remains valid. Existing historical or legacy invalid contact data must not be auto-deleted, auto-corrected, or bulk-normalized. If such invalid data is active, it remains readable but WhatsApp shortcut eligibility is false until an authorized replacement or separately authorized deactivation occurs.

---

## 13.8 Context Preview

### LOCKED

Before opening WhatsApp, admin must have sufficient visible context to reduce wrong-customer/tab errors, including relevant:

- customer;
- contact/PIC;
- invoice(s);
- current outstanding context.

---

## 13.9 Latest-State Revalidation

### LOCKED

Before shortcut is executed, system must revalidate context against latest active snapshot.

Example:

Admin opened INV-001 at Rp100m.

A new accepted snapshot changes it to zero.

The stale page must not continue as if Rp100m were still current.

System must refresh/block outdated action appropriately.

---

## 13.10 Draft Message

### LOCKED

System may provide a prefilled draft/template based on selected context.

Admin remains responsible for:

- reading;
- editing;
- reviewing recipient;
- final wording;
- pressing Send.

Exact copywriting/template text is not a financial business rule and may be configurable.

---

## 13.11 No Automatic Messaging

### LOCKED

Pantau Piutang must not:

- auto-send WhatsApp;
- auto-reply;
- send in background;
- infer success from shortcut click;
- act as AI customer chatbot.

---

## 13.12 Shortcut and History

### LOCKED

Opening WhatsApp does not create a completed follow-up result.

Result/history is created from admin's explicit follow-up record after communication.

---

# SECTION 14 — AUTHENTICATION & ACCESS CONTROL

## 14.1 Authentication

### LOCKED

Pantau Piutang is internal and requires authenticated access.

Anonymous/public access to customer AR data is not allowed.

---

## 14.2 Individual Identity

### LOCKED

Users must be individually identifiable.

Generic shared-account accountability such as:

`performed_by = Admin`

for everyone is insufficient.

---

## 14.3 Roles

### LOCKED

Role model includes at least:

- `AR_ADMIN`
- `AR_SUPERVISOR`

---

## 14.4 Activity Attribution

### LOCKED

Business-critical operational events must be attributable to an individual user.

---

## 14.5 AUTH-01 Permission Matrix

### RESOLVED / LOCKED

Source:

> Explicit project-owner decision, 2026-09-25.

`Keduanya` means both `AR_ADMIN` and `AR_SUPERVISOR`.

| Capability | `AR_ADMIN` | `AR_SUPERVISOR` |
|---|---:|---:|
| ERP import/upload | Allowed | Allowed |
| Confirm same-date Revised Snapshot replacement | Allowed | Allowed |
| Edit Collection Contact / PIC | Not allowed | Allowed |
| Record follow-up results | Allowed | Allowed |
| Correct follow-up records | Allowed | Allowed |
| Manage users and roles | Not allowed | Allowed |
| Perform supervisory override | Allowed | Allowed |
| Other privileged/sensitive operations not listed above | Not allowed | Allowed |

Implementation must enforce this matrix and retain individual accountability/auditability for business-critical actions.

Any future capability not clearly covered by this matrix that could change business behavior must follow the Implementation Finding Protocol rather than being assigned silently.

---

# SECTION 15 — OPERATIONAL HISTORY & AUDIT

## 15.1 History Persistence

### LOCKED

Operational follow-up history must survive ERP re-import.

---

## 15.2 Historical Financial Context

### LOCKED

Follow-up history must retain enough context to understand what the admin saw at activity time.

Example:

17 Sep:

Outstanding = Rp50m
PIC = Budi

18 Sep:

Outstanding = Rp20m
PIC = Sinta

History from 17 Sep must not be rewritten to show Rp20m/Sinta as though that was the original activity context.

---

## 15.3 Follow-Up Audit

### LOCKED

Follow-up activity must retain appropriate traceability for:

- user/performed_by;
- activity timestamp;
- customer;
- invoice(s);
- relevant snapshot context;
- result;
- notes;
- Promise Date / Next Follow-Up where relevant;
- correction history.

---

## 15.4 Import Audit

### LOCKED

Import audit must be able to trace:

- uploader;
- upload/import timestamp;
- Snapshot Date;
- Accepted/Rejected;
- validation/rejection reason;
- content identity/fingerprint;
- same-date revision/replacement confirmation where relevant.

---

## 15.5 Contact Audit

### LOCKED

Contact changes must not make old follow-up history ambiguous.

Historical PIC/number context must remain reconstructable.

---

## 15.6 Correction Audit

### LOCKED

Correcting an operational result must preserve previous meaning/history.

Destructive history deletion is not acceptable as normal correction behavior.

---

# SECTION 16 — ERROR & FAILURE BEHAVIOR

## 16.1 Fail-Safe Principle

### LOCKED

Import/system failure must fail safely.

It must not generate partially updated financial monitoring state.

---

## 16.2 Upload/Parse Error

User sees actionable failure/rejection.

Result:

- candidate rejected;
- previous active snapshot remains active;
- existing operational history remains unchanged.

---

## 16.3 Validation Failure

Result:

> IMPORT REJECTED.

No partial activation.

Error should identify the reason sufficiently for admin to fix/check ERP/export.

---

## 16.4 Processing Failure Before Commit

If:

validation passes

but reconciliation/processing/commit fails

then:

> NO ACTIVATION.

Previous accepted snapshot remains current.

---

## 16.5 Empty Dataset

Result:

> reject.

Do not infer all invoices paid.

---

## 16.6 Backdated Snapshot

Result:

> reject.

Previous active snapshot remains.

---

## 16.7 Same-Date Revised Snapshot

System must request explicit replacement/confirmation.

Without confirmation:

> no active-state change.

---

## 16.8 Stale Snapshot

STALE is not an import failure.

System continues showing last accepted snapshot with visible warning.

---

## 16.9 Missing Contact

Only WhatsApp action is blocked.

Financial/customer monitoring remains available.

---

## 16.10 WhatsApp Opened Without Result

System must not fabricate a completed follow-up.

A pending/unfinished reminder state may be presented.

---

## 16.11 Error Disclosure

### LOCKED SECURITY PRINCIPLE

User-facing errors must not expose sensitive technical internals such as:

- stack trace;
- credentials;
- database secrets;
- infrastructure secrets.

---

# SECTION 17 — NON-FUNCTIONAL REQUIREMENTS

## 17.1 Data Integrity

### LOCKED

System must maintain:

- atomic snapshot activation;
- no partial import;
- deterministic identity;
- historical preservation;
- idempotency;
- safe reconciliation.

---

## 17.2 Reliability

### LOCKED BUSINESS REQUIREMENT

Import failure must not destroy the last valid monitoring state.

---

## 17.3 Auditability

### LOCKED

Critical business activity must be traceable to:

- who;
- what;
- when;
- business context.

---

## 17.4 Security

### LOCKED

Because Pantau Piutang contains sensitive AR information including:

- customer data;
- invoice data;
- outstanding;
- payment-related context;
- phone numbers;
- collection history;

system requires authenticated/authorized internal access.

---

## 17.5 Usability

### LOCKED BUSINESS REQUIREMENT

Important business warnings must be clear and visible, including:

- rejected import;
- stale snapshot;
- missing invoice;
- revised same-date snapshot;
- invalid contact;
- duplicate/recent follow-up;
- late follow-up.

---

## 17.6 Maintainability

### PROPOSED

Business rules should be separated into maintainable domain/module boundaries rather than scattered across UI code.

This is an architecture recommendation, not a user-facing business rule.

---

## 17.7 Performance Targets

### TECHNICAL OPEN

Not business-locked:

- maximum workbook size;
- maximum invoice count;
- target response times;
- import processing SLA.

Engineering should benchmark realistic ERP exports rather than inventing business thresholds.

---

## 17.8 Backup & Recovery

### TECHNICAL OPEN

Must be determined before production deployment, including:

- backup mechanism;
- retention;
- recovery procedure;
- restore validation.

Exact policy is not yet a LOCKED business decision.

---

# SECTION 18 — ACCEPTANCE CRITERIA

These acceptance criteria are part of the implementation contract and should be converted into automated/manual tests where appropriate.

## 18.1 Import / Validation

### AC-IMP-01

Given a valid `.xlsx` containing all required fields and valid rows, when admin imports it, then system can process it as a Candidate Import.

### AC-IMP-02

Given any required column is missing, when validation runs, then the entire import is rejected and active snapshot is unchanged.

### AC-IMP-03

Given required headers exist but dataset contains zero invoice rows, then entire import is rejected and active snapshot remains unchanged.

### AC-IMP-04

Given duplicate `fcnoinv` exists within one file, then entire import is rejected.

### AC-IMP-05

Given required row identifier/value is invalid or missing, then candidate is rejected according to fatal validation rules.

### AC-IMP-06

Given any row has `fnsaldo < 0`, then entire import is rejected.

### AC-IMP-07

Given any row has `fdjt < fdtgl`, then entire import is rejected using the locked user-facing error message and no data changes.

### AC-IMP-08

Given any row has `fdtgl > Snapshot Date`, then entire import is rejected.

### AC-IMP-09

Given Due Date is later than Snapshot Date but otherwise valid, invoice is accepted and classified Not Yet Due.

### AC-IMP-10

Given financial formula result differs from `fnsaldo`, then warning is shown and `fnsaldo` remains official outstanding.

### AC-IMP-11

Given fatal validation error occurs in one row among many valid rows, zero candidate rows become active.

### AC-IMP-12

Given candidate Snapshot Date is older than current accepted Snapshot Date, then candidate is rejected.

### AC-IMP-13

Given same Snapshot Date and identical business content, then processing is idempotent/no-op without duplicate business effects.

### AC-IMP-14

Given same Snapshot Date but different business content, then system detects Revised Snapshot and requires explicit replacement confirmation.

### AC-IMP-15

Given Revised Snapshot replacement is not confirmed, active snapshot remains unchanged.

### AC-IMP-16

Given same `fcnoinv` maps to conflicting `fckdcust`, then entire import is rejected as Customer Identity Conflict.

---

## 18.2 Snapshot / Reconciliation

### AC-SNP-01

Only a fully processed accepted snapshot can become active.

### AC-SNP-02

Dashboard, aging, monitoring, and follow-up current financial context all use the same active snapshot.

### AC-SNP-03

A processing failure before commit leaves previous snapshot active.

### AC-SNP-04

Previous accepted snapshots remain traceable after new activation.

### AC-SNP-05

Financial changes generate current state based on latest accepted ERP values while old operational context remains historical.

### AC-SNP-06

Due Date change recalculates current aging without rewriting previous follow-up context.

### AC-SNP-07

Explicit transition from positive `fnsaldo` to zero removes invoice from active collection monitoring.

### AC-SNP-08

A previously closed/non-outstanding invoice returning with `fnsaldo > 0` returns to active monitoring while preserving old history.

### AC-SNP-09

A previously outstanding invoice missing from latest complete export is not marked paid automatically.

### AC-SNP-10

`MISSING_FROM_IMPORT` is excluded from current outstanding/aging/active queue and placed in reconciliation/verification flow.

---

## 18.3 Aging

### AC-AGE-01

For every accepted invoice, aging uses `Snapshot Date - Due Date`.

### AC-AGE-02

If Snapshot Date is before Due Date, invoice is Not Yet Due.

### AC-AGE-03

If Snapshot Date equals Due Date, invoice is Due Today.

### AC-AGE-04

Overdue days fall into the locked 1–30 / 31–60 / 61–90 / >90 buckets correctly.

### AC-AGE-05

Invoice default overdue sorting is Oldest Overdue Days DESC.

### AC-AGE-06

When snapshot becomes stale, aging remains based on stored Snapshot Date rather than current date.

### AC-AGE-07

Dashboard, customer view, and invoice detail produce the same aging result for the same active invoice.

---

## 18.4 Dashboard / Monitoring

### AC-DSH-01

Dashboard Total Outstanding uses active accepted snapshot data only.

### AC-DSH-02

Dashboard distinguishes Not Yet Due and Overdue.

### AC-DSH-03

Dashboard shows aging distribution using locked buckets.

### AC-DSH-04

Customer monitoring exposes outstanding, overdue, oldest overdue, invoice composition, and relevant follow-up context.

### AC-DSH-05

Customer priority follows Total Overdue DESC then Oldest Overdue DESC.

### AC-DSH-06

User can drill down from customer aggregate to individual invoice.

### AC-DSH-07

Critical individual invoice remains visible through invoice drill-down.

### AC-DSH-08

System distinguishes never-followed-up invoices from invoices with follow-up history.

### AC-DSH-09

Snapshot Date is visible.

### AC-DSH-10

STALE state produces visible warning without blocking application access.

---

## 18.5 Follow-Up

### AC-FUP-01

Follow-up tracking remains traceable per invoice.

### AC-FUP-02

An overdue invoice never followed up is eligible as Due for Follow-Up.

### AC-FUP-03

An overdue invoice with future Next Follow-Up remains overdue but is not currently Due for Follow-Up.

### AC-FUP-04

One communication may link to multiple selected invoices.

### AC-FUP-05

Different invoices within one communication can have different outcomes.

### AC-FUP-06

Admin may apply one same outcome to multiple invoices and then override individual invoices.

### AC-FUP-07

Every followed invoice must receive an explicit recorded outcome.

### AC-FUP-08

WhatsApp shortcut/open does not create completed follow-up.

### AC-FUP-09

`NO_RESPONSE` schedules next operational day.

### AC-FUP-10

Friday no-response schedules Saturday.

### AC-FUP-11

Saturday no-response schedules Monday.

### AC-FUP-12

`NO_CLEAR_RESPONSE` schedules next operational day.

### AC-FUP-13

`PROMISE_TO_PAY` cannot be saved without Promise Date.

### AC-FUP-14

For PTP, Next Follow-Up equals Promise Date.

### AC-FUP-15

On Promise Date, UI can identify “Janji Bayar Hari Ini”.

### AC-FUP-16

After Promise Date passes and latest ERP still shows outstanding, item is surfaced as PTP date passed/outstanding remains.

### AC-FUP-17

`CLAIMED_PAID` does not change outstanding/payment state. While ERP remains outstanding it requires ERP verification; missing Next Check Date is immediately verification-due but never automatically customer-follow-up-due.

### AC-FUP-18

`DISPUTE_ISSUE` requires notes.

### AC-FUP-19

`OTHER` requires notes.

### AC-FUP-20

A missed Next Follow-Up is visibly marked late and is not silently shifted forward.

### AC-FUP-21

Follow-up correction preserves prior values and correction accountability.

### AC-FUP-22

ERP re-import does not delete prior follow-up history.

### AC-FUP-23

An invoice transitioning to `MISSING_FROM_IMPORT` exits active follow-up queue but retains history.

---

## 18.6 WhatsApp

### AC-WA-01

Shortcut resolves contact using customer identity `fckdcust`.

### AC-WA-02

One customer has at most one active collection contact in MVP.

### AC-WA-03

Updating contact does not rewrite past historical contact context.

### AC-WA-04

ERP re-import does not overwrite Collection Contact Master.

### AC-WA-05

Missing/invalid number blocks shortcut but not AR monitoring.

### AC-WA-06

Before opening WhatsApp, user sees relevant customer/contact/invoice context.

### AC-WA-07

Before shortcut action, current active context is revalidated.

### AC-WA-08

Admin can review/edit the draft before manually pressing Send.

### AC-WA-09

System does not automatically send messages.

### AC-WA-10

System does not infer successful follow-up from WhatsApp opening.

---

## 18.7 Authentication / Audit

### AC-AUTH-01

Unauthenticated user cannot access Pantau Piutang AR data.

### AC-AUTH-02

Business-critical activity is attributable to an individual user.

### AC-AUTH-03

Generic shared-account-only attribution is not used as the accountability model.

### AC-AUTH-04

Both `AR_ADMIN` and `AR_SUPERVISOR` can perform ERP import/upload.

### AC-AUTH-05

Both `AR_ADMIN` and `AR_SUPERVISOR` can confirm same-date Revised Snapshot replacement.

### AC-AUTH-06

Only `AR_SUPERVISOR` can edit Collection Contact / PIC.

### AC-AUTH-07

Both `AR_ADMIN` and `AR_SUPERVISOR` can correct follow-up records, with correction audit preserved.

### AC-AUTH-08

Only `AR_SUPERVISOR` can manage users and roles.

### AC-AUTH-09

Both `AR_ADMIN` and `AR_SUPERVISOR` can perform supervisory override, with individual attribution and audit trail.

### AC-AUTH-10

Other privileged/sensitive operations not explicitly listed in the locked matrix are restricted to `AR_SUPERVISOR`.

### AC-AUD-01

Accepted and rejected import attempts remain auditable.

### AC-AUD-02

Revised same-date replacement confirmation remains auditable.

### AC-AUD-03

Follow-up records preserve historical context through later ERP imports.

### AC-AUD-04

Correction remains traceable rather than destroying old values.

---

# SECTION 19 — TECHNICAL ARCHITECTURE STATUS

## 19.1 LOCKED Architecture Constraints

Regardless of technology choice, architecture must support:

- atomic snapshot activation;
- no partial financial state;
- immutable/traceable history semantics;
- separation between ERP financial state and operational state;
- deterministic customer/invoice identity;
- individual authentication/accountability;
- authorization mechanism;
- idempotent import behavior;
- safe revised-snapshot replacement;
- manual WhatsApp boundary;
- auditability.

These are implementation constraints derived from business requirements.

---

## 19.2 Proposed Architecture

### PROPOSED — NOT MANDATORY BUSINESS REQUIREMENT

A prior recommended architecture for MVP is:

> modular monolith

rather than premature microservices.

Possible proposed stack previously discussed:

- Next.js;
- TypeScript;
- PostgreSQL;
- Prisma;
- Zod;
- SheetJS / xlsx;
- Auth.js;
- Tailwind CSS;
- shadcn/ui;
- Recharts;
- Vitest;
- Playwright;
- Git/GitHub.

These technologies are **not LOCKED business requirements**.

Codex must not rewrite repository technology solely to satisfy this proposal.

CODEX-001 repository findings and engineering constraints may influence HOW.

Any technical choice must still satisfy the LOCKED behavior in this document.

---

# SECTION 20 — OPEN / TECHNICAL OPEN DECISIONS

## 20.1 Business OPEN

### None

There are currently no authoritative unresolved Business OPEN items.

`AUTH-01` was resolved and LOCKED by explicit project-owner decision on 2026-09-25. See Section 14.5 and Superseded / Resolved Items.

---

## 20.2 Technical Open Decisions

### TECHNICAL OPEN

Examples include:

- hosting/deployment environment;
- authentication provider;
- database hosting;
- physical schema design;
- database transaction mechanism;
- import locking/concurrency mechanism;
- fingerprint/hash implementation;
- frontend state-management approach;
- synchronous vs background import processing threshold;
- logging/observability stack;
- performance limits;
- upload size limit;
- backup mechanism;
- backup retention;
- raw workbook retention policy;
- restore procedure.

These may be resolved by engineering as HOW decisions provided they do not change business behavior.

If a technical choice changes business behavior, it is no longer merely TECHNICAL OPEN and must enter the Implementation Finding Protocol.

---

# SECTION 21 — IMPLEMENTATION CONSTRAINTS

### LOCKED

Codex/engineering must not:

- implement ERP financial write-back;
- automatically alter invoice/outstanding/payment truth;
- infer payment from missing invoice;
- mark missing invoice paid;
- add automatic WhatsApp sending;
- add AI customer chatbot;
- add AI auto-reply;
- add autonomous collection;
- add automatic payment verification;
- add customer portal;
- add PO/SO management;
- use partial import;
- ignore fatal rows and commit valid rows;
- fuzzy-match customer identity;
- fuzzy-reassign invoice to customer;
- overwrite operational history during ERP import;
- rewrite historical follow-up using latest state;
- calculate aging using today/system date instead of Snapshot Date;
- treat stale data as fresh;
- treat WA click/open/send as proof of customer response/payment;
- use generic shared-account-only accountability;
- infer OPEN business rules from prototype/repository behavior;
- convert TECHNICAL OPEN into new business behavior without owner decision.

---

# SECTION 22 — IMPLEMENTATION FINDING PROTOCOL

Any ambiguity, conflict, or missing decision that can change business behavior must be returned to owner/Chat as:

> **`IMPLEMENTATION FINDING — IF-XXX`**

Required structure:

## IF-XXX — Finding Title

### Context

Where the issue was discovered.

### Relevant LOCKED Rule

Which Handoff rule(s) are affected.

### Ambiguity / Conflict

What exactly cannot be determined safely.

### Business Impact

How the ambiguity can change user/business behavior.

### Technical Options

Possible engineering approaches where relevant.

This section may include technical recommendation, but recommendation is not a business decision.

### Required Business Decision

What the owner must decide.

### Owner

Relevant owner/room or project owner.

### Implementation Status

Affected implementation:

> **BLOCKED pending decision**

unless the ambiguous portion can be isolated without affecting the LOCKED behavior.

Codex must not:

- choose a convenient option;
- follow prototype behavior;
- infer from stale documentation;
- convert recommendation into a LOCKED requirement.

---

# SECTION 23 — SUGGESTED IMPLEMENTATION SEQUENCE

## Phase 0 — Repository & Readiness Audit

Status in current project process:

> `CODEX-001 — Repository & Implementation Readiness Audit` completed.

Purpose:

- inspect repository;
- identify prototype contradictions;
- inspect architecture;
- inspect documentation;
- inspect tests;
- map gaps against authoritative handoff.

---

## Phase 1 — Foundation

Implement/refine:

- domain foundation;
- persistence foundation;
- authentication foundation;
- authorization mechanism implementing the LOCKED Section 14.5 matrix;
- audit foundation;
- test foundation.

Implement and test the LOCKED `AUTH-01` permission mapping from Section 14.5.

---

## Phase 2 — ERP Import / Validation

Implement:

- `.xlsx` ingestion;
- Snapshot Date;
- required data contract;
- structural validation;
- row validation;
- hard rejection;
- warning;
- empty dataset behavior;
- duplicate handling;
- future/date rules;
- formula warning;
- import preview;
- import audit;
- content identity/fingerprint.

---

## Phase 3 — Snapshot / Reconciliation

Implement:

- candidate snapshot;
- accepted snapshot;
- active snapshot;
- atomic commit;
- reconciliation;
- financial change;
- due-date change;
- no-longer-outstanding;
- reopened;
- missing;
- same-date identical idempotency;
- revised same-date replacement;
- historical version preservation.

---

## Phase 4 — Aging

Implement:

- Snapshot Date-based aging;
- locked buckets;
- overdue sorting;
- stale calculation/warning;
- cross-module consistency tests.

---

## Phase 5 — Dashboard / Monitoring

Implement:

- Total Outstanding;
- Not Yet Due;
- Overdue;
- Aging;
- customer priority;
- customer view;
- invoice drill-down;
- follow-up visibility;
- freshness.

---

## Phase 6 — Contacts / WhatsApp Shortcut

Implement:

- Collection Contact Master;
- deterministic customer binding;
- active PIC/number;
- edit/contact history;
- validation;
- context preview;
- latest-state revalidation;
- manual WhatsApp deep link/draft.

No auto-send.

---

## Phase 7 — Follow-Up

Implement:

- per-invoice outcome;
- multi-invoice activity;
- locked outcome set;
- notes;
- Next Follow-Up;
- workday cadence;
- Promise Date;
- PTP state;
- claimed-paid verification state;
- issue/other;
- duplicate warnings;
- late follow-up;
- corrections;
- history.

---

## Phase 8 — Integration Hardening

Test entire lifecycle:

`ERP Import → Snapshot → Aging → Dashboard → Customer/Invoice → Follow-Up → WhatsApp → History → Next ERP Import`

including:

- rejected imports;
- revised snapshots;
- stale snapshots;
- missing invoices;
- reopened invoices;
- contact changes;
- stale browser context;
- duplicate follow-ups;
- multi-user activity.

---

## Phase 9 — Architecture Red-Team Regression

Re-test implementation against consolidated Room 07 remediation.

Do not limit regression to happy path.

---

## Phase 10 — UAT / Release Readiness

Before production:

- locked acceptance criteria pass;
- LOCKED `AUTH-01` permission matrix implemented and verified;
- security/access reviewed;
- backup/recovery approach decided;
- representative real ERP files tested;
- auditability verified;
- documentation reconciled;
- Red Team regression complete.

---

# CONSOLIDATED LOCKED ARCHITECTURE RED TEAM REMEDIATION

This section records final implementation constraints from Room 07 without reproducing the full Red Team discussion.

## RT-01 — Import Atomicity

Fatal import failure must result in:

> zero candidate financial changes becoming active.

---

## RT-02 — Duplicate Import / Idempotency

Identical same-date business content must not create duplicate effects.

---

## RT-03 — Revised Snapshot Safety

Same-date different content must not silently overwrite previous accepted data.

Explicit replacement confirmation is mandatory.

---

## RT-04 — Empty Export Protection

Zero-row export must not be interpreted as all AR settled.

Import is rejected.

---

## RT-05 — Financial Identity Protection

Invoice/customer identity cannot be guessed.

Customer conflict for same invoice is fatal.

---

## RT-06 — Missing Invoice Protection

Missing is not paid.

Missing items enter reconciliation/verification.

---

## RT-07 — Historical Preservation

ERP re-import must not delete:

- follow-up history;
- correction history;
- historical contact context.

---

## RT-08 — Snapshot-Time Integrity

Dashboard/aging must use Snapshot Date.

Stale data must be visibly stale.

---

## RT-09 — Customer Aggregate Visibility

Customer aggregation must not hide severe individual invoice condition.

Invoice drill-down is required.

---

## RT-10 — WhatsApp Contact Safety

Contact must be:

- curated;
- customer-bound;
- editable;
- validated.

Invalid contact blocks shortcut but not monitoring.

---

## RT-11 — Wrong Tab / Human Error Mitigation

System reduces risk using:

- visible customer context;
- recipient/contact context;
- invoice context;
- final state revalidation.

Human responsibility still remains.

---

## RT-12 — WhatsApp Completion Boundary

Click/open does not prove send.

Send does not prove receipt.

Receipt does not prove payment.

Admin must explicitly record actual known outcome.

---

## RT-13 — Duplicate Follow-Up Protection

Recent/concurrent activity must be visible to reduce repeated collection contact.

Control remains a soft warning, not permanent locking.

---

## RT-14 — Individual Accountability

Shared generic identity is not sufficient.

Activity must be attributable to identifiable users.

---

## RT-15 — Sensitive Financial Data

AR/customer/contact data requires authenticated internal access and appropriate authorization.

---

## RT-16 — Source-of-Truth Separation

Operational data may inform monitoring but cannot override ERP financial truth.

---

# AUTHORITATIVE OPEN ITEMS

None.

`AUTH-01` is RESOLVED / LOCKED and recorded below.

---

# SUPERSEDED / RESOLVED ITEMS

## `AUTH-01 — Exact AR_ADMIN vs AR_SUPERVISOR Permission Matrix`

### RESOLVED / LOCKED

Resolved by explicit project-owner decision on 2026-09-25.

The authoritative matrix is defined in Section 14.5. Business OPEN is now empty.

---

## `SNP-01 / E2E-01 — Same Snapshot Date Behavior`

### RESOLVED / LOCKED

Same Snapshot Date + identical business content:

> **IDEMPOTENT / NO-OP**

Same Snapshot Date + different business content:

> **REVISED SNAPSHOT requiring explicit replacement/confirmation**

This item is **not OPEN**.

---

## Due Date < Invoice Date — Old Warning Rule

### SUPERSEDED

Old behavior:

> warning / continue

is obsolete.

Current LOCKED behavior:

> **HARD REJECT entire import.**

---

## `CUSTOMER_CHANGED` as Automatic Reconciliation Transition

### SUPERSEDED

Old interpretation:

same invoice moves automatically between customers.

Current LOCKED behavior:

same `fcnoinv` + conflicting `fckdcust`

→ **Customer Identity Conflict**

→ **HARD REJECT entire import.**

No automatic reassignment.

---

## Missing Invoice = Paid

### INVALID / NEVER AUTHORITATIVE CURRENT RULE

Current rule:

`MISSING_FROM_IMPORT ≠ PAID`.

Missing invoice requires reconciliation/ERP verification.

---

## Aging Using Current Date

### SUPERSEDED / PROHIBITED

Current aging uses:

> Snapshot Date.

---

## WhatsApp Click = Follow-Up Completed

### SUPERSEDED / PROHIBITED

Follow-up completion requires explicit admin-recorded outcome.

---

# CODEX USAGE NOTE

> **Codex must not infer business behavior beyond this handoff. Any ambiguity affecting business behavior must be returned as `IMPLEMENTATION FINDING — IF-XXX`.**

For CODEX-002 and later tasks:

- treat this document as authoritative requirement input;
- reconcile repository docs against this handoff;
- do not reconstruct business rules from prototype behavior;
- do not treat stale README/docs as authority when they conflict with this handoff;
- do not convert proposed architecture into mandatory business behavior;
- implement the LOCKED `AUTH-01` matrix in Section 14.5 without silently broadening permissions;
- preserve LOCKED / OPEN / TECHNICAL OPEN / PROPOSED distinctions.

**END OF AUTHORITATIVE IMPLEMENTATION HANDOFF V1**
