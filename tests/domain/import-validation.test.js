import { describe, expect, it } from "vitest";

import {
  DUE_DATE_BEFORE_INVOICE_DATE_MESSAGE,
  IMPORT_VALIDATION_ISSUE_CODES,
  IMPORT_VALIDATION_SEVERITIES,
  IMPORT_VALIDATION_STATUSES,
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  createNormalizedErpRow,
  validateImportCandidate,
} from "../../src/domain/import/index.js";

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
    fnongkir: "10",
    fnpisau: "5",
    fndp: "20",
    fntbyr: "30",
    fnsaldo: "65",
    sourceRowNumber: 2,
    ...overrides,
  }));
}

function candidate(overrides = {}) {
  return valueOf(createImportCandidate({
    snapshotDate: "2026-09-17",
    providedColumns: REQUIRED_ERP_COLUMNS,
    rows: [row()],
    ...overrides,
  }));
}

function issuesWithCode(result, code) {
  return result.issues.filter((issue) => issue.code === code);
}

function candidateView(value) {
  return {
    snapshotDate: value.snapshotDate,
    providedColumns: [...value.providedColumns],
    rows: value.rows.map((entry) => ({
      fcnoinv: entry.fcnoinv,
      fckdcust: entry.fckdcust,
      fdtgl: entry.fdtgl,
      fdjt: entry.fdjt,
      fnthrg: entry.fnthrg.toString(),
      fnongkir: entry.fnongkir.toString(),
      fnpisau: entry.fnpisau.toString(),
      fndp: entry.fndp.toString(),
      fntbyr: entry.fntbyr.toString(),
      fnsaldo: entry.fnsaldo.toString(),
      sourceRowNumber: entry.sourceRowNumber,
    })),
    latestAcceptedSnapshotDate: value.latestAcceptedSnapshotDate,
    existingInvoiceCustomerBindings: value.existingInvoiceCustomerBindings.map((binding) => ({
      ...binding,
    })),
  };
}

