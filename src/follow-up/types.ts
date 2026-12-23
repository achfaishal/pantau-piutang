import type {
  ActiveAgingErrorCode,
  ActiveAgingState,
  ActiveOutstandingInvoice,
  GetActiveAgingStateResult,
  SnapshotFreshness,
} from "../aging/types.js";
import type { GetActiveAgingStateInput } from "../aging/get-active-aging-state.js";
import type { DateOnly } from "../domain/shared/date-only.js";
import type { CustomerId, InvoiceId } from "../domain/shared/identifiers.js";
import { FOLLOW_UP_OUTCOMES, type FollowUpOutcome } from "../domain/follow-up/outcomes.js";

export { FOLLOW_UP_OUTCOMES, type FollowUpOutcome };

export const FOLLOW_UP_DUE_REASONS = Object.freeze({
  NEVER_FOLLOWED_UP: "NEVER_FOLLOWED_UP",
  NEXT_FOLLOW_UP_TODAY: "NEXT_FOLLOW_UP_TODAY",
  NEXT_FOLLOW_UP_OVERDUE: "NEXT_FOLLOW_UP_OVERDUE",
  PTP_DUE_TODAY: "PTP_DUE_TODAY",
  PTP_DATE_PASSED_OUTSTANDING: "PTP_DATE_PASSED_OUTSTANDING",
});

export type FollowUpDueReason =
  (typeof FOLLOW_UP_DUE_REASONS)[keyof typeof FOLLOW_UP_DUE_REASONS];

export const FOLLOW_UP_OPERATIONAL_STATES = Object.freeze({
  NEVER_FOLLOWED_UP: "NEVER_FOLLOWED_UP",
  SCHEDULED_FUTURE: "SCHEDULED_FUTURE",
  DUE_TODAY: "DUE_TODAY",
  LATE: "LATE",
  NO_PENDING_FOLLOW_UP: "NO_PENDING_FOLLOW_UP",
});

export type FollowUpOperationalState =
  (typeof FOLLOW_UP_OPERATIONAL_STATES)[keyof typeof FOLLOW_UP_OPERATIONAL_STATES];

export const FOLLOW_UP_OPERATIONAL_FLAGS = Object.freeze({
  JANJI_BAYAR_HARI_INI: "JANJI_BAYAR_HARI_INI",
  PTP_DATE_PASSED_OUTSTANDING: "PTP_DATE_PASSED_OUTSTANDING",
  NEEDS_VERIFICATION: "NEEDS_VERIFICATION",
});

export type FollowUpOperationalFlag =
  (typeof FOLLOW_UP_OPERATIONAL_FLAGS)[keyof typeof FOLLOW_UP_OPERATIONAL_FLAGS];

export const FOLLOW_UP_VERIFICATION_REASONS = Object.freeze({
  CLAIMED_PAID_NEEDS_VERIFICATION: "CLAIMED_PAID_NEEDS_VERIFICATION",
});

export type FollowUpVerificationReason =
  (typeof FOLLOW_UP_VERIFICATION_REASONS)[keyof typeof FOLLOW_UP_VERIFICATION_REASONS];

export const FOLLOW_UP_QUEUE_ERROR_CODES = Object.freeze({
  INVALID_CURRENT_BUSINESS_DATE: "INVALID_CURRENT_BUSINESS_DATE",
  FOLLOW_UP_HISTORY_READ_FAILED: "FOLLOW_UP_HISTORY_READ_FAILED",
  FOLLOW_UP_HISTORY_DATA_INVALID: "FOLLOW_UP_HISTORY_DATA_INVALID",
  FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR: "FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR",
});

export type FollowUpQueueOwnErrorCode =
  (typeof FOLLOW_UP_QUEUE_ERROR_CODES)[keyof typeof FOLLOW_UP_QUEUE_ERROR_CODES];
export type FollowUpQueueErrorCode = ActiveAgingErrorCode | FollowUpQueueOwnErrorCode;

