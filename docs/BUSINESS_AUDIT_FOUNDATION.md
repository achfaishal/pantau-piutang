# Durable Business Audit Foundation

Status: `IMPLEMENTED TECHNICAL FOUNDATION`

CODEX-011 menyediakan boundary audit bisnis yang durable, terstruktur, append-only, dan masih dormant. Foundation ini tidak mengubah route Worker, UI, atau business feature yang sedang berjalan.

## Purpose and Boundary

Business audit mencatat perubahan atau keputusan bisnis penting yang harus dapat ditelusuri kepada user internal individual. Audit ini berbeda dari technical logging: log teknis boleh memuat detail operasional untuk diagnosis, sedangkan business audit memakai taxonomy dan context yang dikontrol, disimpan durable, dan tidak boleh memuat credential atau payload mentah.

Foundation terdiri dari:

- `AuditService` sebagai satu-satunya application boundary untuk membuat dan membaca event;
- `AuditRepository` dengan operasi `append` dan bounded `list` saja;
- `SqlAuditRepository` untuk tabel `audit_events` yang sudah tersedia sejak persistence v2;
- `D1AuditExecutor` sebagai adapter dormant untuk executor D1-compatible;
- SQLite triggers dari migration persistence v2 yang menolak `UPDATE` dan `DELETE` atas event audit.

Foundation ini tidak mengaudit setiap authentication/authorization check. Caller business feature di masa depan harus merekam event pada mutation yang memang memerlukan durable business evidence.

## Controlled Event Taxonomy

Event type yang diterima hanya:

| Event type | Intended business evidence |
|---|---|
| `IMPORT_ACCEPTED` | Candidate import diterima oleh controlled future workflow. |
| `IMPORT_REJECTED` | Candidate import ditolak oleh controlled future workflow. |
| `REVISED_SNAPSHOT_CONFIRMED` | User berwenang mengonfirmasi revised snapshot. |
| `COLLECTION_CONTACT_CHANGED` | Active collection contact berubah. |
| `FOLLOW_UP_RECORDED` | Follow-up invoice dicatat. |
| `FOLLOW_UP_CORRECTED` | Follow-up invoice dikoreksi. |
| `USER_ROLE_CHANGED` | Role internal user berubah. |
| `SUPERVISORY_OVERRIDE_PERFORMED` | Supervisory override dilakukan. |

Unknown event type ditolak. Outcome persistence saat ini selalu `RECORDED`; hasil bisnis dijelaskan oleh event type, bukan client-controlled outcome.

## Trusted Actor and Server-Owned Fields

Audit write memerlukan `AuthenticatedUserContext` yang dibuat oleh authentication foundation. Plain object yang hanya menyerupai context tersebut ditolak karena tidak memiliki runtime trust marker.

Field berikut selalu berasal dari server-side context atau server runtime:

- `actorUserId` dan `actorRole` dari authenticated user context;
- `id` dari UUID server;
- `occurredAt` dari injected server clock;
- `correlationId` dari caller yang tervalidasi atau UUID server jika tidak diberikan;
- `outcome` tetap `RECORDED`.

Nilai actor, role, timestamp, atau outcome tambahan dari input client tidak dipercaya dan tidak menjadi sumber persisted event. Foreign-key enforcement juga menyebabkan actor yang sudah tidak ada gagal ditulis.

Authorization tetap tanggung jawab centralized AUTH-01 boundary sebelum business mutation dilakukan. Audit tidak mendefinisikan ulang permission matrix atau role hierarchy.

## Entity Reference and Correlation

Entity reference opsional tetapi harus lengkap sebagai pasangan `entityType` dan `entityId`. Entity type dikontrol menjadi:

`IMPORT_ATTEMPT`, `ERP_SNAPSHOT`, `CUSTOMER`, `COLLECTION_CONTACT`, `FOLLOW_UP_ACTIVITY`, dan `USER`.