describe("normalized ERP row and candidate construction boundaries", () => {
  it("constructs all ten required fields with canonical domain primitives", () => {
    const normalized = row({
      fcnoinv: "00/Inv-A",
      fckdcust: "00-Cust/A",
      fcnmcust: "Synthetic Display Only",
    });

    expect(normalized).toMatchObject({
      fcnoinv: "00/Inv-A",
      fckdcust: "00-Cust/A",
      fdtgl: "2026-09-01",
      fdjt: "2026-09-30",
      fcnmcust: "Synthetic Display Only",
      sourceRowNumber: 2,
    });
    for (const field of ["fnthrg", "fnongkir", "fnpisau", "fndp", "fntbyr", "fnsaldo"]) {
      expect(normalized[field].constructor.name).toBe("ExactDecimal");
    }
    expect(Object.isFrozen(normalized)).toBe(true);
  });

  it.each([
    ["fcnoinv", ""],
    ["fckdcust", "   "],
    ["fdtgl", "01-Sep-26"],
    ["fdjt", "2026-02-30"],
    ["fnthrg", undefined],
    ["fnongkir", "1,000"],
    ["fnpisau", 1],
    ["fndp", " 1"],
    ["fntbyr", "1e3"],
    ["fnsaldo", null],
  ])("rejects invalid canonical construction for required field %s", (field, invalidValue) => {
    const result = createNormalizedErpRow({
      fcnoinv: "INV-001",
      fckdcust: "CUST-001",
      fdtgl: "2026-09-01",
      fdjt: "2026-09-30",
      fnthrg: "100",
      fnongkir: "10",
      fnpisau: "5",
      fndp: "20",
      fntbyr: "30",
      fnsaldo: "65",
      [field]: invalidValue,
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_NORMALIZED_ERP_ROW_FIELD");
    expect(result.error.details.field).toBe(field);
  });

  it("requires explicit canonical Snapshot Date and trusted normalized rows", () => {
    const invalidSnapshot = createImportCandidate({
      snapshotDate: "17-Sep-2026",
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: [row()],
    });
    const forgedRow = createImportCandidate({
      snapshotDate: "2026-09-17",
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: [{ ...row() }],
    });

    expect(invalidSnapshot.ok).toBe(false);
    expect(invalidSnapshot.error.code).toBe("INVALID_IMPORT_SNAPSHOT_DATE");
    expect(forgedRow.ok).toBe(false);
    expect(forgedRow.error.code).toBe("INVALID_IMPORT_CANDIDATE_ROW");
  });
});

describe("required columns and dataset validation", () => {
  it("accepts the complete required-column set structurally", () => {
    const result = validateImportCandidate(candidate());

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.MISSING_REQUIRED_COLUMN)).toEqual([]);
    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
  });

  it.each(REQUIRED_ERP_COLUMNS)("rejects a candidate missing required column %s", (missingColumn) => {
    const result = validateImportCandidate(candidate({
      providedColumns: REQUIRED_ERP_COLUMNS.filter((column) => column !== missingColumn),
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(result.candidateEligible).toBe(false);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.MISSING_REQUIRED_COLUMN))
      .toEqual([expect.objectContaining({
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        field: missingColumn,
      })]);
  });

  it("reports each missing required column without manufacturing defaults", () => {
    const result = validateImportCandidate(candidate({
      providedColumns: REQUIRED_ERP_COLUMNS.filter(
        (column) => !["fcnoinv", "fdtgl", "fnsaldo"].includes(column),
      ),
    }));

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.MISSING_REQUIRED_COLUMN)
      .map((issue) => issue.field)).toEqual(["fcnoinv", "fdtgl", "fnsaldo"]);
    expect(result.summary.fatalCount).toBe(3);
  });

  it("rejects valid headers with zero rows", () => {
    const result = validateImportCandidate(candidate({ rows: [] }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.EMPTY_DATASET))
      .toEqual([expect.objectContaining({ severity: IMPORT_VALIDATION_SEVERITIES.FATAL })]);
  });

  it("does not reject one valid row", () => {
    const result = validateImportCandidate(candidate({ rows: [row()] }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
    expect(result.candidateEligible).toBe(true);
  });
});

describe("invoice and customer identity validation", () => {
  it("rejects identical duplicate invoice rows without aggregation", () => {
    const result = validateImportCandidate(candidate({
      rows: [
        row({ fcnoinv: "INV-DUP", sourceRowNumber: 8 }),
        row({ fcnoinv: "INV-DUP", sourceRowNumber: 9 }),
      ],
    }));
    const duplicateIssue = issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.DUPLICATE_INVOICE);

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(duplicateIssue).toHaveLength(1);
    expect(duplicateIssue[0].details).toEqual({ invoiceId: "INV-DUP", sourceRows: [8, 9] });
  });

  it("rejects materially different duplicate invoice rows", () => {
    const result = validateImportCandidate(candidate({
      rows: [
        row({ fcnoinv: "INV-DUP", fnsaldo: "65", sourceRowNumber: 10 }),
        row({ fcnoinv: "INV-DUP", fnthrg: "200", fnsaldo: "165", sourceRowNumber: 11 }),
      ],
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.DUPLICATE_INVOICE)[0].details)
      .toEqual({ invoiceId: "INV-DUP", sourceRows: [10, 11] });
  });

  it("rejects a conflicting existing invoice/customer binding", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fcnoinv: "INV-KNOWN", fckdcust: "CUST-002" })],
      existingInvoiceCustomerBindings: [{ fcnoinv: "INV-KNOWN", fckdcust: "CUST-001" }],
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.CUSTOMER_IDENTITY_CONFLICT))
      .toEqual([expect.objectContaining({
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        details: expect.objectContaining({
          invoiceId: "INV-KNOWN",
          expectedCustomerId: "CUST-001",
          candidateCustomerId: "CUST-002",
        }),
      })]);
  });

  it("accepts an existing invoice/customer binding that matches exactly", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fcnoinv: "INV-KNOWN", fckdcust: "CUST-001" })],
      existingInvoiceCustomerBindings: [{ fcnoinv: "INV-KNOWN", fckdcust: "CUST-001" }],
    }));

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.CUSTOMER_IDENTITY_CONFLICT)).toEqual([]);
    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
  });
});

