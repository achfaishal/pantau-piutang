# Panduan Kerja Repository

Repository `pantau-piutang` adalah single source of truth untuk project web internal Pantau Piutang.

## Otoritas Requirement

Sebelum implementation, baca [docs/IMPLEMENTATION_HANDOFF_V1.md](docs/IMPLEMENTATION_HANDOFF_V1.md) secara lengkap. Dokumen tersebut adalah authoritative business and implementation-behavior contract.

Urutan precedence:

1. `docs/IMPLEMENTATION_HANDOFF_V1.md`;
2. latest explicit LOCKED Room 01–08 decision jika diperlukan untuk tracing;
3. repository documentation yang sudah direkonsiliasi;
4. existing prototype/source code.

Prototype adalah implementation evidence, bukan business-requirement authority. Jika code bertentangan dengan handoff, code yang harus direkonsiliasi dalam task yang berwenang.

## Pembagian Workflow

- ChatGPT Chat: brainstorming, requirement, critique, dan decision making.
- Codex: implementation, coding, testing, dan repository work berdasarkan task yang diotorisasi.

## Sebelum Mengerjakan Perubahan

1. Baca `README.md`, canonical handoff, dan dokumentasi relevan di `docs/`.
2. Periksa Git status dan pertahankan perubahan milik user.
3. Pastikan scope dan keputusan yang menjadi dasar pekerjaan jelas.
4. Jangan mengubah keputusan `LOCKED` tanpa persetujuan eksplisit.
5. Jangan menganggap `TECHNICAL OPEN` atau `PROPOSED` sebagai mandatory business requirement.
6. Ikuti permission matrix `AUTH-01` yang sudah `RESOLVED / LOCKED` di Section 14.5; jangan memperluas permission secara diam-diam.

Jika implementation ambiguity dapat mengubah business behavior, raise `IMPLEMENTATION FINDING — IF-XXX` sesuai Section 22 handoff, bukan memutuskan sendiri.

## Saat Mengerjakan Perubahan

- Jaga perubahan sesuai scope task yang diotorisasi.
- Pisahkan financial state milik ERP dari operational state milik Pantau Piutang.
- Jangan menjadikan website pengganti ERP atau mengubah financial truth ERP.
- Jangan menambahkan automatic WhatsApp sending, AI customer reply, atau autonomous collection.
- Jangan mengambil business behavior dari prototype apabila berbeda dari handoff.
- Jalankan pengujian yang relevan untuk setiap perubahan source code.

## Setelah Mengerjakan Perubahan

- Perbarui dokumentasi yang terdampak secara ringkas.
- Catat keputusan penting di `docs/DECISION_LOG.md` tanpa menghapus riwayat.
- Perbarui `docs/BACKLOG.md` dan `docs/CURRENT_STATUS.md` bila status pekerjaan berubah.
- Verifikasi Git status dan laporkan mutation yang dibuat.

## Status Dokumentasi

- `LOCKED`: keputusan final yang wajib dipenuhi implementation.
- `OPEN`: keputusan bisnis belum tersedia.
- `ASSUMPTION`: asumsi sementara yang belum menjadi fakta permanen.
- `RISK`: risiko yang harus diketahui implementation/operation.
- `TECHNICAL OPEN`: engineering boleh menentukan HOW selama business behavior tidak berubah.
- `PROPOSED`: rekomendasi yang bukan mandatory business requirement.
