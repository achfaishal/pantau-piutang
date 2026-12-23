# Follow-Up Due-State & Queue Engine

Status:

```text
IMPLEMENTED OPERATIONAL READ-MODEL FOUNDATION
WITH D1 RUNTIME CUTOVER CONDITION
```

## Scope

CODEX-021 menyediakan read model per invoice untuk menjawab invoice current overdue mana yang perlu perhatian follow-up sekarang. Foundation ini tidak merekam follow-up, tidak mengubah ERP state, tidak menulis audit, tidak membaca contact, dan belum dihubungkan ke Worker atau UI.

## Financial / Operational Boundary

Financial truth hanya berasal dari trusted CODEX-019 `getActiveAgingState()` projection. CODEX-021 tidak membaca active pointer, snapshot rows, atau menghitung aging sendiri. Operational truth hanya berasal dari durable `follow_up_activities` dan `follow_up_invoice_results`.

```text
CODEX-019 overdueDefault
+ bounded follow-up history by exact fcnoinv
→ effective per-invoice history
→ due-state at explicit currentBusinessDate
```

Financial aging tetap dihitung terhadap Snapshot Date. Operational scheduling dibandingkan terhadap explicit `currentBusinessDate`; tidak ada pembacaan system clock.

## Eligibility

Hanya invoice pada active accepted snapshot dengan `fnsaldo > 0` dan `agingDays > 0` yang dievaluasi. Karena input eligibility menggunakan `overdueDefault` CODEX-019:

- Due Today tidak masuk;
- Not Yet Due tidak masuk;
- zero outstanding tidak masuk;
- invoice yang hilang dari active snapshot tidak masuk, tetapi history-nya tidak dihapus;
- active snapshot tanpa positive outstanding tetap menghasilkan state `ACTIVE_SNAPSHOT` dengan queue kosong;
- tidak adanya active snapshot menghasilkan state eksplisit `NO_ACTIVE_SNAPSHOT`.

## Due-State Contract

| Effective operational state | Queue result |
|---|---|
| Belum pernah di-follow-up | due, `NEVER_FOLLOWED_UP` |
| Next Follow-Up sesudah current business date | not due, `SCHEDULED_FUTURE` |
| Next Follow-Up sama dengan current business date | due today, tidak late |
| Next Follow-Up sebelum current business date | due, `LATE`; tanggal persisted tidak digeser |

`NO_RESPONSE` dan `NO_CLEAR_RESPONSE` harus sudah mempunyai persisted Next Follow-Up. Read model tidak menghitung atau memperbaiki tanggal tersebut. `DISPUTE_ISSUE`/`OTHER` membutuhkan note; schedule persisted digunakan apa adanya. Impossible state gagal tertutup sebagai operational integrity error.

## PTP

`PROMISE_TO_PAY` harus mempunyai Promise Date dan Next Follow-Up yang sama.

- Promise Date hari ini: due dengan `PTP_DUE_TODAY` dan flag `JANJI_BAYAR_HARI_INI`;
- Promise Date sudah lewat sementara ERP masih outstanding: due + late dengan `PTP_DATE_PASSED_OUTSTANDING`;
- Promise Date di masa depan: `SCHEDULED_FUTURE`, tidak dihubungi lebih awal hanya karena invoice overdue.

Semua status tersebut operational. Outstanding tetap merupakan nilai exact dari ERP projection.

## CLAIMED_PAID

`CLAIMED_PAID` selalu mempertahankan current ERP outstanding dan menambahkan `NEEDS_VERIFICATION`.

- `dueForFollowUp` dan `verificationDue` adalah dua dimensi terpisah;
- `CLAIMED_PAID` current-outstanding selalu mempunyai `needsVerification = true` dan `dueForFollowUp = false`;
- tanpa Next Check Date: `verificationDue = true`, `verificationLate = false`, tanpa membuat tanggal otomatis;
- Next Check Date future: verification belum due;
- Next Check Date hari ini: verification due dan tidak late;
- Next Check Date terlewat: verification due + late; persisted date tidak digeser.

