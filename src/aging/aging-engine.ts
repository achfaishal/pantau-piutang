import {
  WEEKDAYS,
  addCalendarDays,
  compareDateOnly,
  differenceInCalendarDays,
  getDayOfWeek,
  type DateOnly,
} from "../domain/shared/date-only.js";
import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "../domain/shared/domain-result.js";
import { parseExactDecimal, type ExactDecimal } from "../domain/shared/exact-decimal.js";
import {
  ACTIVE_AGING_ERROR_CODES,
  AGING_BUCKETS,
  SNAPSHOT_FRESHNESS,
  type ActiveAcceptedSnapshot,
  type ActiveAgingState,
  type ActiveOutstandingInvoice,
  type AgingBucket,
  type AgingSummary,
  type SnapshotFreshness,
} from "./types.js";

const parsedZero = parseExactDecimal("0");
if (!parsedZero.ok) throw new Error("ExactDecimal zero initialization failed.");
const ZERO = parsedZero.value;

function compareExactText(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function classifyAgingBucket(agingDays: number): AgingBucket {
  if (!Number.isSafeInteger(agingDays)) {
    throw new RangeError("Aging days must be a safe integer.");
  }
  if (agingDays < 0) return AGING_BUCKETS.NOT_YET_DUE;
  if (agingDays === 0) return AGING_BUCKETS.DUE_TODAY;
  if (agingDays <= 30) return AGING_BUCKETS.OVERDUE_1_30;
  if (agingDays <= 60) return AGING_BUCKETS.OVERDUE_31_60;
  if (agingDays <= 90) return AGING_BUCKETS.OVERDUE_61_90;
  return AGING_BUCKETS.OVERDUE_GT_90;
}

export function calculateAging(
  snapshotDate: DateOnly,
  dueDate: DateOnly,
): Readonly<{ agingDays: number; agingBucket: AgingBucket }> {
  const agingDays = differenceInCalendarDays(snapshotDate, dueDate);
  return Object.freeze({ agingDays, agingBucket: classifyAgingBucket(agingDays) });
}

export function countOperationalDaysAfter(
  startExclusive: DateOnly,
  endInclusive: DateOnly,
): DomainResult<number> {
  const calendarDays = differenceInCalendarDays(endInclusive, startExclusive);
  if (calendarDays < 0) {
    return domainFailure(
      "CONFLICT",
      ACTIVE_AGING_ERROR_CODES.CURRENT_DATE_BEFORE_SNAPSHOT_DATE,
      "Current business date cannot precede the active Snapshot Date.",
    );
  }

  const completeWeeks = Math.floor(calendarDays / 7);
  let operationalDays = completeWeeks * 6;
  const remainingDays = calendarDays % 7;
  for (let offset = 1; offset <= remainingDays; offset += 1) {
    const candidate = addCalendarDays(startExclusive, offset);
    if (!candidate.ok) return candidate;
    if (getDayOfWeek(candidate.value) !== WEEKDAYS.SUNDAY) operationalDays += 1;
  }
  return domainSuccess(operationalDays);
}

export function calculateSnapshotFreshness(
  snapshotDate: DateOnly,
  currentBusinessDate: DateOnly,
): DomainResult<SnapshotFreshness> {
  const elapsed = countOperationalDaysAfter(snapshotDate, currentBusinessDate);
  if (!elapsed.ok) return elapsed;
  return domainSuccess(Object.freeze({
    status: elapsed.value > 1 ? SNAPSHOT_FRESHNESS.STALE : SNAPSHOT_FRESHNESS.FRESH,
    operationalDaysElapsed: elapsed.value,
  }));
}

export function sortOverdueOldestFirst(
  invoices: readonly ActiveOutstandingInvoice[],
): readonly ActiveOutstandingInvoice[] {
  return Object.freeze(
    invoices
      .filter((invoice) => invoice.agingDays > 0)
      .slice()
      .sort((left, right) =>
        right.agingDays - left.agingDays || compareExactText(left.invoiceId, right.invoiceId)),
  );
}

export function aggregateAging(
  invoices: readonly ActiveOutstandingInvoice[],
): AgingSummary {
  let totalOutstanding: ExactDecimal = ZERO;
  let notYetDueOutstanding: ExactDecimal = ZERO;
  let dueTodayOutstanding: ExactDecimal = ZERO;
  let overdue1To30: ExactDecimal = ZERO;
  let overdue31To60: ExactDecimal = ZERO;
  let overdue61To90: ExactDecimal = ZERO;
  let overdueOver90: ExactDecimal = ZERO;
  let notYetDueCount = 0;
  let dueTodayCount = 0;
  let overdue1To30Count = 0;
  let overdue31To60Count = 0;
  let overdue61To90Count = 0;
  let overdueOver90Count = 0;

  for (const invoice of invoices) {
    totalOutstanding = totalOutstanding.add(invoice.outstanding);
    switch (invoice.agingBucket) {
      case AGING_BUCKETS.NOT_YET_DUE:
        notYetDueOutstanding = notYetDueOutstanding.add(invoice.outstanding);
        notYetDueCount += 1;
        break;
      case AGING_BUCKETS.DUE_TODAY:
        dueTodayOutstanding = dueTodayOutstanding.add(invoice.outstanding);
        dueTodayCount += 1;
        break;
      case AGING_BUCKETS.OVERDUE_1_30:
        overdue1To30 = overdue1To30.add(invoice.outstanding);
        overdue1To30Count += 1;
        break;
      case AGING_BUCKETS.OVERDUE_31_60:
        overdue31To60 = overdue31To60.add(invoice.outstanding);
        overdue31To60Count += 1;
        break;
      case AGING_BUCKETS.OVERDUE_61_90:
        overdue61To90 = overdue61To90.add(invoice.outstanding);
        overdue61To90Count += 1;
        break;
      case AGING_BUCKETS.OVERDUE_GT_90:
        overdueOver90 = overdueOver90.add(invoice.outstanding);
        overdueOver90Count += 1;
        break;
    }
  }

  const overdueOutstanding = overdue1To30
    .add(overdue31To60)
    .add(overdue61To90)
    .add(overdueOver90);
  const overdueCount = overdue1To30Count + overdue31To60Count +
    overdue61To90Count + overdueOver90Count;
  const categoryTotal = notYetDueOutstanding.add(dueTodayOutstanding).add(overdueOutstanding);
  if (!categoryTotal.equals(totalOutstanding)) {
    throw new Error("Aging summary category amounts do not reconcile to total outstanding.");
  }

  return Object.freeze({
    totalOutstanding,
    notYetDueOutstanding,
    dueTodayOutstanding,
    overdueOutstanding,
    bucketOutstanding: Object.freeze({
      overdue1To30,
      overdue31To60,
      overdue61To90,
      overdueOver90,
    }),
    totalCount: invoices.length,
    notYetDueCount,
    dueTodayCount,
    overdueCount,
    bucketCounts: Object.freeze({
      overdue1To30: overdue1To30Count,
      overdue31To60: overdue31To60Count,
      overdue61To90: overdue61To90Count,
      overdueOver90: overdueOver90Count,
    }),
  });
}

export function emptyAgingSummary(): AgingSummary {
  return aggregateAging([]);
}

export function buildActiveAgingState(
  snapshot: ActiveAcceptedSnapshot,
  currentBusinessDate: DateOnly,
): DomainResult<ActiveAgingState> {
  const freshness = calculateSnapshotFreshness(snapshot.snapshotDate, currentBusinessDate);
  if (!freshness.ok) return freshness;

  const seenInvoices = new Set<string>();
  const outstanding: ActiveOutstandingInvoice[] = [];
  for (const invoice of snapshot.invoices) {
    if (seenInvoices.has(invoice.invoiceId)) {
      return domainFailure(
        "CONFLICT",
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
        "Active snapshot contains a duplicate invoice identity.",
      );
    }
    seenInvoices.add(invoice.invoiceId);
    if (compareDateOnly(invoice.invoiceDate, snapshot.snapshotDate) > 0) {
      return domainFailure(
        "CONFLICT",
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
        "Active snapshot contains an Invoice Date after its Snapshot Date.",
      );
    }
    if (compareDateOnly(invoice.dueDate, invoice.invoiceDate) < 0) {
      return domainFailure(
        "CONFLICT",
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
        "Active snapshot contains a Due Date before its Invoice Date.",
      );
    }
    const balanceComparison = invoice.outstanding.compare(ZERO);
    if (balanceComparison < 0) {
      return domainFailure(
        "CONFLICT",
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
        "Active snapshot contains a negative outstanding balance.",
      );
    }
    if (balanceComparison === 0) continue;

    const aging = calculateAging(snapshot.snapshotDate, invoice.dueDate);
    outstanding.push(Object.freeze({
      invoiceId: invoice.invoiceId,
      customerId: invoice.customerId,
      ...(invoice.customerDisplayName === undefined
        ? {}
        : { customerDisplayName: invoice.customerDisplayName }),
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      outstanding: invoice.outstanding,
      snapshotDate: snapshot.snapshotDate,
      agingDays: aging.agingDays,
      agingBucket: aging.agingBucket,
    }));
  }

  outstanding.sort((left, right) => compareExactText(left.invoiceId, right.invoiceId));
  const frozenOutstanding = Object.freeze(outstanding);
  return domainSuccess(Object.freeze({
    status: "ACTIVE_SNAPSHOT",
    snapshot: Object.freeze({
      snapshotId: snapshot.snapshotId,
      snapshotDate: snapshot.snapshotDate,
      snapshotVersion: snapshot.snapshotVersion,
      activeRevision: snapshot.activeRevision,
    }),
    freshness: freshness.value,
    outstanding: frozenOutstanding,
    overdueDefault: sortOverdueOldestFirst(frozenOutstanding),
    summary: aggregateAging(frozenOutstanding),
  }));
}

