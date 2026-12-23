import type { DateOnly } from "../domain/shared/date-only.js";
import type { ExactDecimal } from "../domain/shared/exact-decimal.js";
import type { CustomerId, InvoiceId } from "../domain/shared/identifiers.js";

export const AGING_BUCKETS = Object.freeze({
  NOT_YET_DUE: "NOT_YET_DUE",
  DUE_TODAY: "DUE_TODAY",
  OVERDUE_1_30: "OVERDUE_1_30",
  OVERDUE_31_60: "OVERDUE_31_60",
  OVERDUE_61_90: "OVERDUE_61_90",
  OVERDUE_GT_90: "OVERDUE_GT_90",
});

export type AgingBucket = (typeof AGING_BUCKETS)[keyof typeof AGING_BUCKETS];

export const SNAPSHOT_FRESHNESS = Object.freeze({
  FRESH: "FRESH",
  STALE: "STALE",
});

export type SnapshotFreshnessStatus =
  (typeof SNAPSHOT_FRESHNESS)[keyof typeof SNAPSHOT_FRESHNESS];

export const ACTIVE_AGING_ERROR_CODES = Object.freeze({
  INVALID_CURRENT_BUSINESS_DATE: "INVALID_CURRENT_BUSINESS_DATE",
  ACTIVE_SNAPSHOT_NOT_FOUND: "ACTIVE_SNAPSHOT_NOT_FOUND",
  ACTIVE_SNAPSHOT_NOT_ACCEPTED: "ACTIVE_SNAPSHOT_NOT_ACCEPTED",
  ACTIVE_SNAPSHOT_DATA_INVALID: "ACTIVE_SNAPSHOT_DATA_INVALID",
  ACTIVE_SNAPSHOT_INTEGRITY_ERROR: "ACTIVE_SNAPSHOT_INTEGRITY_ERROR",
  CURRENT_DATE_BEFORE_SNAPSHOT_DATE: "CURRENT_DATE_BEFORE_SNAPSHOT_DATE",
  READ_PERSISTENCE_FAILED: "READ_PERSISTENCE_FAILED",
});

export type ActiveAgingErrorCode =
  (typeof ACTIVE_AGING_ERROR_CODES)[keyof typeof ACTIVE_AGING_ERROR_CODES];

export type ActiveSnapshotInvoice = Readonly<{
  invoiceId: InvoiceId;
  customerId: CustomerId;
  customerDisplayName?: string;
  invoiceDate: DateOnly;
  dueDate: DateOnly;
  outstanding: ExactDecimal;
}>;

export type ActiveAcceptedSnapshot = Readonly<{
  snapshotId: string;
  snapshotDate: DateOnly;
  snapshotVersion: number;
  activeRevision: number;
  invoices: readonly ActiveSnapshotInvoice[];
}>;

export type ActiveSnapshotLoadResult =
  | Readonly<{ state: "NO_ACTIVE_SNAPSHOT" }>
  | Readonly<{ state: "ACTIVE"; value: ActiveAcceptedSnapshot }>
  | Readonly<{
      state: "ERROR";
      error: Readonly<{ code: ActiveAgingErrorCode; message: string }>;
    }>;

export interface ActiveSnapshotReadRepository {
  loadActiveAcceptedSnapshot(): Promise<ActiveSnapshotLoadResult>;
}

export type ActiveOutstandingInvoice = Readonly<{
  invoiceId: InvoiceId;
  customerId: CustomerId;
  customerDisplayName?: string;
  invoiceDate: DateOnly;
  dueDate: DateOnly;
  outstanding: ExactDecimal;
  snapshotDate: DateOnly;
  agingDays: number;
  agingBucket: AgingBucket;
}>;

export type AgingBucketAmounts = Readonly<{
  overdue1To30: ExactDecimal;
  overdue31To60: ExactDecimal;
  overdue61To90: ExactDecimal;
  overdueOver90: ExactDecimal;
}>;

export type AgingBucketCounts = Readonly<{
  overdue1To30: number;
  overdue31To60: number;
  overdue61To90: number;
  overdueOver90: number;
}>;

export type AgingSummary = Readonly<{
  totalOutstanding: ExactDecimal;
  notYetDueOutstanding: ExactDecimal;
  dueTodayOutstanding: ExactDecimal;
  overdueOutstanding: ExactDecimal;
  bucketOutstanding: AgingBucketAmounts;
  totalCount: number;
  notYetDueCount: number;
  dueTodayCount: number;
  overdueCount: number;
  bucketCounts: AgingBucketCounts;
}>;

export type SnapshotFreshness = Readonly<{
  status: SnapshotFreshnessStatus;
  operationalDaysElapsed: number;
}>;

export type NoActiveAgingState = Readonly<{
  status: "NO_ACTIVE_SNAPSHOT";
  snapshot: null;
  freshness: null;
  outstanding: readonly ActiveOutstandingInvoice[];
  overdueDefault: readonly ActiveOutstandingInvoice[];
  summary: AgingSummary;
}>;

export type ActiveAgingState = Readonly<{
  status: "ACTIVE_SNAPSHOT";
  snapshot: Readonly<{
    snapshotId: string;
    snapshotDate: DateOnly;
    snapshotVersion: number;
    activeRevision: number;
  }>;
  freshness: SnapshotFreshness;
  outstanding: readonly ActiveOutstandingInvoice[];
  overdueDefault: readonly ActiveOutstandingInvoice[];
  summary: AgingSummary;
}>;

export type GetActiveAgingStateSuccess = Readonly<{
  ok: true;
  value: NoActiveAgingState | ActiveAgingState;
}>;

export type GetActiveAgingStateFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: ActiveAgingErrorCode; message: string }>;
}>;

export type GetActiveAgingStateResult =
  | GetActiveAgingStateSuccess
  | GetActiveAgingStateFailure;