### RESOLVED / LOCKED — IF-021-001

Customer Follow-Up Queue menjawab apakah customer perlu dihubungi sekarang. Needs Verification Queue menjawab apakah admin perlu mengecek ERP sekarang. `CLAIMED_PAID` tanpa Next Check Date masuk Needs Verification Queue segera, bukan Customer Follow-Up Queue.

`next_follow_up_date` yang sudah tersedia pada persistence dibaca sebagai Next Check Date khusus effective result `CLAIMED_PAID`; schema baru tidak diperlukan.

## Effective History and Corrections

History diselesaikan tepat satu kali per invoice:

- satu result per activity/invoice;
- `supersedes_activity_id` membentuk correction lineage;
- correction target harus mempunyai result untuk invoice yang sama;
- correction branch, cycle, missing target, atau duplicate activity-result gagal tertutup;
- terminal lineage terbaru dipilih deterministic berdasarkan persisted activity time, creation time, activity ID, lalu result ID;
- correction result membawa new value, actor (`performed_by_user_id`), timestamp, dan correction reason/context (`follow_up_activities.note`);
- effective projection membawa canonical root-communication `businessDate`; correction wajib mewarisinya, legacy lineage tetap `NULL`, dan conflicting lineage date gagal tertutup;
- row lama tidak diubah atau dihapus.

Karena resolution dilakukan per invoice, satu activity multi-invoice dapat memiliki effective outcome berbeda setelah correction parsial.

## Reimport, Missing, and Reopened Invoices

Lookup memakai stable exact `fcnoinv`, bukan snapshot row ID. Reimport/new active snapshot tidak mereset history. Invoice yang missing keluar dari queue tanpa penghapusan history. Jika invoice muncul kembali outstanding dan overdue, preserved effective history kembali digabungkan dengan current financial state; tidak ada automatic completion atau reset.

## Freshness

FRESH/STALE object dari CODEX-019 diteruskan tanpa recalculation. Snapshot stale tidak otomatis memblokir seluruh queue dan tidak memajukan financial aging. UI/runtime kelak harus menampilkan stale state secara jelas.

## Query and Ordering

SQL repository hanya membaca history untuk active-overdue invoice IDs, dengan chunk maksimum 200 ID per query. Tidak ada query per invoice, full-history scan, contact join, atau write.

Customer Follow-Up Queue hanya berisi `dueForFollowUp = true`. Overdue-but-not-customer-due berada di `notCurrentlyDue`. Needs Verification Queue hanya berisi item dengan `needsVerification = true` dan `verificationDue = true`; future verification berada di `verificationNotCurrentlyDue`.

Ordering adalah technical presentation order, bukan business scoring baru:

1. late first;
2. antar-late: oldest persisted Next Follow-Up first;
3. due today;
4. never-followed;
5. untuk operational state setara: oldest financial overdue, lalu exact `fcnoinv`.

Needs Verification Queue menggunakan technical order terpisah:

1. late verification, oldest Next Check Date first;
2. Next Check Date hari ini;
3. null Next Check Date yang immediately due;
4. oldest financial overdue;
5. exact `fcnoinv`.

## Verification

Automated coverage mencakup never-followed, future/today/late, eligibility exclusions, missing history, PTP, empat timing CLAIMED_PAID, customer/verification queue separation, correction into/away from CLAIMED_PAID, root Business Date propagation and lineage consistency, multi-invoice activity, reimport/reopened invoice, STALE propagation, deterministic ordering/date behavior, no-active/active-zero distinction, fail-closed integrity, 450-invoice projection, serta 401-ID SQL chunking.

## Deferred

- automatic payment verification;
- Worker routes, UI, and runtime cutover;
- hosted D1 transaction/cutover evidence.
- D1 runtime execution evidence (`TF-008-001`, `TF-018-001`).
