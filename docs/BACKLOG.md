# Backlog

Backlog mengikuti Section 23 [Implementation Handoff v1](IMPLEMENTATION_HANDOFF_V1.md). Daftar ini adalah sequencing aid, bukan authorization untuk mulai mengimplementasikan phase atau scope tertentu.

## Completed Process Work

- `COMPLETED` CODEX-001 — Repository & Implementation Readiness Audit.
- `COMPLETED` CODEX-002 — Authoritative Source-of-Truth & Repository Documentation Reconciliation.
- `COMPLETED` CODEX-004 — Automated Test & Static Quality Foundation.
- `COMPLETED` CODEX-006 — Pure Domain Foundation.
- `COMPLETED` CODEX-007 — Prototype Data Inventory & Additive Migration Plan.
- `COMPLETED — WITH LOCAL D1 LIMITATION` CODEX-008 — Persistence v2 Schema & Local Integration-Test Foundation (`TF-008-001`).
- `COMPLETED` CODEX-009 — Authentication & Session Foundation; production OIDC selection and route cutover remain separately controlled work.
- `COMPLETED` CODEX-010 — Central Capability Authorization Foundation; runtime route/UI integration remains separately controlled work.
- `COMPLETED` CODEX-011 — Durable Business Audit Foundation; business-mutation transaction integration remains separately controlled work.
- `PASS — WITH D1 RUNTIME CUTOVER CONDITION` CODEX-012 — Foundation Integration Gate; SQLite composition is verified and `TF-008-001` remains open.
- `COMPLETED` CODEX-013 — ERP Import Normalized Data Contract & Validation Engine; parser, persistence, and workflow integration remain separate, while its fingerprint boundary is now implemented by CODEX-014.
- `COMPLETED` CODEX-014 — Canonical Business Content & Fingerprint Engine; parser, persistence, confirmation, activation, and reconciliation remain separate.
- `COMPLETED` CODEX-015 — XLSX Parsing & Normalization Adapter; runtime upload workflow, persistence, activation, and reconciliation remain separate.
- `COMPLETED` CODEX-016 — ERP Snapshot Reconciliation Engine; pure comparison foundation is ready.
- `COMPLETED — IF-016-001 RESOLVED / LOCKED` CODEX-016A — same-invoice/customer `fdtgl` changes now emit `INVOICE_DATE_CHANGED`; persistence constraint migration is locally verified.
- `COMPLETED — DORMANT / SQLITE VERIFIED` CODEX-017 — authenticated import preparation, rejected/no-op/PREPARED persistence, stale-baseline guard, rejection audit, and preview readback; no activation or route cutover.
- `COMPLETED — DORMANT / SQLITE VERIFIED / D1 CUTOVER BLOCKED` CODEX-018 — explicit confirmation and atomic snapshot activation with CAS and audit; `TF-008-001` and `TF-018-001` remain open.
- `COMPLETED — READ-ONLY / SQLITE VERIFIED / D1 CUTOVER CONDITIONAL` CODEX-019 — active accepted-snapshot query, exact current outstanding, Snapshot Date-based aging, deterministic overdue order, and Monday–Saturday freshness.
- `COMPLETED — READ-MODEL / NOT CUT OVER / D1 CUTOVER CONDITIONAL` CODEX-020 — dashboard summary, exact customer aggregation, LOCKED financial priority, and customer-to-invoice drill-down over CODEX-019.
- `COMPLETED — OPERATIONAL READ-MODEL / NOT CUT OVER / D1 CUTOVER CONDITIONAL` CODEX-021 — current-overdue follow-up due-state, per-invoice effective correction history, PTP/claimed-paid flags, and bounded history reads over CODEX-019.
- `COMPLETED — IF-021-001 RESOLVED / LOCKED` CODEX-021A — `CLAIMED_PAID` ERP-verification worklist is separated from customer follow-up; null Next Check Date is immediately verification-due.
- `COMPLETED — OPERATIONAL WRITE FOUNDATION / SQLITE VERIFIED / D1 CUTOVER CONDITIONAL` CODEX-022 — authenticated recording, per-invoice scheduling, immutable correction lineage, atomic follow-up audit, and CODEX-022B exact same-Business-Date soft warning.
- `COMPLETED — TF-022A-001 RESOLVED / SQLITE VERIFIED` CODEX-022A/022B — canonical follow-up Business Date persistence, legacy-null policy, correction inheritance, bounded warning query, and explicit append-only proceed are implemented.
- `COMPLETED — SQLITE API VERIFIED / D1 CUTOVER CONDITIONS` CODEX-024 — authenticated v2 API router, strict same-origin mutations, trusted timezone clock, exact transport serialization, and local end-to-end application-service integration.
- `COMPLETED — API-INTEGRATED UI / PRODUCTION CUTOVER CONDITIONS` CODEX-025 — authenticated internal console for import, monitoring, follow-up/verification, correction, contact, and manual WhatsApp over CODEX-024 only.
- `COMPLETED — PRODUCTION READINESS GATE BLOCKED` CODEX-026 — production config validator, migration metadata, build/bundle smoke, and SQLite regression pass; D1 transaction/runtime, production values/resources, identity integration, recovery, and history navigation remain blockers.
- `COMPLETED — D1 TRANSACTIONAL WRITE REMAINS BLOCKED` CODEX-027 — guarded one-batch writes and compatibility failure/race proofs cover every mutation family; actual D1 runtime and chunked large-import preparation remain open.
- `COMPLETED — CHUNKED D1 STAGING READY, RUNTIME PROOF BLOCKED` CODEX-027A — canonical 683-row inert staging and atomic finalization are implemented/compatibility-proven; a healthy isolated actual D1 runtime is still required.
- `COMPLETED — HEALTHY D1 RUNTIME STILL UNAVAILABLE` CODEX-027B — runtime inventory found no installed WSL/Linux, container, CI Linux runner, or authorized isolated D1 resource; Windows workerd reproduced `0xc0000005` before execution.
- `COMPLETED — CONTACT/WHATSAPP FOUNDATION / SQLITE VERIFIED / D1 CUTOVER CONDITIONAL` CODEX-023 — exact-`fckdcust` contact versioning, supervisor-only audited mutation, trusted preview, stale guards, and side-effect-free manual WhatsApp link.
- `COMPLETED — IF-023-001 & IF-023-002 RESOLVED / LOCKED` CODEX-023A — Indonesian local normalization and valid-phone-only active contact writes.

