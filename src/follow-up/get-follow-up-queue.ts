import { parseDateOnly } from "../domain/shared/date-only.js";
import type { InvoiceId } from "../domain/shared/identifiers.js";
import { evaluateFollowUpDueState } from "./due-state.js";
import { resolveEffectiveFollowUpHistory } from "./effective-history.js";
import {
  FOLLOW_UP_DUE_REASONS,
  FOLLOW_UP_OPERATIONAL_STATES,
  FOLLOW_UP_QUEUE_ERROR_CODES,
  type ActiveAgingReader,
  type FollowUpHistoryReadRepository,
  type FollowUpQueueFailure,
  type FollowUpQueueItem,
  type FollowUpQueueResult,
} from "./types.js";

export type GetFollowUpQueueOptions = Readonly<{
  getActiveAgingState: ActiveAgingReader;
  historyRepository: FollowUpHistoryReadRepository;
}>;

function failure(
  code: FollowUpQueueFailure["error"]["code"],
  message: string,
): FollowUpQueueFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

function compareExactText(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function queueRank(item: FollowUpQueueItem): number {
  if (item.operationalState === FOLLOW_UP_OPERATIONAL_STATES.LATE) return 0;
  if (item.operationalState === FOLLOW_UP_OPERATIONAL_STATES.DUE_TODAY) return 1;
  if (item.dueReason === FOLLOW_UP_DUE_REASONS.NEVER_FOLLOWED_UP) return 2;
  return 3;
}

function sortQueue(items: readonly FollowUpQueueItem[]): readonly FollowUpQueueItem[] {
  return Object.freeze(items.slice().sort((left, right) => {
    const rank = queueRank(left) - queueRank(right);
    if (rank !== 0) return rank;
    if (
      left.operationalState === FOLLOW_UP_OPERATIONAL_STATES.LATE &&
      right.operationalState === FOLLOW_UP_OPERATIONAL_STATES.LATE &&
      left.nextFollowUpDate !== right.nextFollowUpDate
    ) {
      if (left.nextFollowUpDate === null) return 1;
      if (right.nextFollowUpDate === null) return -1;
      return compareExactText(left.nextFollowUpDate, right.nextFollowUpDate);
    }
    return right.agingDays - left.agingDays || compareExactText(left.invoiceId, right.invoiceId);
  }));
}

export function createGetFollowUpQueue(options: GetFollowUpQueueOptions) {
  return async function getFollowUpQueue(
    input: Readonly<{ currentBusinessDate: unknown }>,
  ): Promise<FollowUpQueueResult> {
    const currentBusinessDate = parseDateOnly(input.currentBusinessDate);
    if (!currentBusinessDate.ok) {
      return failure(
        FOLLOW_UP_QUEUE_ERROR_CODES.INVALID_CURRENT_BUSINESS_DATE,
        "Current business date must be a canonical YYYY-MM-DD value.",
      );
    }
    const activeAging = await options.getActiveAgingState(input);
    if (!activeAging.ok) return activeAging;
    if (activeAging.value.status === "NO_ACTIVE_SNAPSHOT") {
      return Object.freeze({ ok: true, value: Object.freeze({
        status: "NO_ACTIVE_SNAPSHOT",
        snapshot: null,
        queue: Object.freeze([]),
        notCurrentlyDue: Object.freeze([]),
        needsVerificationQueue: Object.freeze([]),
        verificationNotCurrentlyDue: Object.freeze([]),
      }) });
    }

    const source = activeAging.value;
    const overdueInvoices = source.overdueDefault;
    let loaded;
    try {
      loaded = await options.historyRepository.loadForInvoiceIds(
        overdueInvoices.map((invoice) => invoice.invoiceId),
      );
    } catch {
      return failure(
        FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_HISTORY_READ_FAILED,
        "Follow-up history could not be read safely.",
      );
    }
    if (!loaded.ok) return loaded;

    const requestedIds = new Set<string>(overdueInvoices.map((invoice) => invoice.invoiceId));
    const recordsByInvoice = new Map<InvoiceId, typeof loaded.value[number][]>();
    for (const record of loaded.value) {
      if (!requestedIds.has(record.invoiceId)) {
        return failure(
          FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR,
          "History repository returned an invoice outside the requested active-overdue set.",
        );
      }
      const records = recordsByInvoice.get(record.invoiceId) ?? [];
      records.push(record);
      recordsByInvoice.set(record.invoiceId, records);
    }

    const queue: FollowUpQueueItem[] = [];
    const notCurrentlyDue: FollowUpQueueItem[] = [];
    const needsVerificationQueue: FollowUpQueueItem[] = [];
    const verificationNotCurrentlyDue: FollowUpQueueItem[] = [];
    for (const invoice of overdueInvoices) {
      const effective = resolveEffectiveFollowUpHistory(recordsByInvoice.get(invoice.invoiceId) ?? []);
      if (!effective.ok) return effective;
      const evaluated = evaluateFollowUpDueState(
        invoice,
        source.freshness,
        effective.value,
        currentBusinessDate.value,
      );
      if (!evaluated.ok) return evaluated;
      if (evaluated.value.dueForFollowUp === true) queue.push(evaluated.value);
      else notCurrentlyDue.push(evaluated.value);
      if (evaluated.value.needsVerification) {
        if (evaluated.value.verificationDue) needsVerificationQueue.push(evaluated.value);
        else verificationNotCurrentlyDue.push(evaluated.value);
      }
    }

    return Object.freeze({ ok: true, value: Object.freeze({
      status: "ACTIVE_SNAPSHOT",
      snapshot: Object.freeze({
        snapshotId: source.snapshot.snapshotId,
        snapshotDate: source.snapshot.snapshotDate,
        snapshotVersion: source.snapshot.snapshotVersion,
        activeRevision: source.snapshot.activeRevision,
        freshness: source.freshness,
      }),
      evaluatedOverdueInvoiceCount: overdueInvoices.length,
      queue: sortQueue(queue),
      notCurrentlyDue: Object.freeze(notCurrentlyDue),
      needsVerificationQueue: sortVerificationQueue(needsVerificationQueue),
      verificationNotCurrentlyDue: Object.freeze(verificationNotCurrentlyDue),
    }) });
  };
}

function verificationRank(item: FollowUpQueueItem): number {
  if (item.verificationLate) return 0;
  if (item.nextCheckDate !== null) return 1;
  return 2;
}

function sortVerificationQueue(
  items: readonly FollowUpQueueItem[],
): readonly FollowUpQueueItem[] {
  return Object.freeze(items.slice().sort((left, right) => {
    const rank = verificationRank(left) - verificationRank(right);
    if (rank !== 0) return rank;
    if (
      left.verificationLate && right.verificationLate &&
      left.nextCheckDate !== right.nextCheckDate
    ) {
      if (left.nextCheckDate === null) return 1;
      if (right.nextCheckDate === null) return -1;
      return compareExactText(left.nextCheckDate, right.nextCheckDate);
    }
    return right.agingDays - left.agingDays || compareExactText(left.invoiceId, right.invoiceId);
  }));
}