Correlation ID dibatasi 1–128 karakter dengan karakter alfanumerik serta `.`, `_`, `:`, atau `-`. Ini memungkinkan beberapa event dalam satu workflow ditelusuri tanpa menyimpan payload bisnis mentah.

## Minimal Structured Context

Context bersifat opsional, flat, deterministic, maksimal 4,000 karakter serialized JSON, dan hanya menerima field:

- `previousSnapshotId`, `activatedSnapshotId`;
- `previousContactVersionId`, `newContactVersionId`;
- `previousFollowUpResultId`, `correctedFollowUpResultId`;
- `targetUserId`, `oldRole`, `newRole`;
- `reasonCode`;
- `snapshotDate` for minimal import-attempt context.

Nilai hanya boleh string terbatas, safe integer, boolean, atau `null`. Array, nested object, arbitrary field, dan nilai unsupported ditolak. Field yang menyerupai raw session token, cookie, credential, phone number, atau payload customer tidak termasuk allowlist dan karena itu ditolak.

Caller tetap wajib memakai opaque identifier atau reason code yang tidak sensitif. Audit context tidak boleh dipakai untuk menyimpan password, token, cookie, header authorization, raw workbook row, customer contact detail, message body, atau unrestricted request payload.

## Append-Only and Failure Semantics

Repository API tidak menyediakan update/delete. SQLite migration `0001_persistence_v2.sql` juga memasang trigger yang menolak perubahan atau penghapusan row audit.

Audit write failure menghasilkan structured `AUDIT_WRITE_FAILED` tanpa mengekspos error database. Audit read failure menghasilkan `AUDIT_READ_FAILED`. Caller future business feature harus memilih semantics secara eksplisit:

- untuk mutation yang auditnya merupakan invariant bisnis, perubahan business state dan append audit wajib berada dalam transaction yang sama sehingga keduanya commit atau rollback bersama;
- audit tidak boleh ditulis lebih dulu sebagai pengganti keberhasilan mutation;
- CODEX-017 now implements this invariant for final rejected imports: the rejected attempt and `IMPORT_REJECTED` append share one transaction and both roll back if audit persistence fails. Other business mutations remain separately controlled.
- CODEX-018 implements the accepted side of the invariant: snapshot acceptance, active-pointer CAS, attempt finalization, optional revised confirmation audit, and mandatory `IMPORT_ACCEPTED` append share one SQLite transaction. Either audit failure rolls back the complete activation.

## Bounded Query Contract

Query audit mendukung filter:

- actor user ID;
- event type;
- entity type dan optional entity ID;
- correlation ID;
- inclusive `occurredFrom` / `occurredTo` dalam canonical ISO timestamp.

Hasil selalu newest-first menggunakan `occurred_at DESC, id DESC`. Default page size adalah 25, maksimum 100, dengan non-negative offset. Query memakai parameterized SQL dan tidak menyediakan unbounded export.

## Schema and Migration Assessment

Tabel `audit_events` yang sudah ada memadai untuk foundation ini: typed event, actor FK/role snapshot, server occurrence time, outcome, correlation, optional entity reference, dan structured JSON context. Karena itu CODEX-011 tidak membuat schema atau migration baru.

Kolom actor pada physical schema tetap nullable untuk kompatibilitas foundation persistence yang sudah dibuat, tetapi `AuditService` CODEX-011 mewajibkan authenticated actor untuk seluruh write.

## Verification and Remaining Condition

Fast SQLite integration tests memverifikasi persistence, seluruh taxonomy, trusted actor, structured context, append-only triggers, query/filter/pagination, ordering, dan sanitized failure. D1 adapter belum diaktifkan ke runtime.

`TF-008-001` tetap terbuka: local Wrangler/workerd pada Windows host ini berhenti dengan access violation `0xc0000005`. D1 runtime execution harus diverifikasi pada compatible host sebelum route integration atau production cutover.
