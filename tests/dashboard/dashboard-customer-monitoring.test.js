import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACTIVE_AGING_ERROR_CODES,
  SqlActiveSnapshotReadRepository,
  buildActiveAgingState,
  createGetActiveAgingState,
  emptyAgingSummary,
} from "../../src/aging/index.js";
import {
  DASHBOARD_ERROR_CODES,
  buildDashboardMonitoringState,
  createGetDashboardMonitoringState,
  getCustomerInvoices,
} from "../../src/dashboard/index.js";
import { addCalendarDays, parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../../src/domain/shared/identifiers.js";
import { applyMigrations } from "../persistence/migration-test-utils.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function date(value) {
  return valueOf(parseDateOnly(value));
}

function amount(value) {
  return valueOf(parseExactDecimal(value));
}

function activeAging(rows, options = {}) {
  const snapshotDate = date(options.snapshotDate ?? "2026-09-17");
  const invoices = rows.map((row, index) => Object.freeze({
    invoiceId: valueOf(createInvoiceId(row.invoiceId ?? `INV-${String(index + 1).padStart(4, "0")}`)),
    customerId: valueOf(createCustomerId(row.customerId ?? "CUST-A")),
    ...(row.displayName === undefined || row.displayName === null
      ? {}
      : { customerDisplayName: row.displayName }),
    invoiceDate: date(row.invoiceDate ?? "2026-01-01"),
    dueDate: row.dueDate === undefined
      ? valueOf(addCalendarDays(snapshotDate, -(row.agingDays ?? 1)))
      : date(row.dueDate),
    outstanding: amount(row.outstanding ?? "1"),
  }));
  return valueOf(buildActiveAgingState(Object.freeze({
    snapshotId: options.snapshotId ?? "snapshot-active",
    snapshotDate,
    snapshotVersion: options.snapshotVersion ?? 1,
    activeRevision: options.activeRevision ?? 1,
    invoices: Object.freeze(invoices),
  }), date(options.currentBusinessDate ?? options.snapshotDate ?? "2026-09-17")));
}

function dashboard(rows, options = {}) {
  return valueOf(buildDashboardMonitoringState(activeAging(rows, options)));
}

function customer(state, id) {
  const found = state.customers.find((row) => row.customerId === id);
  expect(found).toBeDefined();
  return found;
}