describe("outstanding and exact formula validation", () => {
  it.each([
    ["-1", IMPORT_VALIDATION_STATUSES.REJECTED, 1],
    ["0", IMPORT_VALIDATION_STATUSES.VALID, 0],
    ["0.01", IMPORT_VALIDATION_STATUSES.VALID, 0],
    ["100", IMPORT_VALIDATION_STATUSES.VALID, 0],
  ])("validates official outstanding %s without rounding", (amount, expectedStatus, expectedFatalCount) => {
    const result = validateImportCandidate(candidate({
      rows: [row({
        fnthrg: amount,
        fnongkir: "0",
        fnpisau: "0",
        fndp: "0",
        fntbyr: "0",
        fnsaldo: amount,
      })],
    }));

    expect(result.status).toBe(expectedStatus);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.NEGATIVE_OUTSTANDING))
      .toHaveLength(expectedFatalCount);
  });

  it("accepts an exactly reconciled formula", () => {
    const result = validateImportCandidate(candidate({ rows: [row()] }));

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.FORMULA_MISMATCH)).toEqual([]);
  });

  it("emits a warning only and preserves official fnsaldo for formula mismatch", () => {
    const normalized = row({ fnsaldo: "64.99" });
    const result = validateImportCandidate(candidate({ rows: [normalized] }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID_WITH_WARNINGS);
    expect(result.candidateEligible).toBe(true);
    expect(normalized.fnsaldo.toString()).toBe("64.99");
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.FORMULA_MISMATCH))
      .toEqual([expect.objectContaining({
        severity: IMPORT_VALIDATION_SEVERITIES.WARNING,
        details: expect.objectContaining({
          calculatedOutstanding: "65",
          officialOutstanding: "64.99",
        }),
      })]);
  });

  it("compares 0.1 + 0.2 to 0.3 exactly without floating-point tolerance", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({
        fnthrg: "0.1",
        fnongkir: "0.2",
        fnpisau: "0",
        fndp: "0",
        fntbyr: "0",
        fnsaldo: "0.3",
      })],
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.FORMULA_MISMATCH)).toEqual([]);
  });
});

describe("date chronology and Snapshot Date validation", () => {
  it("hard rejects Due Date before Invoice Date with the locked message", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fdtgl: "2026-09-10", fdjt: "2026-09-09" })],
    }));
    const dateIssue = issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.DUE_DATE_BEFORE_INVOICE_DATE)[0];

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(dateIssue.severity).toBe(IMPORT_VALIDATION_SEVERITIES.FATAL);
    expect(dateIssue.message).toBe(DUE_DATE_BEFORE_INVOICE_DATE_MESSAGE);
  });

  it.each([
    ["2026-09-10", "2026-09-10"],
    ["2026-09-10", "2026-09-11"],
  ])("accepts chronology Invoice Date %s and Due Date %s", (invoiceDate, dueDate) => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fdtgl: invoiceDate, fdjt: dueDate })],
    }));

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.DUE_DATE_BEFORE_INVOICE_DATE))
      .toEqual([]);
    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
  });

  it("rejects Invoice Date later than Snapshot Date", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fdtgl: "2026-09-18", fdjt: "2026-09-30" })],
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.FUTURE_INVOICE_DATE))
      .toEqual([expect.objectContaining({ severity: IMPORT_VALIDATION_SEVERITIES.FATAL })]);
  });

  it("accepts Invoice Date equal to Snapshot Date", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fdtgl: "2026-09-17", fdjt: "2026-09-17" })],
    }));

    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.FUTURE_INVOICE_DATE)).toEqual([]);
    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
  });

  it("accepts Due Date later than Snapshot Date without warning", () => {
    const result = validateImportCandidate(candidate({
      rows: [row({ fdjt: "2027-01-01" })],
    }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
    expect(result.issues).toEqual([]);
  });
});

