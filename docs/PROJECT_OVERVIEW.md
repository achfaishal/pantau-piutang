# Project Overview

Dokumen ini adalah orientasi ringkas. Kontrak implementation lengkap dan authoritative berada di [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md), terutama Sections 1–3.

## Objective

Pantau Piutang adalah web internal untuk membantu tim Account Receivable melakukan monitoring dan follow-up piutang secara terstruktur berdasarkan data ERP.

Pantau Piutang merupakan **AR monitoring and operational decision-support tool**, bukan financial system of record, pengganti ERP, autonomous collection agent, atau payment-verification engine.

## MVP Scope

`LOCKED` MVP mencakup:

- upload file `.xlsx` hasil export ERP;
- validation, candidate import, preview, dan confirmation bila diperlukan;
- accepted/active snapshot dan reconciliation;
- AR aging, dashboard, customer monitoring, dan invoice monitoring;
- follow-up queue dan hasil follow-up per invoice;
- Next Follow-Up dan Promise to Pay tracking;
- Collection Contact Master dan manual WhatsApp shortcut;
- operational/import/audit history;
- authenticated internal access dan individual accountability.

ERP integration MVP menggunakan file export/upload, bukan real-time ERP API.

## Actors

- `AR_ADMIN`: actor operasional utama.
- `AR_SUPERVISOR`: role tersedia; exact permission matrix telah `AUTH-01 — RESOLVED / LOCKED` di Section 14.5.
- Finance/ERP User: dapat menghasilkan export dan tidak wajib menjadi user Pantau Piutang.
- Customer/Collection Contact: bukan user aplikasi dan tidak memiliki customer portal.

## Source-of-Truth Boundary

`LOCKED` ERP adalah authority untuk invoice, invoice date, due date, outstanding, payment status, transaction value, dan financial fields lainnya.

`LOCKED` Pantau Piutang adalah authority untuk operational state yang dibuat di aplikasi, seperti follow-up history, outcome, notes, Promise Date, Next Follow-Up, Collection Contact Master, individual `performed_by`, dan operational audit trail.

Operational state tidak boleh mengubah financial truth ERP. ERP re-import tidak boleh menghapus atau menulis ulang operational history.

## Major Flow

```text
ERP export
→ upload
→ candidate import
→ structural and business validation
→ reconciliation
→ preview / confirmation where required
→ atomic commit
→ accepted and active snapshot
→ aging and dashboard
→ customer/invoice monitoring
→ follow-up queue
→ manual WhatsApp handoff
→ admin records per-invoice result
→ operational history
→ next ERP reconciliation cycle
```

## Explicit Out-of-Scope

`LOCKED` MVP tidak mencakup:

- automatic WhatsApp send atau background messaging;
- AI customer chatbot/auto-reply;
- autonomous collection;
- automatic payment verification;
- ERP financial write-back atau real-time ERP synchronization;
- customer portal;
- PO atau Sales Order management;
- penggantian atau perubahan financial truth ERP oleh Pantau Piutang.

## Dokumen Terkait

- [Implementation Handoff v1](IMPLEMENTATION_HANDOFF_V1.md): canonical implementation contract.
- [Business Rules](BUSINESS_RULES.md): indeks aturan LOCKED.
- [Decision Log](DECISION_LOG.md): jejak keputusan.
- [Open Questions](OPEN_QUESTIONS.md): Business OPEN saat ini kosong; Technical OPEN tetap dicatat terpisah.
- [Backlog](BACKLOG.md): urutan pekerjaan, bukan authorization.
- [Current Status](CURRENT_STATUS.md): status eksekusi repository.