describe("dashboard and customer monitoring projection", () => {
  it("projects dashboard totals and all aging buckets directly from CODEX-019", () => {
    const source = activeAging([
      { customerId: "CUST-A", agingDays: -2, outstanding: "0.1" },
      { customerId: "CUST-A", agingDays: 0, outstanding: "0.2" },
      { customerId: "CUST-A", agingDays: 1, outstanding: "0.3" },
      { customerId: "CUST-B", agingDays: 31, outstanding: "10" },
      { customerId: "CUST-B", agingDays: 61, outstanding: "20" },
      { customerId: "CUST-C", agingDays: 91, outstanding: "30" },
    ]);
    const result = buildDashboardMonitoringState(source);

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== "ACTIVE_SNAPSHOT") return;
    const state = result.value;
    expect(state.snapshot).toMatchObject({
      snapshotId: "snapshot-active",
      snapshotDate: "2026-09-17",
      snapshotVersion: 1,
      activeRevision: 1,
    });
    expect(state.snapshot.freshness).toBe(source.freshness);
    expect(state.summary.totalOutstanding).toBe(source.summary.totalOutstanding);
    expect(state.summary.notYetDueOutstanding).toBe(source.summary.notYetDueOutstanding);
    expect(state.summary.dueTodayOutstanding).toBe(source.summary.dueTodayOutstanding);
    expect(state.summary.overdueOutstanding).toBe(source.summary.overdueOutstanding);
    expect(Object.fromEntries(Object.entries(state.summary.aging).map(([key, value]) => [key, value.toString()])))
      .toEqual({
        notYetDue: "0.1",
        dueToday: "0.2",
        overdue1To30: "0.3",
        overdue31To60: "10",
        overdue61To90: "20",
        overdueGt90: "30",
      });
    expect(state.summary.counts).toMatchObject({
      activeCustomerCount: 3,
      customersWithOverdueCount: 3,
      activeInvoiceCount: 6,
      overdueInvoiceCount: 4,
    });
  });

  it("reconciles exact customer outstanding and overdue totals to the global summary", () => {
    const state = dashboard([
      { customerId: "CUST-A", agingDays: -1, outstanding: "0.1" },
      { customerId: "CUST-A", agingDays: 10, outstanding: "0.2" },
      { customerId: "CUST-B", agingDays: 40, outstanding: "0.3" },
    ]);
    if (state.status !== "ACTIVE_SNAPSHOT") throw new Error(state.status);

    const total = state.customers.reduce(
      (sum, row) => sum.add(row.totalOutstanding),
      amount("0"),
    );
    const overdue = state.customers.reduce(
      (sum, row) => sum.add(row.overdueOutstanding),
      amount("0"),
    );
    expect(total.equals(state.summary.totalOutstanding)).toBe(true);
    expect(overdue.equals(state.summary.overdueOutstanding)).toBe(true);
    expect(state.summary.totalOutstanding.toString()).toBe("0.6");
    expect(state.summary.overdueOutstanding.toString()).toBe("0.5");
  });

  it("prioritizes Total Overdue DESC before oldest overdue", () => {
    const state = dashboard([
      { customerId: "CUST-A", agingDays: 20, outstanding: "1000" },
      { customerId: "CUST-B", agingDays: 100, outstanding: "900" },
    ]);

    expect(state.customers.map((row) => [row.priorityRank, row.customerId]))
      .toEqual([[1, "CUST-A"], [2, "CUST-B"]]);
  });

  it("uses oldest overdue DESC as the second priority key", () => {
    const state = dashboard([
      { customerId: "CUST-A", agingDays: 20, outstanding: "1000" },
      { customerId: "CUST-B", agingDays: 90, outstanding: "1000" },
    ]);

    expect(state.customers.map((row) => row.customerId)).toEqual(["CUST-B", "CUST-A"]);
  });

  it("uses exact customer ID order only as the deterministic final tie-break", () => {
    const state = dashboard([
      { customerId: "CUST-B", agingDays: 20, outstanding: "1000" },
      { customerId: "CUST-A", agingDays: 20, outstanding: "1000" },
    ]);

    expect(state.customers.map((row) => row.customerId)).toEqual(["CUST-A", "CUST-B"]);
  });

  it("keeps Due Today and Not Yet Due customers while contributing zero overdue", () => {
    const state = dashboard([
      { customerId: "CUST-OVERDUE", agingDays: 1, outstanding: "1" },
      { customerId: "CUST-DUE", agingDays: 0, outstanding: "500" },
      { customerId: "CUST-FUTURE", agingDays: -1, outstanding: "700" },
    ]);

    expect(state.customers.map((row) => row.customerId)).toEqual([
      "CUST-OVERDUE",
      "CUST-DUE",
      "CUST-FUTURE",
    ]);
    for (const id of ["CUST-DUE", "CUST-FUTURE"]) {
      expect(customer(state, id).overdueOutstanding.toString()).toBe("0");
      expect(customer(state, id).oldestOverdueDays).toBeNull();
      expect(customer(state, id).overdueInvoiceCount).toBe(0);
    }
  });

  it("provides isolated customer drill-down and overdue-only filtering in deterministic order", () => {
    const state = dashboard([
      { invoiceId: "INV-Z", customerId: "CUST-A", agingDays: 20 },
      { invoiceId: "INV-B", customerId: "CUST-A", agingDays: 90 },
      { invoiceId: "INV-A", customerId: "CUST-A", agingDays: 90 },
      { invoiceId: "INV-DUE", customerId: "CUST-A", agingDays: 0 },
      { invoiceId: "INV-FUTURE", customerId: "CUST-A", agingDays: -1 },
      { invoiceId: "INV-OTHER", customerId: "CUST-B", agingDays: 100 },
    ]);
    const all = getCustomerInvoices(state, "CUST-A");
    const overdue = getCustomerInvoices(state, "CUST-A", { overdueOnly: true });

    expect(all.ok).toBe(true);
    expect(overdue.ok).toBe(true);
    if (!all.ok || !overdue.ok) return;
    expect(all.value.invoices.map((row) => row.invoiceId)).toEqual([
      "INV-A",
      "INV-B",
      "INV-Z",
      "INV-DUE",
      "INV-FUTURE",
    ]);
    expect(overdue.value.invoices.map((row) => row.invoiceId)).toEqual([
      "INV-A",
      "INV-B",
      "INV-Z",
    ]);
    expect(all.value.invoices.every((row) => row.customerId === "CUST-A")).toBe(true);
  });

  it("distinguishes no active snapshot from an active zero-outstanding snapshot", () => {
    const noActive = valueOf(buildDashboardMonitoringState(Object.freeze({
      status: "NO_ACTIVE_SNAPSHOT",
      snapshot: null,
      freshness: null,
      outstanding: Object.freeze([]),
      overdueDefault: Object.freeze([]),
      summary: emptyAgingSummary(),
    })));
    const zeroActive = dashboard([
      { customerId: "CUST-A", outstanding: "0", agingDays: 1 },
    ]);

    expect(noActive).toMatchObject({
      status: "NO_ACTIVE_SNAPSHOT",
      snapshot: null,
      summary: null,
      customers: [],
    });
    expect(zeroActive.status).toBe("ACTIVE_SNAPSHOT");
    if (zeroActive.status !== "ACTIVE_SNAPSHOT") return;
    expect(zeroActive.snapshot.snapshotId).toBe("snapshot-active");
    expect(zeroActive.summary.totalOutstanding.toString()).toBe("0");
    expect(zeroActive.customers).toEqual([]);
  });

  it("propagates STALE metadata unchanged and keeps Snapshot Date-based money", () => {
    const source = activeAging([
      { customerId: "CUST-A", agingDays: 10, outstanding: "100" },
    ], { snapshotDate: "2026-09-10", currentBusinessDate: "2026-09-20" });
    const state = valueOf(buildDashboardMonitoringState(source));

    expect(state.status).toBe("ACTIVE_SNAPSHOT");
    if (state.status !== "ACTIVE_SNAPSHOT") return;
    expect(state.snapshot.freshness).toBe(source.freshness);
    expect(state.snapshot.freshness.status).toBe("STALE");
    expect(state.customerInvoices[0].invoices[0].agingDays).toBe(10);
  });

  it("uses exact decimal comparison before the oldest-overdue secondary key", () => {
    const state = dashboard([
      { customerId: "CUST-A", agingDays: 20, outstanding: "0.1" },
      { customerId: "CUST-A", agingDays: 20, outstanding: "0.2" },
      { customerId: "CUST-B", agingDays: 19, outstanding: "0.3" },
    ]);

    expect(customer(state, "CUST-A").overdueOutstanding.toString()).toBe("0.3");
    expect(customer(state, "CUST-B").overdueOutstanding.toString()).toBe("0.3");
    expect(state.customers.map((row) => row.customerId)).toEqual(["CUST-A", "CUST-B"]);
  });

  it("calls CODEX-019 once and propagates its structured integrity error", async () => {
    let calls = 0;
    const getDashboard = createGetDashboardMonitoringState(async () => {
      calls += 1;
      return Object.freeze({
        ok: false,
        error: Object.freeze({
          code: ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
          message: "Synthetic source failure.",
        }),
      });
    });

    const result = await getDashboard({ currentBusinessDate: "2026-09-17" });

    expect(calls).toBe(1);
    expect(result).toEqual({
      ok: false,
      error: {
        code: ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR,
        message: "Synthetic source failure.",
      },
    });
  });

  it("fails deterministically on conflicting display metadata without mutating source", () => {
    const source = activeAging([
      { invoiceId: "INV-1", customerId: "CUST-A", displayName: "Display A" },
      { invoiceId: "INV-2", customerId: "CUST-A", displayName: "Display B" },
    ]);
    const originalOrder = source.outstanding.map((row) => row.invoiceId);

    const result = buildDashboardMonitoringState(source);

    expect(result).toMatchObject({
      ok: false,
      error: { code: DASHBOARD_ERROR_CODES.DASHBOARD_SOURCE_INTEGRITY_ERROR },
    });
    expect(source.outstanding.map((row) => row.invoiceId)).toEqual(originalOrder);
    expect(Object.isFrozen(source.outstanding)).toBe(true);
  });

  it("aggregates hundreds of invoices in one deterministic customer pass", () => {
    const rows = Array.from({ length: 600 }, (_, index) => ({
      invoiceId: `INV-${String(index).padStart(4, "0")}`,
      customerId: `CUST-${String(index % 30).padStart(2, "0")}`,
      agingDays: index % 6 === 0 ? -1 : index % 100 + 1,
      outstanding: "0.1",
    }));
    const state = dashboard(rows);

    expect(state.status).toBe("ACTIVE_SNAPSHOT");
    if (state.status !== "ACTIVE_SNAPSHOT") return;
    expect(state.summary.totalOutstanding.toString()).toBe("60");
    expect(state.summary.counts.activeInvoiceCount).toBe(600);
    expect(state.summary.counts.activeCustomerCount).toBe(30);
    expect(state.customerInvoices).toHaveLength(30);
    expect(state.customerInvoices.every((group) => group.invoices.length === 20)).toBe(true);
    expect(state.customers.map((row) => row.priorityRank)).toEqual(
      Array.from({ length: 30 }, (_, index) => index + 1),
    );
  });
});

