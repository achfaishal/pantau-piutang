import type { DateOnly } from "../shared/date-only.js";
import type { CustomerId, InvoiceId } from "../shared/identifiers.js";
import type { ImportCandidate, NormalizedErpRow } from "../import/contracts.js";

export const RECONCILIATION_FINDING_TYPES = {
  FINANCIAL_CHANGED: "FINANCIAL_CHANGED",
  INVOICE_DATE_CHANGED: "INVOICE_DATE_CHANGED",
  DUE_DATE_CHANGED: "DUE_DATE_CHANGED",
  NO_LONGER_OUTSTANDING: "NO_LONGER_OUTSTANDING",
  OUTSTANDING_REOPENED: "OUTSTANDING_REOPENED",
  MISSING_FROM_IMPORT: "MISSING_FROM_IMPORT",
} as const;

export type ReconciliationFindingType =
  (typeof RECONCILIATION_FINDING_TYPES)[keyof typeof RECONCILIATION_FINDING_TYPES];

export const RECONCILIATION_FINDING_TYPE_ORDER = Object.freeze([
  RECONCILIATION_FINDING_TYPES.FINANCIAL_CHANGED,
  RECONCILIATION_FINDING_TYPES.INVOICE_DATE_CHANGED,
  RECONCILIATION_FINDING_TYPES.DUE_DATE_CHANGED,
  RECONCILIATION_FINDING_TYPES.NO_LONGER_OUTSTANDING,
  RECONCILIATION_FINDING_TYPES.OUTSTANDING_REOPENED,
  RECONCILIATION_FINDING_TYPES.MISSING_FROM_IMPORT,
] as const);

export const RECONCILIATION_FINANCIAL_FIELDS = Object.freeze([
  "fnthrg",
  "fnongkir",
  "fnpisau",
  "fndp",
  "fntbyr",
  "fnsaldo",
] as const);

export type ReconciliationFinancialField =
  (typeof RECONCILIATION_FINANCIAL_FIELDS)[number];

export type ReconciliationSnapshot = Readonly<{
  snapshotDate: DateOnly;
  rows: readonly NormalizedErpRow[];
}>;

export type ReconciliationSnapshotInput = Readonly<{
  snapshotDate: unknown;
  rows: readonly NormalizedErpRow[];
}>;

type FindingIdentity = Readonly<{
  invoiceId: InvoiceId;
  customerId: CustomerId;
}>;

export type FinancialChangedFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.FINANCIAL_CHANGED;
  detail: Readonly<{
    changedFields: readonly Readonly<{
      field: ReconciliationFinancialField;
      previous: string;
      current: string;
    }>[];
  }>;
}>;

export type InvoiceDateChangedFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.INVOICE_DATE_CHANGED;
  detail: Readonly<{
    previousInvoiceDate: DateOnly;
    currentInvoiceDate: DateOnly;
  }>;
}>;

export type DueDateChangedFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.DUE_DATE_CHANGED;
  detail: Readonly<{
    previousDueDate: DateOnly;
    currentDueDate: DateOnly;
  }>;
}>;

export type NoLongerOutstandingFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.NO_LONGER_OUTSTANDING;
  detail: Readonly<{
    previousOutstanding: string;
    currentOutstanding: string;
  }>;
}>;

export type OutstandingReopenedFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.OUTSTANDING_REOPENED;
  detail: Readonly<{
    previousOutstanding: string;
    currentOutstanding: string;
  }>;
}>;

export type MissingFromImportFinding = FindingIdentity & Readonly<{
  type: typeof RECONCILIATION_FINDING_TYPES.MISSING_FROM_IMPORT;
  detail: Readonly<{
    previousOutstanding: string;
  }>;
}>;

export type ReconciliationFinding =
  | FinancialChangedFinding
  | InvoiceDateChangedFinding
  | DueDateChangedFinding
  | NoLongerOutstandingFinding
  | OutstandingReopenedFinding
  | MissingFromImportFinding;

export type ReconciliationCountsByType = Readonly<Record<ReconciliationFindingType, number>>;

export type ReconciliationSummary = Readonly<{
  findingCount: number;
  countsByType: ReconciliationCountsByType;
  comparedInvoiceCount: number;
  newInvoiceCount: number;
  unchangedInvoiceCount: number;
}>;

export type ReconciliationResult = Readonly<{
  previousSnapshotDate: DateOnly;
  candidateSnapshotDate: DateOnly;
  findings: readonly ReconciliationFinding[];
  summary: ReconciliationSummary;
}>;

export type ReconcileSnapshotsInput = Readonly<{
  previousSnapshot: ReconciliationSnapshotInput;
  candidate: ImportCandidate;
}>;

export const RECONCILIATION_ERROR_CODES = {
  INVALID_INPUT: "INVALID_RECONCILIATION_INPUT",
  INVALID_PREVIOUS_SNAPSHOT: "INVALID_PREVIOUS_RECONCILIATION_SNAPSHOT",
  DUPLICATE_PREVIOUS_INVOICE: "DUPLICATE_PREVIOUS_SNAPSHOT_INVOICE",
  PREVIOUS_SNAPSHOT_NOT_ELIGIBLE: "PREVIOUS_SNAPSHOT_NOT_ELIGIBLE",
  INVALID_CANDIDATE: "INVALID_RECONCILIATION_CANDIDATE",
  CANDIDATE_NOT_ELIGIBLE: "CANDIDATE_NOT_ELIGIBLE_FOR_RECONCILIATION",
  BACKDATED_CANDIDATE: "BACKDATED_RECONCILIATION_CANDIDATE",
  CUSTOMER_IDENTITY_CONFLICT: "RECONCILIATION_CUSTOMER_IDENTITY_CONFLICT",
} as const;