export type FollowUpHistoryRecord = Readonly<{
  resultId: string;
  activityId: string;
  supersedesActivityId: string | null;
  invoiceId: InvoiceId;
  customerId: CustomerId;
  performedByUserId: string;
  activityAt: string;
  createdAt: string;
  businessDate: DateOnly | null;
  outcome: FollowUpOutcome;
  activityNote: string | null;
  note: string | null;
  promiseDate: DateOnly | null;
  nextFollowUpDate: DateOnly | null;
}>;

export type EffectiveFollowUpState = FollowUpHistoryRecord & Readonly<{
  rootActivityId: string;
  correctionApplied: boolean;
  correctionDepth: number;
}>;

export type FollowUpHistoryLoadResult =
  | Readonly<{ ok: true; value: readonly FollowUpHistoryRecord[] }>
  | Readonly<{
      ok: false;
      error: Readonly<{ code: FollowUpQueueOwnErrorCode; message: string }>;
    }>;

export interface FollowUpHistoryReadRepository {
  loadForInvoiceIds(invoiceIds: readonly InvoiceId[]): Promise<FollowUpHistoryLoadResult>;
}

export type FollowUpQueueItem = Readonly<{
  invoiceId: InvoiceId;
  customerId: CustomerId;
  snapshotDate: DateOnly;
  outstanding: ActiveOutstandingInvoice["outstanding"];
  dueDate: DateOnly;
  agingDays: number;
  agingBucket: ActiveOutstandingInvoice["agingBucket"];
  financialFreshness: SnapshotFreshness;
  lastFollowUpAt: string | null;
  latestResult: FollowUpOutcome | null;
  nextFollowUpDate: DateOnly | null;
  promiseDate: DateOnly | null;
  correctionApplied: boolean;
  dueForFollowUp: boolean;
  dueReason: FollowUpDueReason | null;
  operationalState: FollowUpOperationalState;
  lateFollowUp: boolean;
  operationalFlags: readonly FollowUpOperationalFlag[];
  needsVerification: boolean;
  verificationDue: boolean;
  verificationLate: boolean;
  verificationReason: FollowUpVerificationReason | null;
  nextCheckDate: DateOnly | null;
}>;

export type FollowUpQueueSnapshotContext = Readonly<{
  snapshotId: string;
  snapshotDate: DateOnly;
  snapshotVersion: number;
  activeRevision: number;
  freshness: SnapshotFreshness;
}>;

export type NoActiveFollowUpQueueState = Readonly<{
  status: "NO_ACTIVE_SNAPSHOT";
  snapshot: null;
  queue: readonly FollowUpQueueItem[];
  notCurrentlyDue: readonly FollowUpQueueItem[];
  needsVerificationQueue: readonly FollowUpQueueItem[];
  verificationNotCurrentlyDue: readonly FollowUpQueueItem[];
}>;

export type ActiveFollowUpQueueState = Readonly<{
  status: "ACTIVE_SNAPSHOT";
  snapshot: FollowUpQueueSnapshotContext;
  evaluatedOverdueInvoiceCount: number;
  queue: readonly FollowUpQueueItem[];
  notCurrentlyDue: readonly FollowUpQueueItem[];
  needsVerificationQueue: readonly FollowUpQueueItem[];
  verificationNotCurrentlyDue: readonly FollowUpQueueItem[];
}>;

export type FollowUpQueueState = NoActiveFollowUpQueueState | ActiveFollowUpQueueState;

export type FollowUpQueueFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: FollowUpQueueErrorCode; message: string }>;
}>;

export type FollowUpQueueResult =
  | Readonly<{ ok: true; value: FollowUpQueueState }>
  | FollowUpQueueFailure;

export type ActiveAgingReader = (
  input: GetActiveAgingStateInput,
) => Promise<GetActiveAgingStateResult>;

export type TrustedActiveAgingState = ActiveAgingState;
