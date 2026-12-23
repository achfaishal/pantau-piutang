# Current Status

## Project State

- `LOCKED` Pantau Piutang adalah internal AR monitoring and operational decision-support tool.
- `LOCKED` [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md) adalah canonical business and implementation-behavior contract.
- `COMPLETED` CODEX-001 — Repository & Implementation Readiness Audit.
- `COMPLETED` CODEX-002 — Authoritative Source-of-Truth & Repository Documentation Reconciliation.
- `COMPLETED — PENDING REVIEW` CODEX-003 — Technical Architecture Baseline & Foundation Plan.
- `COMPLETED` CODEX-004 — Automated Test & Static Quality Foundation.
- `COMPLETED — WITH UNVERIFIED PLATFORM CONSTRAINTS` CODEX-005 — Platform Capability & Sanitized ERP Data-Profile Spike.
- `COMPLETED` CODEX-006 — Pure Domain Foundation.
- `COMPLETED — MIGRATION PLAN PROPOSED FOR ROOM 09 REVIEW` CODEX-007 — Prototype Data Inventory & Additive Migration Plan.
- `COMPLETED — WITH LOCAL D1 LIMITATION` CODEX-008 — Persistence v2 Schema & Local Integration-Test Foundation.
- `COMPLETED — AUTHENTICATION & SESSION FOUNDATION READY` CODEX-009 — provider-neutral identity and opaque server-managed sessions.
- `COMPLETED — CENTRAL AUTHORIZATION FOUNDATION READY` CODEX-010 — centralized fail-closed AUTH-01 capability enforcement.
- `COMPLETED — DURABLE BUSINESS AUDIT FOUNDATION READY` CODEX-011 — authenticated append-only business audit with controlled taxonomy and bounded query.
- `PASS — READY FOR BUSINESS FEATURE IMPLEMENTATION WITH D1 RUNTIME CUTOVER CONDITION` CODEX-012 — cross-foundation integration gate.
- `COMPLETED — ERP IMPORT VALIDATION ENGINE READY` CODEX-013 — canonical normalized candidate contract and pure all-or-nothing validation.
- `COMPLETED — ERP BUSINESS FINGERPRINT ENGINE READY` CODEX-014 — deterministic V1 business-content SHA-256 fingerprint and pure snapshot classification.
- `COMPLETED — ERP XLSX INGESTION ADAPTER READY` CODEX-015 — isolated deterministic XLSX parsing and canonical normalization adapter.
- `COMPLETED — ERP SNAPSHOT RECONCILIATION ENGINE READY` CODEX-016/016A — pure deterministic six-type reconciliation with exact identity/money/date semantics and fail-closed preconditions.
- `COMPLETED — ERP IMPORT PREPARATION WORKFLOW READY` CODEX-017 — authenticated/authorized XLSX prepare-preview orchestration with durable rejected/no-op/PREPARED persistence and no activation.
- `COMPLETED — SNAPSHOT ACTIVATION FOUNDATION READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-018 — explicit confirmation, durable candidate verification, atomic ACCEPTED + active-pointer CAS + audit on disposable SQLite.
- `COMPLETED — ACTIVE SNAPSHOT & AGING ENGINE READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-019 — read-only active accepted-snapshot resolution, exact current outstanding, Snapshot Date-based aging, and operational-day freshness.
- `COMPLETED — DASHBOARD & CUSTOMER MONITORING READ MODEL READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-020 — trusted dashboard summary, exact customer grouping, LOCKED priority, and current customer-to-invoice drill-down.
- `COMPLETED — FOLLOW-UP DUE-STATE & QUEUE ENGINE READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-021 — current-overdue operational queue, effective per-invoice correction history, deterministic scheduling/PTP state, and bounded history reads.
- `COMPLETED — IF-021-001 RESOLVED` CODEX-021A — current-outstanding `CLAIMED_PAID` dipisahkan menjadi ERP verification state; null Next Check Date immediately verification-due dan tidak otomatis customer-follow-up-due.
- `RESOLVED / LOCKED` `IF-021-001` — Customer Follow-Up Queue berbeda dari Needs Verification Queue.
- `COMPLETED — FOLLOW-UP RECORDING & CORRECTION WORKFLOW READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-022 — authenticated per-invoice recording, pure scheduling, immutable corrections, and atomic audit.
- `RESOLVED / LOCKED` `IF-022-001` — recent follow-up means same exact invoice plus same explicit Business Date; warning only, no dedupe/hard block/rolling window.
- `COMPLETED — FOLLOW-UP BUSINESS DATE PERSISTED & IF-022-001 IMPLEMENTED` CODEX-022B — additive canonical DateOnly persistence, legacy-null preservation, correction inheritance, and exact same-date soft warning are SQLite verified.
- `COMPLETED — COLLECTION CONTACT & WHATSAPP FOUNDATION READY WITH D1 RUNTIME CUTOVER CONDITION` CODEX-023 — exact-`fckdcust` versioned contact master, atomic contact audit, trusted current-context preview, stale guards, and manual `wa.me` link generation.
- `COMPLETED — IF-023-001 & IF-023-002 RESOLVED` CODEX-023A — Indonesian `08... → 62...` normalization and valid-phone-only active contact writes are now LOCKED and implemented.
- `RESOLVED / LOCKED` `IF-023-001` — Indonesia is the default for `08...`; canonical WhatsApp target uses international digits only.
- `RESOLVED / LOCKED` `IF-023-002` — missing/invalid phone cannot become a new active contact; invalid replacement leaves the old contact unchanged.
- `COMPLETED — APPLICATION API / RUNTIME INTEGRATION READY WITH D1 CUTOVER CONDITIONS` CODEX-024 — authenticated v2 routes, same-origin mutation guard, trusted timezone clock, exact serialization, and disposable-SQLite end-to-end API flow.
- `COMPLETED — INTERNAL UI INTEGRATED WITH PRODUCTION CUTOVER CONDITIONS` CODEX-025 — authenticated vanilla UI now uses only the v2 API for import, monitoring, follow-up/verification, correction, contacts, and manual WhatsApp.
- `COMPLETED — PRODUCTION READINESS GATE BLOCKED` CODEX-026 — central fail-closed production configuration and migration/build/SQLite evidence pass, while production values, identity integration, D1 runtime/atomic writes, hosted resource verification, recovery planning, and full history navigation remain blockers.
- `COMPLETED — D1 TRANSACTIONAL WRITE REMAINS BLOCKED` CODEX-027 — production D1 `batch()` planner, commit-time guards, bounded mutation-family compatibility proofs, and migration `0007` are implemented; Windows `workerd` and large-import chunking remain blockers.
- `COMPLETED — CHUNKED D1 STAGING READY, RUNTIME PROOF BLOCKED` CODEX-027A — migration `0008`, inert multi-batch staging, guarded atomic finalization, canonical 683-row compatibility proof, and failure proofs are implemented; actual D1 runtime remains unavailable.
- `COMPLETED — HEALTHY D1 RUNTIME STILL UNAVAILABLE` CODEX-027B — Windows workerd still crashes before execution; WSL/Linux, containers, CI Linux, and an authorized non-production D1 resource are unavailable, so no actual D1 proof was claimed.
- `RESOLVED / LOCKED` `IF-016-001` — changed `fdtgl` for the same exact invoice/customer emits `INVOICE_DATE_CHANGED` and is not rejected solely for that change.
- `RESOLVED / LOCKED` `AUTH-01` — exact `AR_ADMIN` vs `AR_SUPERVISOR` permission matrix, decided 2026-09-25.
- Feature implementation berikutnya belum diotorisasi oleh penyelesaian dokumentasi ini.

## Repository Reality

Repository memuat functional prototype dengan frontend JavaScript, worker API, D1/SQLite schema, dan satu migration. Existing implementation bukan requirement authority dan masih memiliki contradiction terhadap handoff:

- `RC-001`: aging menggunakan browser current date, bukan Snapshot Date;
- `RC-002`: customer identity menggunakan normalized name, bukan `fckdcust`;
- `RC-003`: import tidak atomic end-to-end;
- `RC-004`: fatal validation belum lengkap;
- `RC-005`: same-date snapshot semantics belum ada;
- `RC-006`: ERP amount dibulatkan/ditransformasi;
- `RC-007`: contact model memungkinkan multiple active numbers.

Contradiction tersebut tetap menjadi future implementation work dan tidak diperbaiki oleh CODEX-002.

## Documentation State

- Sections 1–23, acceptance criteria, architecture constraints, Red Team remediation, OPEN items, dan superseded items tersedia di canonical handoff.
- Supporting documents telah direkonsiliasi dan menunjuk ke canonical handoff.
- Stale OPEN items untuk format import, aging, reconciliation, follow-up, PTP, workday, dan WhatsApp telah ditandai resolved/LOCKED.
- Proposed technology tetap dibedakan dari mandatory architecture constraints.

## Next Controlled Direction

CODEX-027A completed the non-PREPARED staging/finalization lifecycle. CODEX-027B confirmed that the required healthy isolated execution environment is not currently available. The next prerequisite is an explicitly available/authorized WSL/Linux workerd, Linux container/CI runner, or isolated non-production D1 resource. Windows `workerd` remains unusable and no remote resource is authorized.

CODEX-003 mengusulkan incremental modular monolith dengan Vite/Worker/D1/Drizzle yang dipertahankan secara conditional dan direstrukturisasi. Proposal lengkap berada di [TECHNICAL_ARCHITECTURE_BASELINE.md](TECHNICAL_ARCHITECTURE_BASELINE.md) dan menunggu Room 09 review.

Test foundation lokal tersedia melalui `pnpm test` dan `pnpm check`. CODEX-005 memverifikasi kelayakan candidate staging + small atomic D1 activation, merekomendasikan explicit revisioned active pointer, dan menghasilkan sanitized profile untuk workbook ERP lokal. Laporan evidence berada di [PLATFORM_AND_ERP_DATA_PROFILE.md](PLATFORM_AND_ERP_DATA_PROFILE.md).

Pure domain foundation sekarang tersedia di `src/domain/`: date-only, exact decimal, textual identifiers, structured domain result/error, centralized LOCKED AUTH-01 capability policy, dan Monday–Saturday operational-day helper. Foundation tersebut belum diintegrasikan ke current UI, Worker, atau database; external XLSX adapter CODEX-015 sekarang mengonsumsinya tanpa runtime cutover.

CODEX-007 menginventarisasi lima tabel prototype, source-code usage, dan aggregate local contact artifact tanpa mengakses hosted D1. Additive/non-destructive plan, proposed v2 model, migration conflicts, verification gates, dan rollback strategy berada di [PERSISTENCE_V2_MIGRATION_PLAN.md](PERSISTENCE_V2_MIGRATION_PLAN.md). Destructive cleanup berstatus `NOT AUTHORIZED`.

CODEX-008 menambahkan 12 tabel persistence v2 secara additive di samping lima tabel legacy, exact decimal `TEXT`, prepared-snapshot staging, accepted-history guards, singleton active pointer dengan revision CAS, migration `0001_persistence_v2`, serta 17 fast SQLite integration tests. Physical record berada di [PERSISTENCE_V2_SCHEMA.md](PERSISTENCE_V2_SCHEMA.md). Current UI/Worker tetap menggunakan schema prototype; tidak ada cutover, data copy, atau remote migration.

CODEX-009 menambahkan provider-neutral verified-identity boundary, exact `(provider, subject)` user mapping, opaque 256-bit session tokens, digest-only session persistence, absolute expiry/revocation, inactive-user enforcement, production cookie policy, dan additive `auth_sessions` migration. Rinciannya berada di [AUTHENTICATION_SESSION_FOUNDATION.md](AUTHENTICATION_SESSION_FOUNDATION.md). Existing Worker routes belum dijaga atau diubah.

CODEX-010/022 menggunakan reusable `authorize`/`requireCapability` boundary dengan authenticated internal context dan satu-satunya matrix di `src/domain/authorization/policy.ts`. Seluruh 16 role/capability cells, fail-closed input, 401/403 semantics, spoof resistance, dan session→persisted-role→policy chain telah diuji. Rinciannya berada di [AUTHORIZATION_FOUNDATION.md](AUTHORIZATION_FOUNDATION.md). Existing Worker/UI belum di-cutover.

CODEX-011 menambahkan central `AuditService`, controlled eight-event taxonomy, trusted authenticated actor attribution, allowlisted minimal context, append-only repository/DB enforcement, dan bounded newest-first queries. Rinciannya berada di [BUSINESS_AUDIT_FOUNDATION.md](BUSINESS_AUDIT_FOUNDATION.md). Existing Worker/UI/business mutations belum diintegrasikan.

CODEX-012 memverifikasi dependency direction, single-source foundations, opaque-session→authorization→audit composition, exact date/money/identifier persistence, fresh migration bootstrap, snapshot CAS, dan atomic business-state mutation plus audit rollback melalui sembilan integration-gate tests. Laporan berada di [FOUNDATION_INTEGRATION_GATE.md](FOUNDATION_INTEGRATION_GATE.md).

CODEX-013 menambahkan canonical `NormalizedErpRow`/`ImportCandidate` construction boundaries dan pure validation engine untuk required columns, empty dataset, duplicates, customer identity conflict, negative outstanding, date rules, exact formula warning, backdated snapshot, dan candidate-level no-partial outcome. Detail berada di [ERP_IMPORT_VALIDATION_ENGINE.md](ERP_IMPORT_VALIDATION_ENGINE.md). Export-range confirmation workflow, persistence, activation, reconciliation, dan aging tetap deferred; fingerprinting dan XLSX normalization yang saat itu deferred kini tersedia melalui CODEX-014 dan CODEX-015.

CODEX-014 menambahkan fingerprint V1 atas tepat sepuluh field ERP normalized, canonical row-array serialization, locale-independent `fcnoinv` ordering, injected Web Crypto SHA-256 adapter, eligibility gate terhadap hasil validasi, dan pure classification `FIRST_SNAPSHOT`/`NEWER_SNAPSHOT`/`IDEMPOTENT_SAME_DATE`/`REVISED_SAME_DATE`. Detail berada di [ERP_IMPORT_FINGERPRINT_ENGINE.md](ERP_IMPORT_FINGERPRINT_ENGINE.md). Snapshot Date sengaja berada di luar digest; persistence, confirmation, audit, activation, dan reconciliation tetap deferred.

CODEX-015 menambahkan SheetJS 0.20.3 di isolated `src/import/xlsx/` boundary, exact-header worksheet selection, logical data-region handling, strict identifier/date/money normalization, formula cached-result policy, dan structured all-or-nothing ingestion errors. Detail berada di [ERP_XLSX_PARSING_NORMALIZATION.md](ERP_XLSX_PARSING_NORMALIZATION.md). Direct raw ERP sample 683-row berhasil menjadi `VALID` candidate; tiga specialized September 17 variants gagal tertutup karena tidak memiliki full required-header contract (`TF-015-001`).

CODEX-016 menambahkan pure reconciliation engine untuk exact `fcnoinv`/`fckdcust`, enam authoritative money fields, Due Date, explicit zero/reopened, dan missing-outstanding semantics. CODEX-016A menyelesaikan `IF-016-001`: perubahan `fdtgl` untuk invoice/customer yang sama kini menghasilkan `INVOICE_DATE_CHANGED`, dapat coexist dengan finding lain, dan tetap tunduk pada validasi candidate. Detail berada di [ERP_SNAPSHOT_RECONCILIATION_ENGINE.md](ERP_SNAPSHOT_RECONCILIATION_ENGINE.md).

CODEX-017 mengorkestrasi authentication, centralized `ERP_UPLOAD`, XLSX parsing, validation, fingerprint, classification, reconciliation, transactional candidate persistence, rejection audit, durable baseline context, stale-baseline detection, and persisted fingerprint readback. First/newer/revised candidates berhenti di `PREPARED`; identical same-date berhenti di `NO_OP`; active pointer, acceptance, routes, and UI remain unchanged. Detail berada di [ERP_IMPORT_PREPARATION_WORKFLOW.md](ERP_IMPORT_PREPARATION_WORKFLOW.md).

CODEX-018 menambahkan use case terpisah untuk reauthentication/reauthorization, durable candidate reconstruction, validation/fingerprint/classification/reconciliation recheck, explicit revised/export-range confirmation, and one SQLite transaction for `PREPARED → ACCEPTED`, active-pointer CAS, attempt finalization, readback, and audit. Detail berada di [ERP_SNAPSHOT_ACTIVATION_WORKFLOW.md](ERP_SNAPSHOT_ACTIVATION_WORKFLOW.md).

CODEX-019 menambahkan pure/read-only aging foundation yang hanya membaca `active_snapshot_state → ACCEPTED snapshot → snapshot_invoices`, mempertahankan ExactDecimal/DateOnly/textual identity, mengecualikan zero/missing rows, gagal tertutup untuk corrupt accepted state, dan menghitung FRESH/STALE melalui Monday–Saturday tanpa memajukan aging. Detail berada di [ACTIVE_SNAPSHOT_AGING_ENGINE.md](ACTIVE_SNAPSHOT_AGING_ENGINE.md).

CODEX-020 mengonsumsi satu trusted CODEX-019 result untuk exact dashboard metrics, one-pass exact-`fckdcust` grouping, Total Overdue DESC lalu Oldest Overdue DESC priority, customer drill-down, overdue-only filtering, dan no-active/active-zero distinction. Detail berada di [DASHBOARD_CUSTOMER_MONITORING_READ_MODEL.md](DASHBOARD_CUSTOMER_MONITORING_READ_MODEL.md).

CODEX-021/021A mengonsumsi hanya current `overdueDefault` CODEX-019, membaca durable follow-up history secara bounded, menyelesaikan correction lineage per exact invoice, dan membandingkan persisted scheduling date terhadap explicit current business date. PTP customer-follow-up state dan `CLAIMED_PAID` ERP-verification state kini merupakan dimensi/worklist terpisah. Detail berada di [FOLLOW_UP_DUE_STATE_QUEUE_ENGINE.md](FOLLOW_UP_DUE_STATE_QUEUE_ENGINE.md).

CODEX-022 menambahkan centralized `FOLLOW_UP_RECORD`/`FOLLOW_UP_CORRECT` authorization, pure outcome-specific scheduling, trusted current-invoice resolution, one activity with per-invoice results, immutable correction lineage, point-in-time context, and atomic `FOLLOW_UP_RECORDED`/`FOLLOW_UP_CORRECTED` audit. Detail berada di [FOLLOW_UP_RECORDING_SCHEDULING_CORRECTION_WORKFLOW.md](FOLLOW_UP_RECORDING_SCHEDULING_CORRECTION_WORKFLOW.md).

CODEX-022A/022B locks and implements the warning definition as same exact invoice plus same explicit Business Date. Migration `0006_follow_up_business_date` preserves existing rows as `NULL`; new communications persist the explicit DateOnly atomically, corrections inherit the root date, and legacy-null history is never guessed from timestamps. The bounded warning query returns effective corrected outcome, writes nothing without explicit proceed, and permits audited append-only repeats after confirmation.

CODEX-023/023A menambahkan exact-`fckdcust` Collection Contact versioning, centralized supervisor-only mutation, atomic `COLLECTION_CONTACT_CHANGED`, LOCKED Indonesian `08... → 62...` normalization, valid-phone-only active writes, trusted CODEX-019 preview, snapshot/contact stale guards, and side-effect-free manual `wa.me` builder. Detail berada di [COLLECTION_CONTACT_WHATSAPP_FOUNDATION.md](COLLECTION_CONTACT_WHATSAPP_FOUNDATION.md).

CODEX-024 mengganti jalur route bisnis prototype dengan authenticated application API yang mengorkestrasi service CODEX-017 sampai CODEX-023, memakai exact `APP_ORIGIN`, trusted IANA `BUSINESS_TIMEZONE`, bounded request parsing, safe envelopes/correlation logging, ExactDecimal string serialization, serta explicit conflict/warning states. Detail berada di [APPLICATION_API_RUNTIME_INTEGRATION.md](APPLICATION_API_RUNTIME_INTEGRATION.md).

CODEX-025 mengintegrasikan browser ke API tersebut, menambahkan trusted `/api/session`, memindahkan seluruh ERP parsing/aging/scheduling/phone normalization/financial computation keluar dari reachable browser path, dan menyediakan explicit import, queue, correction, contact, serta WhatsApp preview/link UX. Detail berada di [INTERNAL_UI_END_TO_END_FLOW.md](INTERNAL_UI_END_TO_END_FLOW.md). Full older-activity history navigation remains `TF-025-002` karena current API hanya mengekspos effective queue state.

CODEX-026 menambahkan satu validator production runtime untuk `DB`, explicit IANA `BUSINESS_TIMEZONE`, canonical HTTPS `APP_ORIGIN`, dan optional positive `MAX_XLSX_BYTES`; missing/unsafe config menghasilkan sanitized `503` tanpa fallback. Migration SQL/journal/snapshot chain `0000`–`0006`, SQLite E2E, production build, bundle smoke, cookie/same-origin policy, dan static security checks lulus. Local `workerd` masih crash, seluruh D1 transaction-dependent write tetap fail-closed, dan deployment verdict adalah `NOT READY FOR DEPLOYMENT`. Detail berada di [PRODUCTION_CONFIGURATION_D1_VERIFICATION_GATE.md](PRODUCTION_CONFIGURATION_D1_VERIFICATION_GATE.md).

## Risks and Constraints

- `RISK` Prototype tidak boleh digunakan sebagai business truth jika bertentangan dengan handoff.
- `RISK` `fcnoinv` global historical uniqueness belum terbukti absolut.
- `RISK` Automated test/static-check foundation kini memiliki 485 tests termasuk D1 batch atomicity, runtime-config, migration-metadata, dan lightweight frontend/API-client guards. Local D1 runtime test masih blocked oleh `TF-008-001`; full browser automation, lint, dan CI belum tersedia.
- `RISK` Satu direct raw ERP workbook selaras dengan sepuluh required columns dan lulus adapter/validation; tiga locally available specialized September 17 variants tidak memiliki full canonical header set dan ditolak (`TF-015-001`).
- `RISK` Satu negative `fnsaldo` ditemukan pada sheet ERP-shaped yang provenance direct-export-nya belum terverifikasi (`DPC-001`); LOCKED hard-reject rule tetap berlaku.
- `TECHNICAL OPEN` Exact OpenAI Sites request/CPU/memory envelope, successful local D1 execution on a compatible host, hosted migration apply/recovery workflow, dan maximum safe XLSX size masih perlu verifikasi.
- `TECHNICAL SUPPORTED` D1 transactional batch dan optimistic compare-and-swap mendukung small atomic activation setelah candidate staging; current prototype import flow tetap tidak atomic end-to-end.
- `TECHNICAL IMPLEMENTED` Pure domain modules tidak memiliki dependency pada UI, Worker, database, XLSX, network, atau current system time; production runtime behavior belum berubah.
- `RISK` Hosted/prototype D1 row counts dan data value tetap unknown karena production resource tidak diakses; unknown data tidak boleh dianggap disposable.
- `RISK` Local contact artifact berisi 308 name-derived customer keys dan 312 phone values, termasuk 4 multi-phone records dan 15 shared-phone groups; tidak ada canonical `fckdcust`, sehingga automatic/fuzzy migration dilarang.
- `TECHNICAL IMPLEMENTED — DORMANT` Persistence v2 menggunakan additive tables, canonical text identifiers/date-only values, exact decimal text, immutable accepted snapshots, singleton active pointer with revision CAS, durable reconciliation, dan append-only audit. Runtime prototype belum memakai schema ini.
- `TECHNICAL FINDING` `TF-008-001`: Wrangler 4.34.0/local-only configuration terpasang, tetapi `workerd` Windows berhenti dengan access violation `0xc0000005` saat D1 lokal dimulai. Fast SQLite lane PASS; remote D1 tidak diakses.
- `RESOLVED TECHNICAL FINDING` `TF-022A-001`: `follow_up_activities.business_date` is persisted as nullable DateOnly with no historical backfill; legacy `NULL` cannot trigger guessed warnings.
- `TECHNICAL IMPLEMENTED — DORMANT` Authentication foundation memetakan verified external identity melalui exact provider/subject, menyimpan hanya session-token digest, dan gagal tertutup untuk expired/revoked session serta inactive user. Production OIDC dan route cutover tetap deferred.
- `TECHNICAL IMPLEMENTED — DORMANT` Central authorization membedakan unauthenticated/forbidden, menggunakan current persisted role dari authentication context, dan mendelegasikan seluruh keputusan ke pure AUTH-01 policy. Tidak ada matrix duplikat, route guard, atau UI permission change.
- `TECHNICAL IMPLEMENTED — DORMANT` Durable business audit menerima hanya authenticated actor dan controlled taxonomy/context, menyediakan append-only SQL persistence serta bounded newest-first query. Business mutation/route integration dan D1 runtime execution tetap deferred.
- `TECHNICAL VERIFIED — SQLITE` Foundation composition, fresh bootstrap, canonical value round-trip, snapshot CAS, serta atomic mutation+audit commit/rollback lulus pada disposable SQLite. D1 runtime evidence tetap conditional karena `TF-008-001`.
- `DOMAIN IMPLEMENTED` Normalized ERP candidate validation menggunakan only DateOnly, ExactDecimal, textual identifiers, dan explicit contextual prior state. Fatal issue rejects the whole candidate; formula mismatch remains warning and never replaces `fnsaldo`.
- `DOMAIN/APPLICATION FOUNDATION IMPLEMENTED` Eligible normalized candidates menghasilkan versioned SHA-256 business fingerprint yang row-order independent. Same-date equality/revision dan newer/first classification tersedia secara pure; raw-file hash, persistence, confirmation, activation, dan reconciliation tidak termasuk.
- `INGESTION ADAPTER IMPLEMENTED — NOT CUT OVER` Raw `.xlsx` dapat dipilih dan dinormalisasi deterministically menjadi `ImportCandidate` tanpa partial output, business-rule duplication, database access, atau fingerprint duplication. Effective Sites resource envelope tetap unverified.
- `TECHNICAL FINDING` `TF-015-001`: tiga locally available September 17 workbook variants mempunyai exact required-header coverage 8/10, 1/10, dan 3/10; semuanya ditolak tanpa alias/default.
- `DOMAIN IMPLEMENTED` Pure snapshot reconciliation menghasilkan tepat enam LOCKED finding types, mendukung multiple findings per invoice, membedakan explicit zero dari missing, dan tidak menganggap missing/no-longer-outstanding sebagai payment verification.
- `RESOLVED / LOCKED` `IF-016-001`: same exact `fcnoinv`/`fckdcust` dengan changed `fdtgl` menghasilkan `INVOICE_DATE_CHANGED`; customer conflict tetap hard reject dan `FINANCIAL_CHANGED` tetap monetary-only.
- `PERSISTENCE UPDATED — DORMANT` Migration `0003_reconciliation_invoice_date` memperluas CHECK constraint `reconciliation_results` sambil mempertahankan row lama, index, dan restrictive FK pada disposable SQLite. Tidak ada remote migration atau runtime cutover.
- `APPLICATION/PERSISTENCE IMPLEMENTED — DORMANT` CODEX-017 stores authenticated rejected/no-op/PREPARED import attempts, exact candidate rows, six-type reconciliation, explicit baseline row-existence/pointer/revision, classification/fingerprint/export-range context, and sanitized rejection diagnostics. It never writes active state or accepted status.
- `TECHNICAL VERIFIED — SQLITE` Prepared-candidate writes and persisted fingerprint readback are atomic; forced candidate-row failure rolls back identity/snapshot/invoice/finding state, rejected-attempt audit failure rolls back the attempt, and a changed active revision returns `STALE_IMPORT_BASELINE`.
- `TECHNICAL CONDITION` Snapshot version allocation is protected inside a SQLite `BEGIN IMMEDIATE` transaction plus unique `(snapshot_date, version)`. Equivalent D1 execution/concurrency evidence remains conditional on `TF-008-001`.
- `APPLICATION/PERSISTENCE IMPLEMENTED — DORMANT` CODEX-018 atomically accepts verified prepared candidates, advances the singleton active revision exactly once, finalizes the attempt, persists required confirmation evidence, and appends the mandatory audit event(s). Old accepted snapshots and operational history remain preserved.
- `TECHNICAL VERIFIED — SQLITE / D1 API HARNESS` First/newer/revised activation, races, replay, prepared-data immutability, pointer/finalization/audit failure rollback, export acknowledgement, and accepted fingerprint/reconciliation readback pass; actual D1 runtime remains unavailable.
- `TECHNICAL FINDING` `TF-018-001`: one guarded D1 batch now contains activation mutation and required audits; compatibility failure/race proofs pass. The finding remains open only because the exact adapter path cannot start in local Windows `workerd` and no authorized alternative D1 runtime was available.
- `RUNTIME INTEGRATION — D1 BATCH ADAPTER IMPLEMENTED / ACTUAL RUNTIME BLOCKED` CODEX-024 routes call the existing application services and the Worker now composes transaction-dependent repositories through `createD1BatchExecutor`; raw D1 errors remain sanitized.
- `TECHNICAL FINDING` `TF-024-001`: hosted runtime requires explicit verified IANA `BUSINESS_TIMEZONE`; no authoritative deployment value existed locally and missing/invalid configuration returns sanitized 503.
- `TECHNICAL FINDING` `TF-024-002`: hosted cookie-auth mutation routes require canonical HTTPS `APP_ORIGIN`; missing/unsafe configuration fails closed and no wildcard credential CORS is emitted.
- `RESOLVED TECHNICAL FINDING` `TF-025-001`: UI session metadata gap diselesaikan dengan minimal authenticated `GET /api/session`; role/capabilities diturunkan dari trusted context dan central AUTH-01 policy.
- `TECHNICAL FINDING` `TF-025-002`: current API belum menyediakan bounded durable follow-up history/timeline untuk memilih activity lama sebagai correction target setelah refresh; UI tidak mengarang history dari effective queue.
- `TECHNICAL FINDING` `TF-026-001`: canonical-size chunked import preparation plus activation, follow-up record/correction, and contact replacement now have production D1 implementations and compatibility proofs. Actual D1 runtime execution is still missing, so the finding remains open/narrowed.
- `TECHNICAL FINDING` `TF-027A-001`: the measured 683-row first-snapshot path uses 137 D1 queries in one invocation. This exceeds the documented Free limit and fits the documented Paid limit, but the deployed plan/query budget is not established.
- `TECHNICAL FINDING` `TF-026-002`: production identity provider, callback, dan verified session issuance/bootstrap belum dikonfigurasi.
- `TECHNICAL FINDING` `TF-026-003`: Sites descriptor menyebut binding `DB`, tetapi backing production D1 resource, schema state, dan controlled hosted migration path tidak diverifikasi.
- `TECHNICAL FINDING` `TF-026-004`: production backup/restore dan migration recovery procedure belum dipilih atau direhearsal.
- `READ MODEL IMPLEMENTED — SQLITE VERIFIED / NOT CUT OVER` CODEX-019 resolves only the explicit active accepted snapshot, issues two bounded SELECT queries, exposes captured snapshot/revision metadata, applies exact outstanding/aging aggregation, and rejects non-accepted, future-date, invalid-date, duplicate, or negative-balance state without fallback.
- `READ MODEL IMPLEMENTED — COMPOSED / NOT CUT OVER` CODEX-020 performs no SQL: it propagates CODEX-019 metadata/financial summary, groups exact customer identities in one pass, reconciles customer totals to global totals, and supplies transparent priority plus isolated drill-down without operational-state influence.
- `OPERATIONAL READ MODEL IMPLEMENTED — SQLITE VERIFIED / NOT CUT OVER` CODEX-021 evaluates only CODEX-019 current overdue invoices, resolves immutable correction lineage per invoice, preserves persisted scheduling dates, propagates financial freshness, and loads relevant history in bounded chunks without contacts, audit, or writes.
- `RESOLVED / LOCKED` `IF-021-001`: current-outstanding `CLAIMED_PAID` always needs ERP verification, never automatically customer follow-up; null Next Check Date is immediately verification-due and not late. Separate due/future verification projections are implemented without an automatic date.
- `OPERATIONAL WRITE IMPLEMENTED — SQLITE VERIFIED / NOT CUT OVER` CODEX-022 records one attributable activity plus independently traceable invoice results, rechecks active financial context, derives locked scheduling, preserves corrections, and appends audit in the same transaction.
- `RESOLVED / LOCKED & IMPLEMENTED` `IF-022-001`: same exact invoice plus same explicit Business Date returns a soft warning; explicit proceed appends normally, with no rolling window, dedupe, hard block, or uniqueness constraint.

## Last Update

- Date: 2026-10-02
- Task: CODEX-027A Chunked D1 Import Staging & Healthy Isolated Runtime Proof.
- Migration `0008`, 683-row bounded staging, atomic finalization, chunk/finalization failure proofs, and existing activation reuse pass in the D1 API compatibility harness. Deployment remains blocked by `TF-008-001`, `TF-018-001`, `TF-024-001`, `TF-024-002`, `TF-025-002`, `TF-026-001`–`TF-026-004`, and `TF-027A-001`. Business OPEN remains none; no deployment or remote D1 access occurred.
- Task: CODEX-027B Healthy Isolated D1 Runtime Execution Proof.
- Result: `HEALTHY_ISOLATED_D1_RUNTIME_REQUIRED`. Windows retest failed with `0xc0000005`; all actual-D1 migration and mutation-matrix cases remain `NOT EXECUTED`. Business OPEN remains none; no source/schema change, deployment, resource creation, or remote D1 access occurred.
- Next environment-only task: `CODEX-027C — Healthy Isolated D1 Environment Provisioning / Authorization`; not executed.
