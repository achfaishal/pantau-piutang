import { aggregateAging } from "../aging/aging-engine.js";
import type {
  ActiveAgingState,
  ActiveOutstandingInvoice,
  NoActiveAgingState,
} from "../aging/types.js";
import { parseExactDecimal, type ExactDecimal } from "../domain/shared/exact-decimal.js";
import {
  DASHBOARD_ERROR_CODES,
  type ActiveDashboardMonitoringState,
  type CustomerInvoiceGroup,
  type CustomerMonitoringRow,
  type DashboardAgingAmounts,
  type DashboardAgingCounts,
  type DashboardBuildResult,
  type DashboardMonitoringFailure,
} from "./types.js";

const parsedZero = parseExactDecimal("0");
if (!parsedZero.ok) throw new Error("Dashboard ExactDecimal zero initialization failed.");
const ZERO = parsedZero.value;

function compareExactText(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function failure(message: string): DashboardMonitoringFailure {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: DASHBOARD_ERROR_CODES.DASHBOARD_SOURCE_INTEGRITY_ERROR,
      message,
    }),
  });
}

function amounts(summary: ReturnType<typeof aggregateAging>): DashboardAgingAmounts {
  return Object.freeze({
    notYetDue: summary.notYetDueOutstanding,
    dueToday: summary.dueTodayOutstanding,
    overdue1To30: summary.bucketOutstanding.overdue1To30,
    overdue31To60: summary.bucketOutstanding.overdue31To60,
    overdue61To90: summary.bucketOutstanding.overdue61To90,
    overdueGt90: summary.bucketOutstanding.overdueOver90,
  });
}

function counts(summary: ReturnType<typeof aggregateAging>): DashboardAgingCounts {
  return Object.freeze({
    notYetDue: summary.notYetDueCount,
    dueToday: summary.dueTodayCount,
    overdue1To30: summary.bucketCounts.overdue1To30,
    overdue31To60: summary.bucketCounts.overdue31To60,
    overdue61To90: summary.bucketCounts.overdue61To90,
    overdueGt90: summary.bucketCounts.overdueOver90,
  });
}

function sortCustomerInvoices(
  invoices: readonly ActiveOutstandingInvoice[],
): readonly ActiveOutstandingInvoice[] {
  return Object.freeze(invoices.slice().sort((left, right) =>
    right.agingDays - left.agingDays || compareExactText(left.invoiceId, right.invoiceId)));
}

type MutableCustomer = {
  displayName: string | undefined;
  invoices: ActiveOutstandingInvoice[];
};

function aggregateCustomers(
  source: ActiveAgingState,
): Readonly<{
  customers: readonly CustomerMonitoringRow[];
  groups: readonly CustomerInvoiceGroup[];
}> | DashboardMonitoringFailure {
  const grouped = new Map<string, MutableCustomer>();
  for (const invoice of source.outstanding) {
    const existing = grouped.get(invoice.customerId);
    if (existing === undefined) {
      grouped.set(invoice.customerId, {
        displayName: invoice.customerDisplayName,
        invoices: [invoice],
      });
      continue;
    }
    if (
      existing.displayName !== undefined &&
      invoice.customerDisplayName !== undefined &&
      existing.displayName !== invoice.customerDisplayName
    ) {
      return failure("Active aging state contains conflicting display names for one customer ID.");
    }
    if (existing.displayName === undefined) existing.displayName = invoice.customerDisplayName;
    existing.invoices.push(invoice);
  }

  const unsortedCustomers: Omit<CustomerMonitoringRow, "priorityRank">[] = [];
  const groups: CustomerInvoiceGroup[] = [];
  for (const [customerId, group] of grouped) {
    const customerSummary = aggregateAging(group.invoices);
    const overdueInvoices = group.invoices.filter((invoice) => invoice.agingDays > 0);
    const oldestOverdueDays = overdueInvoices.reduce<number | null>(
      (oldest, invoice) => oldest === null ? invoice.agingDays : Math.max(oldest, invoice.agingDays),
      null,
    );
    unsortedCustomers.push(Object.freeze({
      customerId: group.invoices[0]!.customerId,
      ...(group.displayName === undefined ? {} : { displayName: group.displayName }),
      invoiceCount: customerSummary.totalCount,
      totalOutstanding: customerSummary.totalOutstanding,
      overdueOutstanding: customerSummary.overdueOutstanding,
      notYetDueOutstanding: customerSummary.notYetDueOutstanding,
      dueTodayOutstanding: customerSummary.dueTodayOutstanding,
      oldestOverdueDays,
      overdueInvoiceCount: customerSummary.overdueCount,
      aging: amounts(customerSummary),
      agingCounts: counts(customerSummary),
      snapshotDate: source.snapshot.snapshotDate,
    }));
    groups.push(Object.freeze({
      customerId: group.invoices[0]!.customerId,
      invoices: sortCustomerInvoices(group.invoices),
    }));
  }

  unsortedCustomers.sort((left, right) => {
    const overdueComparison = right.overdueOutstanding.compare(left.overdueOutstanding);
    if (overdueComparison !== 0) return overdueComparison;
    const leftOldest = left.oldestOverdueDays ?? -1;
    const rightOldest = right.oldestOverdueDays ?? -1;
    return rightOldest - leftOldest || compareExactText(left.customerId, right.customerId);
  });
  groups.sort((left, right) => compareExactText(left.customerId, right.customerId));

  return Object.freeze({
    customers: Object.freeze(unsortedCustomers.map((customer, index) => Object.freeze({
      priorityRank: index + 1,
      ...customer,
    }))),
    groups: Object.freeze(groups),
  });
}

