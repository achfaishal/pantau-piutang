import { describe, expect, it } from "vitest";

import {
  ACTIVE_AGING_ERROR_CODES,
  AGING_BUCKETS,
  SNAPSHOT_FRESHNESS,
  buildActiveAgingState,
  calculateAging,
  calculateSnapshotFreshness,
} from "../../src/aging/index.js";
import { addCalendarDays, parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../../src/domain/shared/identifiers.js";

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

function invoice(overrides = {}) {
  return Object.freeze({
    invoiceId: valueOf(createInvoiceId(overrides.invoiceId ?? "000/INV-001")),
    customerId: valueOf(createCustomerId(overrides.customerId ?? "0007-A")),
    customerDisplayName: "Synthetic Customer",
    invoiceDate: date(overrides.invoiceDate ?? "2026-01-01"),
    dueDate: date(overrides.dueDate ?? "2026-09-01"),
    outstanding: amount(overrides.outstanding ?? "1"),
  });
}

function snapshot(invoices, overrides = {}) {
  return Object.freeze({
    snapshotId: overrides.snapshotId ?? "snapshot-active",
    snapshotDate: date(overrides.snapshotDate ?? "2026-09-17"),
    snapshotVersion: overrides.snapshotVersion ?? 1,
    activeRevision: overrides.activeRevision ?? 1,
    invoices: Object.freeze(invoices),
  });
}

describe("pure active-snapshot aging engine", () => {
  it.each([
    { days: -3, bucket: AGING_BUCKETS.NOT_YET_DUE },
    { days: 0, bucket: AGING_BUCKETS.DUE_TODAY },
    { days: 1, bucket: AGING_BUCKETS.OVERDUE_1_30 },
    { days: 30, bucket: AGING_BUCKETS.OVERDUE_1_30 },
    { days: 31, bucket: AGING_BUCKETS.OVERDUE_31_60 },
    { days: 60, bucket: AGING_BUCKETS.OVERDUE_31_60 },
    { days: 61, bucket: AGING_BUCKETS.OVERDUE_61_90 },
    { days: 90, bucket: AGING_BUCKETS.OVERDUE_61_90 },
    { days: 91, bucket: AGING_BUCKETS.OVERDUE_GT_90 },
  ])("classifies the exact $days-day boundary", ({ days, bucket }) => {
    const snapshotDate = date("2026-09-17");
    const dueDate = valueOf(addCalendarDays(snapshotDate, -days));

    expect(calculateAging(snapshotDate, dueDate)).toEqual({ agingDays: days, agingBucket: bucket });
  });

  it("aggregates exact amounts, excludes zero, and preserves exact textual identifiers", () => {
    const source = [
      invoice({ invoiceId: "000/INV-A", dueDate: "2026-09-20", outstanding: "0.1" }),
      invoice({ invoiceId: "00.INV-B", dueDate: "2026-09-17", outstanding: "0.2" }),
      invoice({ invoiceId: "INV-C", dueDate: "2026-09-16", outstanding: "0.3" }),
      invoice({ invoiceId: "INV-ZERO", outstanding: "0" }),
    ];
    const result = buildActiveAgingState(snapshot(source), date("2026-09-17"));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.outstanding.map((row) => row.invoiceId)).toEqual([
      "00.INV-B",
      "000/INV-A",
      "INV-C",
    ]);
    expect(result.value.summary.totalOutstanding.toString()).toBe("0.6");
    expect(result.value.summary.notYetDueOutstanding.toString()).toBe("0.1");
    expect(result.value.summary.dueTodayOutstanding.toString()).toBe("0.2");
    expect(result.value.summary.overdueOutstanding.toString()).toBe("0.3");
    expect(result.value.summary.totalCount).toBe(3);
    expect(result.value.summary.notYetDueCount).toBe(1);
    expect(result.value.summary.dueTodayCount).toBe(1);
    expect(result.value.summary.overdueCount).toBe(1);
    expect(Object.isFrozen(result.value.outstanding)).toBe(true);
    expect(source[0].invoiceId).toBe("000/INV-A");
  });

  it("sorts overdue oldest first with exact textual invoice ID tie-break", () => {
    const result = buildActiveAgingState(snapshot([
      invoice({ invoiceId: "INV-Z", dueDate: "2026-08-01" }),
      invoice({ invoiceId: "INV-B", dueDate: "2026-06-01" }),
      invoice({ invoiceId: "INV-A", dueDate: "2026-06-01" }),
      invoice({ invoiceId: "INV-FUTURE", dueDate: "2026-10-01" }),
    ]), date("2026-09-17"));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.overdueDefault.map((row) => row.invoiceId)).toEqual([
      "INV-A",
      "INV-B",
      "INV-Z",
    ]);
  });

  it.each([
    ["2026-09-25", "2026-09-26", SNAPSHOT_FRESHNESS.FRESH, 1],
    ["2026-09-25", "2026-09-28", SNAPSHOT_FRESHNESS.STALE, 2],
    ["2026-09-26", "2026-09-28", SNAPSHOT_FRESHNESS.FRESH, 1],
  ])("calculates Monday-Saturday freshness from %s through %s", (snapshotDate, currentDate, status, days) => {
    const result = calculateSnapshotFreshness(date(snapshotDate), date(currentDate));

    expect(result).toMatchObject({
      ok: true,
      value: { status, operationalDaysElapsed: days },
    });
  });

  it("freezes aging at Snapshot Date even when freshness is stale", () => {
    const result = buildActiveAgingState(snapshot([
      invoice({ dueDate: "2026-09-01" }),
    ], { snapshotDate: "2026-09-10" }), date("2026-09-20"));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.freshness.status).toBe(SNAPSHOT_FRESHNESS.STALE);
    expect(result.value.outstanding[0].agingDays).toBe(9);
  });

  it("rejects a current business date before the Snapshot Date", () => {
    const result = buildActiveAgingState(snapshot([invoice()]), date("2026-09-16"));

    expect(result).toMatchObject({
      ok: false,
      error: { code: ACTIVE_AGING_ERROR_CODES.CURRENT_DATE_BEFORE_SNAPSHOT_DATE },
    });
  });

  it.each([
    {
      label: "future Invoice Date",
      rows: [invoice({ invoiceDate: "2026-09-18", dueDate: "2026-09-20" })],
    },
    {
      label: "Due Date before Invoice Date",
      rows: [invoice({ invoiceDate: "2026-09-10", dueDate: "2026-09-09" })],
    },
    {
      label: "negative balance",
      rows: [invoice({ outstanding: "-0.01" })],
    },
    {
      label: "duplicate invoice identity",
      rows: [invoice(), invoice()],
    },
  ])("fails closed for accepted-state integrity: $label", ({ rows }) => {
    const result = buildActiveAgingState(snapshot(rows), date("2026-09-17"));

    expect(result).toMatchObject({
      ok: false,
      error: { code: ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR },
    });
  });
});

