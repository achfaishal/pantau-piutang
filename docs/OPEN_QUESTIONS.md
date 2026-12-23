# Open Questions

Canonical status berada di [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md), terutama Section 20 dan Authoritative Open Items.

## Business OPEN

Tidak ada Business OPEN saat ini.

`AUTH-01` telah `RESOLVED / LOCKED` oleh explicit project-owner decision pada 2026-09-25. Matrix authoritative berada di Section 14.5 handoff.

## Technical OPEN

Engineering dapat menentukan HOW berikut selama tidak mengubah LOCKED business behavior:

- hosting/deployment environment;
- authentication provider;
- database hosting dan physical schema;
- transaction serta import locking/concurrency mechanism;
- content fingerprint/hash implementation;
- frontend state-management approach;
- synchronous/background import threshold;
- logging dan observability;
- performance limits dan upload size limit;
- backup, retention, raw workbook retention, dan restore procedure.

Stack seperti Next.js, PostgreSQL, Prisma, atau teknologi lain yang disebut di handoff tetap `PROPOSED`, bukan keputusan bisnis wajib.

Jika technical choice dapat mengubah business behavior, choice tersebut harus dinaikkan sebagai `IMPLEMENTATION FINDING — IF-XXX` dan bukan diselesaikan diam-diam.

## Resolved / Superseded — Bukan OPEN

- `SNP-01 / E2E-01`: same-date identical = idempotent/no-op; same-date different = Revised Snapshot dengan explicit confirmation.
- Format dan required ERP fields: LOCKED di Sections 4 dan 7.
- Aging formula dan buckets: LOCKED di Section 9.
- Customer/invoice reconciliation behavior: LOCKED di Sections 4, 7, dan 8.
- Follow-up outcomes, cadence, PTP, dan workday: LOCKED di Sections 11–12.
- WhatsApp behavior: LOCKED di Section 13.
- Authenticated access, individual accountability, dan exact permission matrix: LOCKED.
- `AUTH-01`: RESOLVED / LOCKED pada 2026-09-25.

## Known Assumption / Risk

- `ASSUMPTION / RISK`: `fcnoinv` diperlakukan sebagai business invoice key MVP, tetapi global uniqueness untuk setiap periode histori ERP belum terbukti absolut. Collision nyata harus dinaikkan melalui Implementation Finding Protocol.