describe("CODEX-019 integration boundary", () => {
  let database;

  afterEach(() => database?.close());

  it("keeps a newer PREPARED snapshot out of dashboard and customer monitoring", async () => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.exec("DROP TRIGGER erp_snapshots_acceptance_guard");
    database.prepare(`
      INSERT INTO users (id, display_name, role, is_active)
      VALUES ('user-1', 'Synthetic User', 'AR_SUPERVISOR', 1)
    `).run();
    database.prepare(`
      INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
      VALUES ('customer-a', 'CUST-A', 'Customer A', 1),
             ('customer-b', 'CUST-B', 'Customer B', 1)
    `).run();
    database.prepare(`
      INSERT INTO invoice_identities (id, fcnoinv, fckdcust)
      VALUES ('identity-a', 'INV-A', 'CUST-A'),
             ('identity-b', 'INV-B', 'CUST-B')
    `).run();
    for (const [attemptId, snapshotId, snapshotDate, status] of [
      ["attempt-a", "snapshot-a", "2026-09-17", "ACCEPTED"],
      ["attempt-b", "snapshot-b", "2026-09-18", "PREPARED"],
    ]) {
      database.prepare(`
        INSERT INTO import_attempts
          (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
        VALUES (?, ?, 'user-1', ?, 'synthetic.xlsx')
      `).run(attemptId, snapshotDate, status);
      database.prepare(`
        INSERT INTO erp_snapshots
          (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
           created_by_user_id)
        VALUES (?, ?, ?, 1, 'PREPARED', ?, 'user-1')
      `).run(snapshotId, attemptId, snapshotDate, `fingerprint-${snapshotId}`);
    }
    database.prepare(`
      INSERT INTO snapshot_invoices
        (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust,
         customer_display_name, fdtgl, fdjt, fnthrg, fnongkir, fnpisau,
         fndp, fntbyr, fnsaldo, source_row)
      VALUES
        ('row-a', 'snapshot-a', 'identity-a', 'INV-A', 'CUST-A', 'Customer A',
         '2026-09-01', '2026-09-10', '100', '0', '0', '0', '0', '100', 1),
        ('row-b', 'snapshot-b', 'identity-b', 'INV-B', 'CUST-B', 'Customer B',
         '2026-09-01', '2026-09-10', '999', '0', '0', '0', '0', '999', 1)
    `).run();
    database.prepare(`
      UPDATE erp_snapshots
      SET status = 'ACCEPTED', accepted_at = '2026-09-17T01:00:00.000Z',
          activated_at = '2026-09-17T01:00:00.000Z'
      WHERE id = 'snapshot-a'
    `).run();
    database.prepare(`
      INSERT INTO active_snapshot_state
        (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-a', 1, 'user-1')
    `).run();

    const statements = [];
    const executor = {
      async first(sql, parameters) {
        statements.push(sql);
        return database.prepare(sql).get(...parameters);
      },
      async all(sql, parameters) {
        statements.push(sql);
        return database.prepare(sql).all(...parameters);
      },
    };
    const getDashboard = createGetDashboardMonitoringState(
      createGetActiveAgingState(new SqlActiveSnapshotReadRepository(executor)),
    );

    const result = await getDashboard({ currentBusinessDate: "2026-09-18" });

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== "ACTIVE_SNAPSHOT") return;
    expect(result.value.snapshot.snapshotId).toBe("snapshot-a");
    expect(result.value.summary.totalOutstanding.toString()).toBe("100");
    expect(result.value.customers.map((row) => row.customerId)).toEqual(["CUST-A"]);
    expect(result.value.customerInvoices[0].invoices.map((row) => row.invoiceId))
      .toEqual(["INV-A"]);
    expect(statements).toHaveLength(2);
    expect(statements.every((sql) => /^\s*SELECT/.test(sql))).toBe(true);
  });
});
