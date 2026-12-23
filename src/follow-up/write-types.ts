import type { AuthResult } from "../auth/auth-result.js";
import type { AuthenticatedUser } from "../auth/types.js";
import type { AuditRepository } from "../audit/types.js";
import type { DateOnly } from "../domain/shared/date-only.js";
import type { InvoiceId } from "../domain/shared/identifiers.js";
import type { FollowUpHistoryLoadResult, FollowUpOutcome } from "./types.js";

export type FollowUpResultInput = Readonly<{
  outcome: FollowUpOutcome;
  note?: unknown;
  promiseDate?: unknown;
  nextCheckDate?: unknown;
  nextFollowUpDate?: unknown;
  continuedActionRequired?: unknown;
}>;

export type PerInvoiceFollowUpInput = FollowUpResultInput & Readonly<{ invoiceId: unknown }>;

export type RecordFollowUpInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  invoiceIds: readonly unknown[];
  businessDate: unknown;
  occurredAt: unknown;
  proceedAfterRecentWarning?: unknown;
  defaultResult?: FollowUpResultInput;
  perInvoiceResults?: readonly PerInvoiceFollowUpInput[];
}>;

export type CorrectFollowUpInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  targetActivityId: unknown;
  invoiceId: unknown;
  businessDate: unknown;
  occurredAt: unknown;
  reason: unknown;
  correctedResult: FollowUpResultInput;
}>;

export type CurrentFollowUpTarget = Readonly<{
  invoiceId: string;
  customerId: string;
  outstanding: string;
  dueDate: DateOnly;
}>;

export type PersistedFollowUpReference = Readonly<{
  invoiceIdentityId: string;
  snapshotInvoiceId: string;
  customerRecordId: string;
  invoiceId: string;
  customerId: string;
}>;

export type FollowUpActivityWrite = Readonly<{
  id: string;
  performedByUserId: string;
  customerRecordId: string;
  activityAt: string;
  businessDate: DateOnly | null;
  snapshotId: string;
  supersedesActivityId: string | null;
  note: string | null;
}>;

export type FollowUpResultWrite = Readonly<{
  id: string;
  activityId: string;
  invoiceIdentityId: string;
  snapshotInvoiceId: string;
  outcome: FollowUpOutcome;
  note: string | null;
  promiseDate: DateOnly | null;
  nextFollowUpDate: DateOnly | null;
  outstandingAtContact: string;
  dueDateAtContact: DateOnly;
}>;

export type CorrectionTarget = PersistedFollowUpReference & Readonly<{
  activityId: string;
  resultId: string;
  hasCorrectionBranch: boolean;
  businessDate: DateOnly | null;
  lineageBusinessDateConsistent: boolean;
}>;

export interface FollowUpWriteTransaction {
  readonly auditRepository: AuditRepository;
  activeSnapshotMatches(snapshotId: string, revision: number): Promise<boolean>;
  loadCurrentReferences(snapshotId: string, invoiceIds: readonly string[]): Promise<readonly PersistedFollowUpReference[]>;
  loadCorrectionTarget(activityId: string, invoiceId: string): Promise<CorrectionTarget | null>;
  loadSameBusinessDateHistory(
    invoiceIds: readonly InvoiceId[],
    businessDate: DateOnly,
  ): Promise<FollowUpHistoryLoadResult>;
  insertActivity(activity: FollowUpActivityWrite): Promise<void>;
  insertResults(results: readonly FollowUpResultWrite[]): Promise<void>;
}

export interface FollowUpWriteRepository {
  transaction<T>(work: (transaction: FollowUpWriteTransaction) => Promise<T>): Promise<T>;
}

export const FOLLOW_UP_WRITE_ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  INVALID_INPUT: "INVALID_INPUT",
  INVALID_RESULT: "INVALID_RESULT",
  INVOICE_NOT_CURRENT: "INVOICE_NOT_CURRENT",
  CUSTOMER_CONTEXT_MISMATCH: "CUSTOMER_CONTEXT_MISMATCH",
  STALE_FINANCIAL_CONTEXT: "STALE_FINANCIAL_CONTEXT",
  CORRECTION_TARGET_INVALID: "CORRECTION_TARGET_INVALID",
  OPERATIONAL_INTEGRITY_ERROR: "OPERATIONAL_INTEGRITY_ERROR",
  PERSISTENCE_FAILED: "PERSISTENCE_FAILED",
});

export type FollowUpWriteFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: string; message: string }>;
}>;

export const FOLLOW_UP_WRITE_STATUSES = Object.freeze({
  RECORDED: "RECORDED",
  RECENT_FOLLOW_UP_WARNING: "RECENT_FOLLOW_UP_WARNING",
});

export type RecentFollowUpWarning = Readonly<{
  code: "RECENT_FOLLOW_UP_WARNING";
  invoiceId: string;
  businessDate: DateOnly;
  previousCommunicationActivityId: string;
  effectiveActivityId: string;
  effectiveResultId: string;
  effectiveOutcome: FollowUpOutcome;
  correctionApplied: boolean;
}>;

export type FollowUpWriteSuccess = Readonly<{
  ok: true;
  value: Readonly<{
    status: "RECORDED";
    activityId: string;
    resultIds: readonly string[];
    invoiceIds: readonly string[];
    warnings: readonly RecentFollowUpWarning[];
  }>;
}>;

export type FollowUpWriteWarning = Readonly<{
  ok: true;
  value: Readonly<{
    status: "RECENT_FOLLOW_UP_WARNING";
    businessDate: DateOnly;
    warnedInvoiceIds: readonly string[];
    warnings: readonly RecentFollowUpWarning[];
  }>;
}>;

export type FollowUpWriteResult = FollowUpWriteSuccess | FollowUpWriteWarning | FollowUpWriteFailure;
