import { compareDateOnly, type DateOnly } from "../domain/shared/date-only.js";
import type { ActiveOutstandingInvoice, SnapshotFreshness } from "../aging/types.js";
import {
  FOLLOW_UP_DUE_REASONS,
  FOLLOW_UP_OPERATIONAL_FLAGS,
  FOLLOW_UP_OPERATIONAL_STATES,
  FOLLOW_UP_OUTCOMES,
  FOLLOW_UP_QUEUE_ERROR_CODES,
  FOLLOW_UP_VERIFICATION_REASONS,
  type EffectiveFollowUpState,
  type FollowUpOperationalFlag,
  type FollowUpQueueFailure,
  type FollowUpQueueItem,
} from "./types.js";

export type InvoiceDueStateResult =
  | Readonly<{
      ok: true;
      value: FollowUpQueueItem;
    }>
  | FollowUpQueueFailure;

function failure(message: string): FollowUpQueueFailure {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR,
      message,
    }),
  });
}

function item(
  invoice: ActiveOutstandingInvoice,
  freshness: SnapshotFreshness,
  effective: EffectiveFollowUpState | null,
  due: Readonly<{
    dueForFollowUp: boolean;
    dueReason: FollowUpQueueItem["dueReason"];
    operationalState: FollowUpQueueItem["operationalState"];
    lateFollowUp: boolean;
    flags?: readonly FollowUpOperationalFlag[];
    needsVerification?: boolean;
    verificationDue?: boolean;
    verificationLate?: boolean;
    verificationReason?: FollowUpQueueItem["verificationReason"];
  }>,
): FollowUpQueueItem {
  return Object.freeze({
    invoiceId: invoice.invoiceId,
    customerId: invoice.customerId,
    snapshotDate: invoice.snapshotDate,
    outstanding: invoice.outstanding,
    dueDate: invoice.dueDate,
    agingDays: invoice.agingDays,
    agingBucket: invoice.agingBucket,
    financialFreshness: freshness,
    lastFollowUpAt: effective?.activityAt ?? null,
    latestResult: effective?.outcome ?? null,
    nextFollowUpDate: effective?.outcome === FOLLOW_UP_OUTCOMES.CLAIMED_PAID
      ? null
      : effective?.nextFollowUpDate ?? null,
    promiseDate: effective?.promiseDate ?? null,
    correctionApplied: effective?.correctionApplied ?? false,
    dueForFollowUp: due.dueForFollowUp,
    dueReason: due.dueReason,
    operationalState: due.operationalState,
    lateFollowUp: due.lateFollowUp,
    operationalFlags: Object.freeze([...(due.flags ?? [])]),
    needsVerification: due.needsVerification ?? false,
    verificationDue: due.verificationDue ?? false,
    verificationLate: due.verificationLate ?? false,
    verificationReason: due.verificationReason ?? null,
    nextCheckDate: effective?.outcome === FOLLOW_UP_OUTCOMES.CLAIMED_PAID
      ? effective.nextFollowUpDate
      : null,
  });
}

function scheduledState(
  invoice: ActiveOutstandingInvoice,
  freshness: SnapshotFreshness,
  effective: EffectiveFollowUpState,
  currentBusinessDate: DateOnly,
  flags: readonly FollowUpOperationalFlag[],
): InvoiceDueStateResult {
  const nextDate = effective.nextFollowUpDate;
  if (nextDate === null) {
    return Object.freeze({ ok: true, value: item(invoice, freshness, effective, {
      dueForFollowUp: false,
      dueReason: null,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.NO_PENDING_FOLLOW_UP,
      lateFollowUp: false,
      flags,
    }) });
  }
  const comparison = compareDateOnly(nextDate, currentBusinessDate);
  const ptp = effective.outcome === FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY;
  if (comparison > 0) {
    return Object.freeze({ ok: true, value: item(invoice, freshness, effective, {
      dueForFollowUp: false,
      dueReason: null,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.SCHEDULED_FUTURE,
      lateFollowUp: false,
      flags,
    }) });
  }
  if (comparison === 0) {
    const ptpFlags = ptp
      ? [...flags, FOLLOW_UP_OPERATIONAL_FLAGS.JANJI_BAYAR_HARI_INI]
      : flags;
    return Object.freeze({ ok: true, value: item(invoice, freshness, effective, {
      dueForFollowUp: true,
      dueReason: ptp
        ? FOLLOW_UP_DUE_REASONS.PTP_DUE_TODAY
        : FOLLOW_UP_DUE_REASONS.NEXT_FOLLOW_UP_TODAY,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.DUE_TODAY,
      lateFollowUp: false,
      flags: ptpFlags,
    }) });
  }
  const ptpFlags = ptp
    ? [...flags, FOLLOW_UP_OPERATIONAL_FLAGS.PTP_DATE_PASSED_OUTSTANDING]
    : flags;
  return Object.freeze({ ok: true, value: item(invoice, freshness, effective, {
    dueForFollowUp: true,
    dueReason: ptp
      ? FOLLOW_UP_DUE_REASONS.PTP_DATE_PASSED_OUTSTANDING
      : FOLLOW_UP_DUE_REASONS.NEXT_FOLLOW_UP_OVERDUE,
    operationalState: FOLLOW_UP_OPERATIONAL_STATES.LATE,
    lateFollowUp: true,
    flags: ptpFlags,
  }) });
}

