import { describe, expect, it } from "vitest";

import {
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  createNormalizedErpRow,
} from "../../src/domain/import/index.js";
import {
  RECONCILIATION_ERROR_CODES,
  RECONCILIATION_FINDING_TYPE_ORDER,
  RECONCILIATION_FINDING_TYPES,
  reconcileSnapshots,
} from "../../src/domain/reconciliation/index.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function row(overrides = {}) {
  return valueOf(createNormalizedErpRow({
    fcnoinv: "INV-001",
    fckdcust: "CUST-001",
    fdtgl: "2026-09-01",
    fdjt: "2026-09-30",
    fnthrg: "100",
    fnongkir: "0",
    fnpisau: "0",
    fndp: "0",
    fntbyr: "0",
    fnsaldo: "100",
    fcnmcust: "Display A",
    sourceRowNumber: 2,
    ...overrides,
  }));
}

function candidate(rows, overrides = {}) {
  return valueOf(createImportCandidate({
    snapshotDate: "2026-09-17",
    providedColumns: REQUIRED_ERP_COLUMNS,
    rows,
    ...overrides,
  }));
}

function reconcile(previousRows, candidateRows, overrides = {}) {
  return reconcileSnapshots({
    previousSnapshot: {
      snapshotDate: overrides.previousSnapshotDate ?? "2026-09-16",
      rows: previousRows,
    },
    candidate: candidate(candidateRows, {
      snapshotDate: overrides.candidateSnapshotDate ?? "2026-09-17",
      ...(overrides.candidateOverrides ?? {}),
    }),
  });
}

