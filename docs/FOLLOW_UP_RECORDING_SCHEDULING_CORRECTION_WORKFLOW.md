# Follow-Up Recording, Scheduling & Correction Workflow

Status:

```text
IMPLEMENTED OPERATIONAL WRITE FOUNDATION
WITH D1 RUNTIME CUTOVER CONDITION
```

## Boundary

CODEX-022 writes operational truth only. It records attributable communication results, scheduling, immutable correction lineage, point-in-time balance/due-date context, and business audit. It never updates `fnsaldo`, ERP dates/payment state, active snapshot, contacts, or WhatsApp state.

## Authorization

- `FOLLOW_UP_RECORD`: `AR_ADMIN` and `AR_SUPERVISOR`;
- `FOLLOW_UP_CORRECT`: `AR_ADMIN` and `AR_SUPERVISOR`.

Both use trusted CODEX-009 authentication plus centralized CODEX-010 `requireCapability`; client actor/role claims are ignored.

## Activity and Per-Invoice Results

One communication creates one `follow_up_activities` row and one `follow_up_invoice_results` row per selected invoice. The activity stores the explicit canonical DateOnly `business_date`; it is never derived from `activity_at` or `created_at`. All selected invoices must be current positive-outstanding invoices from one trusted CODEX-019 active projection and one exact customer. A default result may be combined with per-invoice overrides. The transaction rechecks the active snapshot ID/revision and resolves current persistence references before writing.

## Scheduling Contract

| Result | Notes | Promise Date | Next Follow-Up | Next Check |
|---|---|---|---|---|
| `NO_RESPONSE` | optional | forbidden | derived next operational day | forbidden |
| `NO_CLEAR_RESPONSE` | optional | forbidden | derived next operational day | forbidden |
| `PROMISE_TO_PAY` | optional | required | exactly Promise Date | forbidden |
| `CLAIMED_PAID` | optional | forbidden | none as customer schedule | optional; persisted in the existing scheduling column |
| `DISPUTE_ISSUE` | required | forbidden | required only when explicit continued action is selected | forbidden |
| `OTHER` | required | forbidden | required only when explicit continued action is selected | forbidden |

The pure `deriveFollowUpSchedule` function owns these rules. Monday–Saturday operational cadence reuses `nextOperationalDay`; Friday becomes Saturday and Saturday becomes Monday. No system date or timezone conversion is used for DateOnly scheduling. The contract does not impose a future-only Promise Date restriction because none is LOCKED.

For dispute/other, `continuedActionRequired` is the explicit technical representation of the LOCKED “where continued action is needed” decision. `true` requires an admin-selected Next Follow-Up; `false` forbids one.

## CLAIMED_PAID

Null Next Check is valid. CODEX-021A consequently exposes immediate ERP verification and no automatic customer follow-up. A provided Next Check Date remains verification scheduling. Recording or correction never marks payment verified or changes financial state.

## Atomic Persistence and Audit

Successful recording atomically writes:

```text
follow_up_activity
+ all per-invoice results
+ FOLLOW_UP_RECORDED audit
```

Successful correction atomically writes:

```text
new correction activity linked by supersedes_activity_id
+ corrected per-invoice result
+ FOLLOW_UP_CORRECTED audit
```

Any result/audit failure rolls back the whole unit. Audit context references previous and corrected result IDs plus a controlled reason code; unrestricted note text is not copied into audit metadata.

## Correction

Correction requires a non-blank reason and `FOLLOW_UP_CORRECT`. Historical rows are never updated or deleted. The new activity stores actor, activity/correction timestamp, reason, and lineage to the target activity. The write repository rejects missing/cross-invoice targets and existing same-invoice branches. CODEX-021 resolves the new terminal result as effective.

## Point-in-Time Context

Each result stores the current invoice identity, snapshot invoice reference, active snapshot reference, exact outstanding text, and due date. Contact context remains optional and is not required or mutated.

## Replay and Duplicate/Recent Context

No idempotency-key contract exists; an exact resubmit is not silently deduplicated.

### RESOLVED / LOCKED — IF-022-001

Recent follow-up is exactly:

```text
same invoice
+ same explicit Business Date
→ soft RECENT_FOLLOW_UP_WARNING
```

It is not a rolling timestamp window, deduplication, hard block, or uniqueness rule. Effective correction lineage supplies one prior communication with its corrected effective outcome; correction itself is not another contact. Explicit confirmation may proceed with a second append-only activity.

### RESOLVED — TF-022A-001

Migration `0006_follow_up_business_date` adds nullable `follow_up_activities.business_date` as canonical `YYYY-MM-DD` text plus a non-unique `(business_date, supersedes_activity_id)` lookup index. Existing activities remain `NULL`; no timestamp, audit time, or server time is backfilled. Legacy-null history remains readable but cannot trigger same-date warning.

New normal writes require and persist the explicit Business Date in the same transaction as activity, results, and `FOLLOW_UP_RECORDED`. Correction writes ignore the request date as persisted communication truth and inherit the target/root communication date. Legacy correction lineages stay `NULL`; conflicting lineage dates fail closed as `OPERATIONAL_INTEGRITY_ERROR`.

The bounded warning query uses only selected exact invoice IDs and the requested exact Business Date, follows correction lineage, and returns the current effective corrected outcome. Without `proceedAfterRecentWarning: true`, any warned invoice returns `RECENT_FOLLOW_UP_WARNING` and the complete multi-invoice request writes nothing. Explicit proceed performs the normal append-only write and audit. No unique constraint, dedupe, hard block, or rolling-hour logic exists; concurrent duplicate communications remain possible and auditable by design.

## Verification Evidence

Disposable SQLite tests cover locked scheduling, explicit Business Date persistence independent of timestamps, same-date warning/proceed, different-date behavior, legacy-null exclusion, corrected effective warning context, correction date inheritance, legacy correction `NULL`, lineage-integrity failure, mixed multi-invoice atomicity, non-unique repeat interactions, audit rollback, migration preservation, trusted authorization/current-state checks, correction into claimed-paid with CODEX-021A queue integration, and preservation of financial values/history.

## Deferred

- Worker routes and UI;
- automatic payment verification;
- idempotency-key protocol;
- hosted D1 cutover evidence (`TF-008-001`, `TF-018-001`).