function sumCustomerAmounts(
  customers: readonly CustomerMonitoringRow[],
  select: (customer: CustomerMonitoringRow) => ExactDecimal,
): ExactDecimal {
  return customers.reduce((total, customer) => total.add(select(customer)), ZERO);
}

export function buildDashboardMonitoringState(
  source: NoActiveAgingState | ActiveAgingState,
): DashboardBuildResult {
  if (source.status === "NO_ACTIVE_SNAPSHOT") {
    return Object.freeze({ ok: true, value: Object.freeze({
      status: "NO_ACTIVE_SNAPSHOT",
      snapshot: null,
      summary: null,
      customers: Object.freeze([]),
      customerInvoices: Object.freeze([]),
    }) });
  }

  const aggregated = aggregateCustomers(source);
  if ("ok" in aggregated) return aggregated;
  const customerOutstanding = sumCustomerAmounts(
    aggregated.customers,
    (customer) => customer.totalOutstanding,
  );
  const customerOverdue = sumCustomerAmounts(
    aggregated.customers,
    (customer) => customer.overdueOutstanding,
  );
  if (
    !customerOutstanding.equals(source.summary.totalOutstanding) ||
    !customerOverdue.equals(source.summary.overdueOutstanding) ||
    aggregated.customers.reduce((total, customer) => total + customer.invoiceCount, 0) !==
      source.summary.totalCount ||
    aggregated.customers.reduce((total, customer) => total + customer.overdueInvoiceCount, 0) !==
      source.summary.overdueCount
  ) {
    return failure("Customer aggregation does not reconcile to the trusted active-aging summary.");
  }

  const state: ActiveDashboardMonitoringState = Object.freeze({
    status: "ACTIVE_SNAPSHOT",
    snapshot: Object.freeze({
      snapshotId: source.snapshot.snapshotId,
      snapshotDate: source.snapshot.snapshotDate,
      snapshotVersion: source.snapshot.snapshotVersion,
      activeRevision: source.snapshot.activeRevision,
      freshness: source.freshness,
    }),
    summary: Object.freeze({
      totalOutstanding: source.summary.totalOutstanding,
      notYetDueOutstanding: source.summary.notYetDueOutstanding,
      dueTodayOutstanding: source.summary.dueTodayOutstanding,
      overdueOutstanding: source.summary.overdueOutstanding,
      aging: amounts(source.summary),
      counts: Object.freeze({
        activeCustomerCount: aggregated.customers.length,
        customersWithOverdueCount: aggregated.customers.filter(
          (customer) => customer.overdueInvoiceCount > 0,
        ).length,
        activeInvoiceCount: source.summary.totalCount,
        overdueInvoiceCount: source.summary.overdueCount,
        aging: counts(source.summary),
      }),
    }),
    customers: aggregated.customers,
    customerInvoices: aggregated.groups,
  });
  return Object.freeze({ ok: true, value: state });
}