function successful(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function viewRow(entry) {
  return {
    ...entry,
    fnthrg: entry.fnthrg.toString(),
    fnongkir: entry.fnongkir.toString(),
    fnpisau: entry.fnpisau.toString(),
    fndp: entry.fndp.toString(),
    fntbyr: entry.fntbyr.toString(),
    fnsaldo: entry.fnsaldo.toString(),
  };
}

describe("ERP snapshot reconciliation contract", () => {
  it("locks exactly six finding types and their stable per-invoice order", () => {
    expect(RECONCILIATION_FINDING_TYPE_ORDER).toEqual([
      "FINANCIAL_CHANGED",
      "INVOICE_DATE_CHANGED",
      "DUE_DATE_CHANGED",
      "NO_LONGER_OUTSTANDING",
      "OUTSTANDING_REOPENED",
      "MISSING_FROM_IMPORT",
    ]);
    expect(Object.values(RECONCILIATION_FINDING_TYPES)).not.toContain("CUSTOMER_CHANGED");
    expect(Object.isFrozen(RECONCILIATION_FINDING_TYPE_ORDER)).toBe(true);
  });

  it("returns zero findings for identical snapshots", () => {
    const shared = row();
    const result = successful(reconcile([shared], [shared]));

    expect(result.findings).toEqual([]);
    expect(result.summary).toEqual({
      findingCount: 0,
      countsByType: {
        FINANCIAL_CHANGED: 0,
        INVOICE_DATE_CHANGED: 0,
        DUE_DATE_CHANGED: 0,
        NO_LONGER_OUTSTANDING: 0,
        OUTSTANDING_REOPENED: 0,
        MISSING_FROM_IMPORT: 0,
      },
      comparedInvoiceCount: 1,
      newInvoiceCount: 0,
      unchangedInvoiceCount: 1,
    });
  });

  it.each([
    ["fnthrg", "101"],
    ["fnongkir", "1"],
    ["fnpisau", "1"],
    ["fndp", "1"],
    ["fntbyr", "1"],
    ["fnsaldo", "99"],
  ])("reports an exact FINANCIAL_CHANGED detail for %s", (field, current) => {
    const result = successful(reconcile([row()], [row({ [field]: current })]));

    expect(result.findings).toEqual([{
      type: "FINANCIAL_CHANGED",
      invoiceId: "INV-001",
      customerId: "CUST-001",
      detail: {
        changedFields: [{
          field,
          previous: field === "fnthrg" || field === "fnsaldo" ? "100" : "0",
          current,
        }],
      },
    }]);
  });

  it("reports due-date changes without calculating aging", () => {
    const result = successful(reconcile([row()], [row({ fdjt: "2026-10-15" })]));

    expect(result.findings).toEqual([{
      type: "DUE_DATE_CHANGED",
      invoiceId: "INV-001",
      customerId: "CUST-001",
      detail: {
        previousDueDate: "2026-09-30",
        currentDueDate: "2026-10-15",
      },
    }]);
  });

  it("reports an Invoice Date change with canonical dates and no false financial finding", () => {
    const result = successful(reconcile([row()], [row({ fdtgl: "2026-09-02" })]));

    expect(result.findings).toEqual([{
      type: "INVOICE_DATE_CHANGED",
      invoiceId: "INV-001",
      customerId: "CUST-001",
      detail: {
        previousInvoiceDate: "2026-09-01",
        currentInvoiceDate: "2026-09-02",
      },
    }]);
  });

  it("supports co-occurring Invoice Date and Due Date findings", () => {
    const result = successful(reconcile(
      [row()],
      [row({ fdtgl: "2026-09-02", fdjt: "2026-10-15" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "INVOICE_DATE_CHANGED",
      "DUE_DATE_CHANGED",
    ]);
  });

  it("supports co-occurring financial and Invoice Date findings in stable order", () => {
    const result = successful(reconcile(
      [row()],
      [row({ fdtgl: "2026-09-02", fnsaldo: "75" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "INVOICE_DATE_CHANGED",
    ]);
  });

  it("supports Invoice Date change when outstanding becomes explicit zero", () => {
    const result = successful(reconcile(
      [row()],
      [row({ fdtgl: "2026-09-02", fnsaldo: "0" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "INVOICE_DATE_CHANGED",
      "NO_LONGER_OUTSTANDING",
    ]);
  });

  it("supports Invoice Date change when explicit zero outstanding reopens", () => {
    const result = successful(reconcile(
      [row({ fnthrg: "0", fnsaldo: "0" })],
      [row({ fdtgl: "2026-09-02" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "INVOICE_DATE_CHANGED",
      "OUTSTANDING_REOPENED",
    ]);
  });

  it("does not bypass candidate date validation for an Invoice Date change", () => {
    const result = reconcile(
      [row()],
      [row({ fdtgl: "2026-09-18", fdjt: "2026-09-30" })],
    );

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ code: RECONCILIATION_ERROR_CODES.CANDIDATE_NOT_ELIGIBLE }),
    });
  });

  it("supports co-occurring financial and due-date findings", () => {
    const result = successful(reconcile(
      [row()],
      [row({ fnsaldo: "75", fdjt: "2026-10-15" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "DUE_DATE_CHANGED",
    ]);
  });

  it("distinguishes an explicit outstanding-to-zero transition from missing", () => {
    const result = successful(reconcile([row()], [row({ fnsaldo: "0" })]));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "NO_LONGER_OUTSTANDING",
    ]);
    expect(result.findings).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "MISSING_FROM_IMPORT" }),
    ]));
  });

  it("reports explicit zero-to-positive as financial change plus reopened", () => {
    const result = successful(reconcile(
      [row({ fnthrg: "0", fnsaldo: "0" })],
      [row({ fnthrg: "100", fnsaldo: "100" })],
    ));

    expect(result.findings.map((finding) => finding.type)).toEqual([
      "FINANCIAL_CHANGED",
      "OUTSTANDING_REOPENED",
    ]);
  });

  it("reports a previously outstanding absent invoice as missing, never no-longer-outstanding", () => {
    const retained = row({ fcnoinv: "INV-002" });
    const result = successful(reconcile([row(), retained], [retained]));

    expect(result.findings).toEqual([{
      type: "MISSING_FROM_IMPORT",
      invoiceId: "INV-001",
      customerId: "CUST-001",
      detail: { previousOutstanding: "100" },
    }]);
  });

  it("does not call an absent previous zero-balance row missing", () => {
    const previousZero = row({ fcnoinv: "INV-000", fnthrg: "0", fnsaldo: "0" });
    const retained = row({ fcnoinv: "INV-001" });
    const result = successful(reconcile([previousZero, retained], [retained]));

    expect(result.findings).toEqual([]);
    expect(result.summary.comparedInvoiceCount).toBe(1);
  });

  it("counts newly observed invoices without inventing a reconciliation finding", () => {
    const existing = row();
    const added = row({ fcnoinv: "INV-002", fckdcust: "CUST-002" });
    const result = successful(reconcile([existing], [existing, added]));

    expect(result.findings).toEqual([]);
    expect(result.summary.newInvoiceCount).toBe(1);
  });

  it("fails closed on the same invoice bound to a different customer", () => {
    const result = reconcile([row()], [row({ fckdcust: "CUST-002", fdtgl: "2026-09-02" })]);

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({
        category: "CONFLICT",
        code: RECONCILIATION_ERROR_CODES.CUSTOMER_IDENTITY_CONFLICT,
      }),
    });
  });

  it("supports a same-date revised snapshot", () => {
    const result = successful(reconcile([row()], [row({ fnsaldo: "75" })], {
      previousSnapshotDate: "2026-09-17",
      candidateSnapshotDate: "2026-09-17",
    }));

    expect(result.findings.map((finding) => finding.type)).toEqual(["FINANCIAL_CHANGED"]);
  });

  it("fails closed when the candidate Snapshot Date is older", () => {
    const result = reconcile([row()], [row()], {
      previousSnapshotDate: "2026-09-17",
      candidateSnapshotDate: "2026-09-16",
    });

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ code: RECONCILIATION_ERROR_CODES.BACKDATED_CANDIDATE }),
    });
  });

  it("produces the same code-unit ordering regardless of row order", () => {
    const previous = [
      row({ fcnoinv: "z-last", fckdcust: "C-3" }),
      row({ fcnoinv: "A-first", fckdcust: "C-1" }),
      row({ fcnoinv: "a-middle", fckdcust: "C-2" }),
    ];
    const current = [
      row({
        fcnoinv: "a-middle",
        fckdcust: "C-2",
        fdtgl: "2026-09-02",
        fnsaldo: "0",
        fdjt: "2026-10-01",
      }),
      row({ fcnoinv: "A-first", fckdcust: "C-1", fnsaldo: "90" }),
    ];
    const first = successful(reconcile(previous, current));
    const second = successful(reconcile([...previous].reverse(), [...current].reverse()));

    expect(first).toEqual(second);
    expect(first.findings.map((finding) => `${finding.invoiceId}:${finding.type}`)).toEqual([
      "A-first:FINANCIAL_CHANGED",
      "a-middle:FINANCIAL_CHANGED",
      "a-middle:INVOICE_DATE_CHANGED",
      "a-middle:DUE_DATE_CHANGED",
      "a-middle:NO_LONGER_OUTSTANDING",
      "z-last:MISSING_FROM_IMPORT",
    ]);
  });

  it("does not mutate snapshots or rows and returns deeply frozen collection boundaries", () => {
    const previousRows = [row({ fcnmcust: "Old", sourceRowNumber: 2 })];
    const candidateRows = [row({ fcnmcust: "New", sourceRowNumber: 999, fdjt: "2026-10-01" })];
    const beforePrevious = previousRows.map(viewRow);
    const beforeCandidate = candidateRows.map(viewRow);
    const result = successful(reconcile(previousRows, candidateRows));

    expect(previousRows.map(viewRow)).toEqual(beforePrevious);
    expect(candidateRows.map(viewRow)).toEqual(beforeCandidate);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.findings)).toBe(true);
    expect(Object.isFrozen(result.findings[0])).toBe(true);
    expect(Object.isFrozen(result.findings[0].detail)).toBe(true);
    expect(Object.isFrozen(result.summary)).toBe(true);
    expect(Object.isFrozen(result.summary.countsByType)).toBe(true);
  });

  it("uses ExactDecimal equality without floating-point artifacts", () => {
    const exactPrevious = row({
      fnthrg: "0.1",
      fnongkir: "0.2",
      fnsaldo: "0.3",
    });
    const canonicallyEqual = row({
      fnthrg: "0.10",
      fnongkir: "0.20",
      fnsaldo: "0.30",
    });
    const preciseChange = row({
      fnthrg: "0.1",
      fnongkir: "0.2",
      fnsaldo: "1234567890.12",
    });

    expect(successful(reconcile([exactPrevious], [canonicallyEqual])).findings).toEqual([]);
    expect(successful(reconcile([exactPrevious], [preciseChange])).findings[0]).toEqual(
      expect.objectContaining({
        type: "FINANCIAL_CHANGED",
        detail: {
          changedFields: [{ field: "fnsaldo", previous: "0.3", current: "1234567890.12" }],
        },
      }),
    );
  });

  it("fails closed for a candidate rejected by CODEX-013 validation", () => {
    const rejected = row({ fnsaldo: "-1" });
    const result = reconcile([row()], [rejected]);

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ code: RECONCILIATION_ERROR_CODES.CANDIDATE_NOT_ELIGIBLE }),
    });
  });

  it("fails defensively on duplicate invoice identity in the previous snapshot", () => {
    const duplicate = row();
    const result = reconcile([duplicate, duplicate], [duplicate]);

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ code: RECONCILIATION_ERROR_CODES.DUPLICATE_PREVIOUS_INVOICE }),
    });
  });

  it("ignores source-row and display-name changes", () => {
    const result = successful(reconcile(
      [row({ fcnmcust: "Display Before", sourceRowNumber: 2 })],
      [row({ fcnmcust: "Display After", sourceRowNumber: 200 })],
    ));

    expect(result.findings).toEqual([]);
    expect(result.summary.unchangedInvoiceCount).toBe(1);
  });

  it("does not turn an unchanged formula warning into a reconciliation finding", () => {
    const warningRow = row({ fnsaldo: "99" });
    const result = successful(reconcile([warningRow], [warningRow]));

    expect(result.findings).toEqual([]);
    expect(result.summary.unchangedInvoiceCount).toBe(1);
  });

  it("reconciles a large synthetic snapshot without duplicate findings", () => {
    const previous = Array.from({ length: 500 }, (_, index) => row({
      fcnoinv: `INV-${String(index).padStart(4, "0")}`,
      fckdcust: `CUST-${String(index).padStart(4, "0")}`,
    }));
    const current = previous.slice(10).map((entry, offset) => {
      const originalIndex = offset + 10;
      if (originalIndex < 20) {
        return row({ fcnoinv: entry.fcnoinv, fckdcust: entry.fckdcust, fnsaldo: "0" });
      }
      if (originalIndex < 30) {
        return row({ fcnoinv: entry.fcnoinv, fckdcust: entry.fckdcust, fdjt: "2026-10-01" });
      }
      if (originalIndex < 40) {
        return row({ fcnoinv: entry.fcnoinv, fckdcust: entry.fckdcust, fnsaldo: "50" });
      }
      return entry;
    });
    current.push(...Array.from({ length: 20 }, (_, index) => row({
      fcnoinv: `INV-${String(index + 500).padStart(4, "0")}`,
      fckdcust: `CUST-${String(index + 500).padStart(4, "0")}`,
    })));

    const result = successful(reconcile(previous, current));
    expect(result.summary).toEqual({
      findingCount: 50,
      countsByType: {
        FINANCIAL_CHANGED: 20,
        INVOICE_DATE_CHANGED: 0,
        DUE_DATE_CHANGED: 10,
        NO_LONGER_OUTSTANDING: 10,
        OUTSTANDING_REOPENED: 0,
        MISSING_FROM_IMPORT: 10,
      },
      comparedInvoiceCount: 490,
      newInvoiceCount: 20,
      unchangedInvoiceCount: 460,
    });
    expect(new Set(result.findings.map((finding) => `${finding.invoiceId}:${finding.type}`)).size)
      .toBe(result.findings.length);
  });
});
