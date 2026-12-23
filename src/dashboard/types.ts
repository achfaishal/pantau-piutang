import type {
  ActiveAgingErrorCode,
  ActiveAgingState,
  ActiveOutstandingInvoice,
  GetActiveAgingStateResult,
  SnapshotFreshness,
} from "../aging/types.js";
import type { GetActiveAgingStateInput } from "../aging/get-active-aging-state.js";
import type { DateOnly } from "../domain/shared/date-only.js";
import type { ExactDecimal } from "../domain/shared/exact-decimal.js";
import type { CustomerId } from "../domain/shared/identifiers.js";

export const DASHBOARD_ERROR_CODES = Object.freeze({
  DASHBOARD_SOURCE_INTEGRITY_ERROR: "DASHBOARD_SOURCE_INTEGRITY_ERROR",
  INVALID_CUSTOMER_ID: "INVALID_CUSTOMER_ID",
});

export type DashboardOwnErrorCode =
  (typeof DASHBOARD_ERROR_CODES)[keyof typeof DASHBOARD_ERROR_CODES];
export type DashboardErrorCode = ActiveAgingErrorCode | DashboardOwnErrorCode;

export type ActiveAgingReader = (
  input: GetActiveAgingStateInput,
) => Promise<GetActiveAgingStateResult>;

export type DashboardAgingAmounts = Readonly<{
  notYetDue: ExactDecimal;
  dueToday: ExactDecimal;
  overdue1To30: ExactDecimal;
  overdue31To60: ExactDecimal;
  overdue61To90: ExactDecimal;
  overdueGt90: ExactDecimal;
}>;

export type DashboardAgingCounts = Readonly<{
  notYetDue: number;
  dueToday: number;
  overdue1To30: number;
  overdue31To60: number;
  overdue61To90: number;
  overdueGt90: number;
}>;

export type DashboardSummary = Readonly<{
  totalOutstanding: ExactDecimal;
  notYetDueOutstanding: ExactDecimal;
  dueTodayOutstanding: ExactDecimal;
  overdueOutstanding: ExactDecimal;
  aging: DashboardAgingAmounts;
  counts: Readonly<{
    activeCustomerCount: number;
    customersWithOverdueCount: number;
    activeInvoiceCount: number;
    overdueInvoiceCount: number;
    aging: DashboardAgingCounts;
  }>;
}>;

export type CustomerMonitoringRow = Readonly<{
  priorityRank: number;
  customerId: CustomerId;
  displayName?: string;
  invoiceCount: number;
  totalOutstanding: ExactDecimal;
  overdueOutstanding: ExactDecimal;
  notYetDueOutstanding: ExactDecimal;
  dueTodayOutstanding: ExactDecimal;
  oldestOverdueDays: number | null;
  overdueInvoiceCount: number;
  aging: DashboardAgingAmounts;
  agingCounts: DashboardAgingCounts;
  snapshotDate: DateOnly;
}>;

export type CustomerInvoiceRow = ActiveOutstandingInvoice;

export type CustomerInvoiceGroup = Readonly<{
  customerId: CustomerId;
  invoices: readonly CustomerInvoiceRow[];
}>;

export type DashboardSnapshotContext = Readonly<{
  snapshotId: string;
  snapshotDate: DateOnly;
  snapshotVersion: number;
  activeRevision: number;
  freshness: SnapshotFreshness;
}>;

export type NoActiveDashboardMonitoringState = Readonly<{
  status: "NO_ACTIVE_SNAPSHOT";
  snapshot: null;
  summary: null;
  customers: readonly CustomerMonitoringRow[];
  customerInvoices: readonly CustomerInvoiceGroup[];
}>;

export type ActiveDashboardMonitoringState = Readonly<{
  status: "ACTIVE_SNAPSHOT";
  snapshot: DashboardSnapshotContext;
  summary: DashboardSummary;
  customers: readonly CustomerMonitoringRow[];
  customerInvoices: readonly CustomerInvoiceGroup[];
}>;

export type DashboardMonitoringState =
  | NoActiveDashboardMonitoringState
  | ActiveDashboardMonitoringState;

export type DashboardMonitoringSuccess = Readonly<{
  ok: true;
  value: DashboardMonitoringState;
}>;

export type DashboardMonitoringFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: DashboardErrorCode; message: string }>;
}>;

export type DashboardMonitoringResult =
  | DashboardMonitoringSuccess
  | DashboardMonitoringFailure;

export type DashboardBuildResult = DashboardMonitoringResult;

export type CustomerInvoiceLookup = Readonly<{
  status: "NO_ACTIVE_SNAPSHOT" | "CUSTOMER_NOT_FOUND" | "CUSTOMER_FOUND";
  customerId: CustomerId;
  snapshot: DashboardSnapshotContext | null;
  overdueOnly: boolean;
  invoices: readonly CustomerInvoiceRow[];
}>;

export type CustomerInvoiceLookupResult =
  | Readonly<{ ok: true; value: CustomerInvoiceLookup }>
  | DashboardMonitoringFailure;

export type TrustedActiveAgingState = ActiveAgingState;

