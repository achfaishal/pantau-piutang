import {
  FOLLOW_UP_QUEUE_ERROR_CODES,
  type EffectiveFollowUpState,
  type FollowUpHistoryRecord,
  type FollowUpQueueFailure,
} from "./types.js";

function compareExactText(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function failure(message: string): FollowUpQueueFailure {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR,
      message,
    }),
  });
}

export type EffectiveHistoryResult =
  | Readonly<{ ok: true; value: EffectiveFollowUpState | null }>
  | FollowUpQueueFailure;

export function resolveEffectiveFollowUpHistory(
  records: readonly FollowUpHistoryRecord[],
): EffectiveHistoryResult {
  if (records.length === 0) return Object.freeze({ ok: true, value: null });

  const invoiceId = records[0]!.invoiceId;
  const byActivity = new Map<string, FollowUpHistoryRecord>();
  for (const record of records) {
    if (record.invoiceId !== invoiceId) {
      return failure("Effective follow-up resolution received multiple invoice identities.");
    }
    if (byActivity.has(record.activityId)) {
      return failure("An invoice has multiple results for one follow-up activity.");
    }
    byActivity.set(record.activityId, record);
  }

  const rootByActivity = new Map<string, FollowUpHistoryRecord>();
  for (const record of records) {
    const visited = new Set<string>();
    let current: FollowUpHistoryRecord | undefined = record;
    while (current !== undefined && current.supersedesActivityId !== null) {
      if (visited.has(current.activityId)) {
        return failure("Follow-up correction history contains a cycle.");
      }
      visited.add(current.activityId);
      current = byActivity.get(current.supersedesActivityId);
    }
    if (current === undefined) {
      return failure("Follow-up correction chain is incomplete for its root communication.");
    }
    rootByActivity.set(record.activityId, current);
    if (record.businessDate !== current.businessDate) {
      return failure("Follow-up correction lineage has conflicting Business Dates.");
    }
  }

  const correctionByTarget = new Map<string, FollowUpHistoryRecord>();
  for (const record of records) {
    if (record.supersedesActivityId === null) continue;
    if (!byActivity.has(record.supersedesActivityId)) {
      return failure("A follow-up correction does not reference a prior result for the same invoice.");
    }
    if (correctionByTarget.has(record.supersedesActivityId)) {
      return failure("Follow-up correction history branches ambiguously for one invoice.");
    }
    correctionByTarget.set(record.supersedesActivityId, record);
  }

  const terminals = records.filter((record) => !correctionByTarget.has(record.activityId));
  if (terminals.length === 0) return failure("Follow-up correction history has no effective terminal result.");
  terminals.sort((left, right) =>
    compareExactText(left.activityAt, right.activityAt) ||
    compareExactText(left.createdAt, right.createdAt) ||
    compareExactText(left.activityId, right.activityId) ||
    compareExactText(left.resultId, right.resultId));
  const effective = terminals[terminals.length - 1]!;

  let correctionDepth = 0;
  const correctionVisited = new Set<string>();
  let current: FollowUpHistoryRecord | undefined = effective;
  while (current.supersedesActivityId !== null) {
    if (correctionVisited.has(current.activityId)) {
      return failure("Follow-up correction history contains a cycle.");
    }
    correctionVisited.add(current.activityId);
    correctionDepth += 1;
    current = byActivity.get(current.supersedesActivityId);
    if (current === undefined) {
      return failure("Follow-up correction chain is incomplete for the effective result.");
    }
  }

  const root = rootByActivity.get(effective.activityId);
  if (root === undefined) {
    return failure("Follow-up correction root communication could not be resolved.");
  }

  return Object.freeze({ ok: true, value: Object.freeze({
    ...effective,
    businessDate: root.businessDate,
    rootActivityId: root.activityId,
    correctionApplied: correctionDepth > 0,
    correctionDepth,
  }) });
}
