# Business Rules

Dokumen ini adalah indeks ringkas. Jika ada perbedaan interpretasi, [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md) selalu berlaku.

## Source of Truth — Sections 1, 6, dan 21

- `LOCKED` ERP tetap financial source of truth.
- `LOCKED` Pantau Piutang hanya menjadi source of truth untuk operational monitoring state yang dibuat di aplikasi.
- `LOCKED` Financial state dan operational state harus dipisahkan.
- `LOCKED` Follow-up, claim, atau missing invoice tidak boleh mengubah atau menebak ERP payment/outstanding state.

## Identity — Sections 4, 5, 7, dan 8

- `LOCKED` `fckdcust` adalah canonical customer identity; nama customer hanya display data.
- `LOCKED` Tidak ada fuzzy matching untuk financial/customer identity.
- `LOCKED` `fcnoinv` adalah business reconciliation key MVP.
- `ASSUMPTION / RISK` Global uniqueness `fcnoinv` untuk seluruh histori ERP belum terbukti sebagai jaminan absolut.
- `LOCKED` Same `fcnoinv` dengan conflicting `fckdcust` adalah Customer Identity Conflict dan hard-reject seluruh import; bukan automatic `CUSTOMER_CHANGED`.

## Import & Validation — Sections 4, 7, dan 16

- `LOCKED` Input MVP adalah `.xlsx` dengan Snapshot Date yang dipilih secara eksplisit oleh admin.
- `LOCKED` Required fields: `fcnoinv`, `fckdcust`, `fdtgl`, `fdjt`, `fnthrg`, `fnongkir`, `fnpisau`, `fndp`, `fntbyr`, dan `fnsaldo`.
- `LOCKED` Import bersifat all-or-nothing; fatal validation menghasilkan zero candidate rows becoming active.
- `LOCKED` Empty dataset, duplicate `fcnoinv`, invalid required values, negative `fnsaldo`, `fdjt < fdtgl`, `fdtgl > Snapshot Date`, backdated snapshot, dan customer identity conflict menyebabkan rejection sesuai handoff.
- `LOCKED` `fdjt > Snapshot Date` valid dan menjadi Not Yet Due.
- `LOCKED` Formula comparison mismatch menghasilkan warning; `fnsaldo` tetap official outstanding.
- `LOCKED` Rejected/failed import tidak mengganti active snapshot atau merusak operational history.

## Snapshot & Reconciliation — Section 8

- `LOCKED` Current financial monitoring menggunakan satu accepted active snapshot.
- `LOCKED` Snapshot Date adalah tanggal kondisi ERP yang direpresentasikan file, bukan upload/import/current date.
- `LOCKED` Same Snapshot Date + identical business content adalah idempotent/no-op.
- `LOCKED` Same Snapshot Date + different business content adalah Revised Snapshot yang membutuhkan explicit authorized replacement/confirmation; versi lama tetap traceable.
- `LOCKED` Supported reconciliation semantics meliputi `FINANCIAL_CHANGED`, `DUE_DATE_CHANGED`, `NO_LONGER_OUTSTANDING`, `OUTSTANDING_REOPENED`, dan `MISSING_FROM_IMPORT`.
- `LOCKED` `MISSING_FROM_IMPORT ≠ PAID`; invoice keluar dari active total/aging/queue dan masuk verification flow dengan history tetap tersimpan.

## Aging & Dashboard — Sections 9 dan 10

- `LOCKED` `aging_days = Snapshot Date - Due Date`.
- `LOCKED` Buckets: Not Yet Due, Due Today, 1–30, 31–60, 61–90, dan >90 Days Overdue.
- `LOCKED` Default overdue invoice sort adalah Oldest Overdue Days DESC.
- `LOCKED` Snapshot menjadi STALE setelah lebih dari satu operational day tanpa snapshot accepted baru; operational calendar Monday–Saturday, Sunday skipped.
- `LOCKED` STALE tidak menggerakkan aging; last accepted data tetap terlihat dengan warning dan Snapshot Date.
- `LOCKED` Customer priority: Total Overdue DESC, lalu Oldest Overdue DESC.

## Follow-Up — Sections 11 dan 12

- `LOCKED` Tracking unit adalah per invoice; satu komunikasi dapat melibatkan beberapa invoice dengan outcome berbeda.
- `LOCKED` Main queue berfokus pada overdue invoice, tetapi financial overdue terpisah dari operational Due for Follow-Up.
- `LOCKED` Outcomes: `NO_RESPONSE`, `NO_CLEAR_RESPONSE`, `PROMISE_TO_PAY`, `CLAIMED_PAID`, `DISPUTE_ISSUE`, dan `OTHER`.
- `LOCKED` `NO_RESPONSE` dan `NO_CLEAR_RESPONSE` menjadwalkan next operational day.
- `LOCKED` `PROMISE_TO_PAY` memerlukan Promise Date dan `Next Follow-Up = Promise Date`; pada tanggal itu tampil “Janji Bayar Hari Ini”.
- `LOCKED` `CLAIMED_PAID` adalah operational Needs Verification dan tidak mengubah outstanding.
- `LOCKED` Duplicate/recent follow-up menggunakan soft warning; correction harus mempertahankan auditability.

## WhatsApp — Section 13

- `LOCKED` Satu ERP customer memiliki maksimum satu active collection PIC/WhatsApp number pada MVP, terikat deterministik ke `fckdcust`.
- `LOCKED` ERP re-import tidak menimpa Collection Contact Master.
- `LOCKED` Invalid/missing number memblokir shortcut, bukan AR monitoring.
- `LOCKED` Admin melihat context, mereview/edit draft, dan menekan Send sendiri.
- `LOCKED` WhatsApp click/open/send bukan bukti follow-up completed, customer response, atau payment.
- `LOCKED` Tidak ada automatic send atau AI customer interaction.

## Authentication & Audit — Sections 14 dan 15

- `LOCKED` Access harus authenticated dan internal.
- `LOCKED` User harus individually identifiable; generic shared-account-only attribution tidak cukup.
- `LOCKED` Role model mencakup `AR_ADMIN` dan `AR_SUPERVISOR`.
- `LOCKED` `AUTH-01`: permission matrix diatur oleh Section 14.5; Business OPEN saat ini kosong.
- `LOCKED` Import, revised-snapshot confirmation, follow-up, contact context, dan correction history harus auditable.

## Status Teknis — Sections 19 dan 20

Architecture constraints pada Section 19.1 adalah mandatory. Stack yang tercantum pada Section 19.2 adalah `PROPOSED — NOT MANDATORY BUSINESS REQUIREMENT`.

Engineering boleh memutuskan `TECHNICAL OPEN` selama tidak mengubah business behavior. Jika dapat mengubah business behavior, gunakan Implementation Finding Protocol pada Section 22.