## Upcoming Engineering Work — Not Yet Authorized

1. `PLANNED` Phase 1 — Foundation
   - `COMPLETED` pure domain foundation;
   - `COMPLETED — WITH LOCAL D1 LIMITATION` dormant additive persistence v2 foundation;
   - authentication foundation;
   - authorization mechanism yang menerapkan matrix `AUTH-01` LOCKED;
   - `COMPLETED — DORMANT` durable business-audit foundation;
   - `COMPLETED` automated test/static-quality foundation;
   - `COMPLETED — DORMANT` provider-neutral authentication/session mechanics;
   - `COMPLETED — DORMANT` centralized AUTH-01 capability enforcement;
   - `COMPLETED — SQLITE VERIFIED` foundation integration and atomic business-mutation plus audit composition proof;
   - production identity-provider integration, authenticated route cutover, runtime authorization/UI integration, and use-case-specific transaction orchestration remain planned;
   - local D1 execution must be re-run on a Windows host with a functioning `workerd` runtime before persistence cutover/import repository work is considered fully verified.
2. `PLANNED` Phase 2 — ERP Import / Validation.
   - `COMPLETED — PURE DOMAIN` normalized ERP data contract and validation engine;
   - `COMPLETED — PURE DOMAIN/APPLICATION FOUNDATION` canonical business-content V1 fingerprint and snapshot classification;
   - `COMPLETED — INGESTION ADAPTER / NOT CUT OVER` deterministic XLSX parsing and canonical normalization;
   - `COMPLETED — APPLICATION FOUNDATION / NOT CUT OVER` prepare-preview workflow and candidate persistence;
   - upload route/UI cutover and final confirmation/activation remain separate later tasks.
3. `PLANNED` Phase 3 — Snapshot / Reconciliation.
   - `COMPLETED — PURE DOMAIN` ERP Snapshot Reconciliation Engine;
   - `COMPLETED — PREPARE/PREVIEW ONLY` CODEX-017 candidate workflow/persistence;
   - `COMPLETED — SQLITE VERIFIED` CODEX-018 confirmation and atomic activation;
   - `COMPLETED — READ-ONLY / SQLITE VERIFIED` CODEX-019 active accepted-snapshot query and aging engine;
   - `IF-016-001` is `RESOLVED / LOCKED`; no Invoice Date reconciliation blocker remains.