describe("backdated Snapshot Date validation", () => {
  it.each([
    ["2026-09-16", IMPORT_VALIDATION_STATUSES.REJECTED, 1],
    ["2026-09-17", IMPORT_VALIDATION_STATUSES.VALID, 0],
    ["2026-09-18", IMPORT_VALIDATION_STATUSES.VALID, 0],
  ])("compares candidate %s to latest accepted 2026-09-17", (snapshotDate, expectedStatus, issueCount) => {
    const result = validateImportCandidate(candidate({
      snapshotDate,
      latestAcceptedSnapshotDate: "2026-09-17",
    }));

    expect(result.status).toBe(expectedStatus);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.BACKDATED_SNAPSHOT))
      .toHaveLength(issueCount);
  });

  it("does not invent previous state for a first import", () => {
    const result = validateImportCandidate(candidate({ latestAcceptedSnapshotDate: undefined }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.VALID);
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.BACKDATED_SNAPSHOT)).toEqual([]);
  });
});

describe("all-or-nothing diagnostics and immutability", () => {
  it("rejects the whole candidate when one of one hundred rows is fatal", () => {
    const validRows = Array.from({ length: 99 }, (_, index) => row({
      fcnoinv: `INV-VALID-${String(index + 1).padStart(3, "0")}`,
      sourceRowNumber: index + 2,
    }));
    const fatalRow = row({
      fcnoinv: "INV-FATAL-100",
      fnthrg: "-1",
      fnongkir: "0",
      fnpisau: "0",
      fndp: "0",
      fntbyr: "0",
      fnsaldo: "-1",
      sourceRowNumber: 101,
    });
    const result = validateImportCandidate(candidate({ rows: [...validRows, fatalRow] }));

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(result.candidateEligible).toBe(false);
    expect(result).not.toHaveProperty("validRows");
    expect(result).not.toHaveProperty("invalidRows");
    expect(issuesWithCode(result, IMPORT_VALIDATION_ISSUE_CODES.NEGATIVE_OUTSTANDING))
      .toHaveLength(1);
  });

  it("collects independent issues deterministically without mutating candidate input", () => {
    const first = row({
      fcnoinv: "INV-MULTI",
      fckdcust: "CUST-002",
      fdtgl: "2026-09-18",
      fdjt: "2026-09-01",
      fnthrg: "0",
      fnongkir: "0",
      fnpisau: "0",
      fndp: "0",
      fntbyr: "0",
      fnsaldo: "-1",
      sourceRowNumber: 20,
    });
    const second = row({
      fcnoinv: "INV-MULTI",
      fckdcust: "CUST-002",
      sourceRowNumber: 21,
    });
    const input = candidate({
      rows: [first, second],
      existingInvoiceCustomerBindings: [{ fcnoinv: "INV-MULTI", fckdcust: "CUST-001" }],
    });
    const before = candidateView(input);

    const result = validateImportCandidate(input);

    expect(result.status).toBe(IMPORT_VALIDATION_STATUSES.REJECTED);
    expect(result.issues.map((entry) => entry.code)).toEqual(expect.arrayContaining([
      IMPORT_VALIDATION_ISSUE_CODES.DUPLICATE_INVOICE,
      IMPORT_VALIDATION_ISSUE_CODES.CUSTOMER_IDENTITY_CONFLICT,
      IMPORT_VALIDATION_ISSUE_CODES.NEGATIVE_OUTSTANDING,
      IMPORT_VALIDATION_ISSUE_CODES.DUE_DATE_BEFORE_INVOICE_DATE,
      IMPORT_VALIDATION_ISSUE_CODES.FUTURE_INVOICE_DATE,
      IMPORT_VALIDATION_ISSUE_CODES.FORMULA_MISMATCH,
    ]));
    expect(candidateView(input)).toEqual(before);
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(input.rows)).toBe(true);
    expect(Object.isFrozen(result.issues)).toBe(true);
  });
});
