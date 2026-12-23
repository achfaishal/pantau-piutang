import { createCustomerId } from "../domain/shared/identifiers.js";
import { buildDashboardMonitoringState } from "./build-dashboard-read-model.js";
import {
  DASHBOARD_ERROR_CODES,
  type ActiveAgingReader,
  type CustomerInvoiceLookupResult,
  type DashboardMonitoringFailure,
  type DashboardMonitoringResult,
  type DashboardMonitoringState,
} from "./types.js";

export function createGetDashboardMonitoringState(
  getActiveAgingState: ActiveAgingReader,
) {
  return async function getDashboardMonitoringState(
    input: Parameters<ActiveAgingReader>[0],
  ): Promise<DashboardMonitoringResult> {
    const activeAging = await getActiveAgingState(input);
    if (!activeAging.ok) return activeAging;
    return buildDashboardMonitoringState(activeAging.value);
  };
}

export function getCustomerInvoices(
  state: DashboardMonitoringState,
  customerIdInput: unknown,
  options: Readonly<{ overdueOnly?: boolean }> = {},
): CustomerInvoiceLookupResult {
  const customerId = createCustomerId(customerIdInput);
  if (!customerId.ok) {
    const result: DashboardMonitoringFailure = Object.freeze({
      ok: false,
      error: Object.freeze({
        code: DASHBOARD_ERROR_CODES.INVALID_CUSTOMER_ID,
        message: "Customer invoice lookup requires an exact canonical customer ID.",
      }),
    });
    return result;
  }
  const overdueOnly = options.overdueOnly === true;
  if (state.status === "NO_ACTIVE_SNAPSHOT") {
    return Object.freeze({ ok: true, value: Object.freeze({
      status: "NO_ACTIVE_SNAPSHOT",
      customerId: customerId.value,
      snapshot: null,
      overdueOnly,
      invoices: Object.freeze([]),
    }) });
  }

  const group = state.customerInvoices.find((entry) => entry.customerId === customerId.value);
  const invoices = group === undefined
    ? Object.freeze([])
    : overdueOnly
      ? Object.freeze(group.invoices.filter((invoice) => invoice.agingDays > 0))
      : group.invoices;
  return Object.freeze({ ok: true, value: Object.freeze({
    status: group === undefined ? "CUSTOMER_NOT_FOUND" : "CUSTOMER_FOUND",
    customerId: customerId.value,
    snapshot: state.snapshot,
    overdueOnly,
    invoices,
  }) });
}