4. `COMPLETED — FOUNDATION / NOT CUT OVER` Phase 4 — Snapshot Date-based Aging.
5. `PLANNED` Phase 5 — Dashboard / Monitoring.
   - `COMPLETED — READ-MODEL / NOT CUT OVER` CODEX-020 dashboard and customer monitoring projection;
   - UI and route cutover remain separately controlled.
6. `COMPLETED — FOUNDATION / NOT CUT OVER` Phase 6 — Contacts / Manual WhatsApp Shortcut.
   - `RESOLVED / LOCKED` `IF-023-001`: `08... → 62...`; explicit international digits remain accepted without ownership/WhatsApp verification;
   - `RESOLVED / LOCKED` `IF-023-002`: missing/invalid phone cannot create a new active contact and invalid replacement cannot deactivate the old contact;
   - Worker/API/UI integration remains separately controlled.
7. `PLANNED` Phase 7 — Per-Invoice Follow-Up.
   - `COMPLETED — READ-MODEL / NOT CUT OVER` CODEX-021 Follow-Up Due-State & Queue Engine;
   - `RESOLVED / LOCKED` `IF-021-001`: `CLAIMED_PAID` without Next Check Date is immediately ERP-verification-due and not automatically customer-follow-up-due;
   - `COMPLETED — WRITE FOUNDATION / NOT CUT OVER` CODEX-022 Follow-Up Recording, Scheduling & Correction Workflow;
   - `RESOLVED / LOCKED` `IF-022-001`: same invoice plus same explicit Business Date produces a soft warning only;
   - `RESOLVED` `TF-022A-001`: additive canonical Business Date persistence and warning implementation completed without timestamp inference;
8. `PLANNED` Phase 8 — Integration Hardening.
   - `COMPLETED — SQLITE VERIFIED` CODEX-024 application API/runtime integration;
   - `COMPLETED — LOCAL BUILD/TEST VERIFIED` CODEX-025 internal UI integration;
   - `TF-008-001` and `TF-018-001` still block hosted D1 mutation cutover;
   - `TF-024-001`/`TF-024-002` require explicit production `BUSINESS_TIMEZONE` and `APP_ORIGIN` configuration;
   - `TF-025-002` defers a bounded follow-up history/timeline API for correcting older activities after refresh;
   - production configuration, hosted D1 transaction verification, and deployment remain separately authorized work;
   - `COMPLETED — GATE BLOCKED` CODEX-026 records `NOT READY FOR DEPLOYMENT` and adds `TF-026-001`–`TF-026-004`;
   - CODEX-027A completed chunked preparation; CODEX-027B runtime proof is blocked until a healthy Linux/workerd runner or explicitly authorized non-production D1 resource is actually available;
   - next environment-only remediation: `CODEX-027C — Healthy Isolated D1 Environment Provisioning / Authorization`; do not execute production deployment or use production data;
   - `TF-027A-001` requires production plan/query-budget verification: measured canonical first-snapshot preparation uses 137 D1 queries and therefore cannot use the documented Free 50-query invocation budget unchanged;
9. `PLANNED` Phase 9 — Architecture Red-Team Regression.
10. `PLANNED` Phase 10 — UAT / Release Readiness.

Setiap phase harus dipecah menjadi task terkontrol dan diverifikasi terhadap acceptance criteria Section 18. Satu backlog item tidak memberi izin otomatis untuk mengerjakan phase berikutnya.

## Business OPEN

Tidak ada Business OPEN saat ini. `AUTH-01` telah `RESOLVED / LOCKED`.

## Technical Decisions Required

- ratifikasi atau perubahan existing prototype stack;
- hosted migration apply/recovery rehearsal and data-preservation execution plan;
- authentication provider dan hosting;
- import concurrency/application orchestration and accepted-fingerprint persistence mechanism;
- D1-compatible local test host, E2E, lint, dan CI;
- observability, performance limits, upload limits;
- backup, raw workbook retention, dan restore procedure.

Technical decisions wajib memenuhi Section 19.1 architecture constraints. Proposed stack di Section 19.2 tidak mandatory.

## Future / Out-of-Scope

Tidak menjadi backlog MVP kecuali ada explicit future decision:

- automatic WhatsApp messaging atau AI customer interaction;
- autonomous collection;
- automatic payment verification;
- ERP financial write-back atau real-time ERP synchronization;
- customer portal;
- PO/SO management.