function claimedPaidVerificationState(
  invoice: ActiveOutstandingInvoice,
  freshness: SnapshotFreshness,
  effective: EffectiveFollowUpState,
  currentBusinessDate: DateOnly,
): InvoiceDueStateResult {
  const nextCheckDate = effective.nextFollowUpDate;
  const comparison = nextCheckDate === null
    ? 0
    : compareDateOnly(nextCheckDate, currentBusinessDate);
  return Object.freeze({ ok: true, value: item(invoice, freshness, effective, {
    dueForFollowUp: false,
    dueReason: null,
    operationalState: FOLLOW_UP_OPERATIONAL_STATES.NO_PENDING_FOLLOW_UP,
    lateFollowUp: false,
    flags: [FOLLOW_UP_OPERATIONAL_FLAGS.NEEDS_VERIFICATION],
    needsVerification: true,
    verificationDue: nextCheckDate === null || comparison <= 0,
    verificationLate: nextCheckDate !== null && comparison < 0,
    verificationReason: FOLLOW_UP_VERIFICATION_REASONS.CLAIMED_PAID_NEEDS_VERIFICATION,
  }) });
}

export function evaluateFollowUpDueState(
  invoice: ActiveOutstandingInvoice,
  freshness: SnapshotFreshness,
  effective: EffectiveFollowUpState | null,
  currentBusinessDate: DateOnly,
): InvoiceDueStateResult {
  if (invoice.agingDays <= 0) {
    return failure("Follow-up due-state evaluation requires a current overdue invoice.");
  }
  if (effective === null) {
    return Object.freeze({ ok: true, value: item(invoice, freshness, null, {
      dueForFollowUp: true,
      dueReason: FOLLOW_UP_DUE_REASONS.NEVER_FOLLOWED_UP,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.NEVER_FOLLOWED_UP,
      lateFollowUp: false,
    }) });
  }
  if (effective.customerId !== invoice.customerId) {
    return failure("Effective follow-up history customer does not match current invoice identity.");
  }

  if (
    (effective.outcome === FOLLOW_UP_OUTCOMES.DISPUTE_ISSUE ||
      effective.outcome === FOLLOW_UP_OUTCOMES.OTHER) &&
    (effective.note === null || effective.note.trim().length === 0)
  ) {
    return failure("Effective dispute/other follow-up result is missing mandatory notes.");
  }
  if (
    (effective.outcome === FOLLOW_UP_OUTCOMES.NO_RESPONSE ||
      effective.outcome === FOLLOW_UP_OUTCOMES.NO_CLEAR_RESPONSE) &&
    effective.nextFollowUpDate === null
  ) {
    return failure("Effective no-response result is missing its required Next Follow-Up date.");
  }
  if (effective.outcome === FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY) {
    if (
      effective.promiseDate === null ||
      effective.nextFollowUpDate === null ||
      compareDateOnly(effective.promiseDate, effective.nextFollowUpDate) !== 0
    ) {
      return failure("Effective Promise to Pay must have equal Promise and Next Follow-Up dates.");
    }
    return scheduledState(invoice, freshness, effective, currentBusinessDate, []);
  }
  if (effective.outcome === FOLLOW_UP_OUTCOMES.CLAIMED_PAID) {
    return claimedPaidVerificationState(invoice, freshness, effective, currentBusinessDate);
  }
  return scheduledState(invoice, freshness, effective, currentBusinessDate, []);
}
