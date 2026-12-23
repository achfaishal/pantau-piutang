import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import {
  REQUIRED_ERP_COLUMNS,
  fingerprintValidatedCandidate,
  validateImportCandidate,
} from "../../src/domain/import/index.js";
import { createWebCryptoSha256Hasher } from "../../src/import/web-crypto-sha256.js";
import {
  XLSX_INGESTION_ISSUE_CODES,
  parseXlsxWorkbook,
} from "../../src/import/xlsx/index.js";

const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];

function baseRow(overrides = {}) {
  const values = {
    fcnoinv: "000INV-01",
    fckdcust: "000CUST",
    fdtgl: "01-Sep-26",
    fdjt: "30-Sep-26",
    fnthrg: 100.25,
    fnongkir: 10,
    fnpisau: 5,
    fndp: 20,
    fntbyr: 30.25,
    fnsaldo: 65,
    fcnmcust: "Synthetic Display",
    ...overrides,
  };
  return HEADERS.map((header) => values[header]);
}

function workbookBytes(sheetSpecs, options = {}) {
  const workbook = XLSX.utils.book_new();
  for (const spec of sheetSpecs) {
    const worksheet = XLSX.utils.aoa_to_sheet(spec.rows);
    spec.mutate?.(worksheet);
    XLSX.utils.book_append_sheet(workbook, worksheet, spec.name);
  }
  if (options.date1904) {
    workbook.Workbook = { WBProps: { date1904: true } };
  }
  return XLSX.write(workbook, { type: "array", bookType: "xlsx" });
}

function parse(bytes, overrides = {}) {
  return parseXlsxWorkbook({
    filename: "synthetic.xlsx",
    bytes,
    snapshotDate: "2026-09-30",
    existingInvoiceCustomerBindings: [],
    ...overrides,
  });
}

function successful(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((issue) => issue.code).join(","));
  return result.value;
}

function issueCodes(result) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

function excelSerial(year, month, day, date1904 = false) {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return (Date.UTC(year, month - 1, day) - epoch) / 86_400_000;
}

describe("XLSX workbook and header selection", () => {
  it("parses one canonical worksheet into an immutable ImportCandidate", () => {
    const result = parse(workbookBytes([{ name: "ERP", rows: [HEADERS, baseRow()] }]));
    const value = successful(result);

    expect(value.workbookMetadata).toEqual({
      sheetCount: 1,
      selectedSheetName: "ERP",
      headerRowNumber: 1,
      logicalDataRowCount: 1,
      dateSystem: "1900",
    });
    expect(value.candidate.rows).toHaveLength(1);
    expect(value.candidate.rows[0]).toMatchObject({
      fcnoinv: "000INV-01",
      fckdcust: "000CUST",
      fdtgl: "2026-09-01",
      fdjt: "2026-09-30",
      fcnmcust: "Synthetic Display",
      sourceRowNumber: 2,
    });
    expect(value.candidate.rows[0].fnthrg.toString()).toBe("100.25");
    expect(Object.isFrozen(value.candidate)).toBe(true);
    expect(Object.isFrozen(value.workbookMetadata)).toBe(true);
  });

  it("selects the only sheet with the complete canonical header set", () => {
    const result = parse(workbookBytes([
      { name: "Notes", rows: [["not", "erp"]] },
      { name: "ERP", rows: [["title"], [], HEADERS, baseRow()] },
    ]));

    expect(successful(result).workbookMetadata).toMatchObject({
      sheetCount: 2,
      selectedSheetName: "ERP",
      headerRowNumber: 3,
    });
  });

  it("fails when no sheet has all exact required headers", () => {
    const missing = HEADERS.filter((header) => header !== "fnsaldo");
    const result = parse(workbookBytes([{ name: "ERP", rows: [missing, baseRow()] }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.NO_CANDIDATE_WORKSHEET);
  });

  it("fails closed when two worksheets qualify", () => {
    const result = parse(workbookBytes([
      { name: "ERP-A", rows: [HEADERS, baseRow()] },
      { name: "ERP-B", rows: [HEADERS, baseRow({ fcnoinv: "INV-02" })] },
    ]));

    expect(issueCodes(result)).toContain(
      XLSX_INGESTION_ISSUE_CODES.AMBIGUOUS_CANDIDATE_WORKSHEET,
    );
  });

  it("fails closed when a worksheet has two canonical header rows", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow(), HEADERS, baseRow({ fcnoinv: "INV-02" })],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.AMBIGUOUS_HEADER_ROW);
  });

  it("rejects duplicate canonical headers", () => {
    const duplicateHeaders = ["fcnoinv", ...HEADERS];
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [duplicateHeaders, ["duplicate", ...baseRow()]],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.DUPLICATE_HEADER);
  });

  it("does not case-fold or alias headers", () => {
    const aliased = HEADERS.map((header) => header === "fcnoinv" ? "FCNOINV" : header);
    const result = parse(workbookBytes([{ name: "ERP", rows: [aliased, baseRow()] }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.NO_CANDIDATE_WORKSHEET);
  });

  it("accepts only XLSX extension and valid ZIP bytes", () => {
    const bytes = workbookBytes([{ name: "ERP", rows: [HEADERS, baseRow()] }]);
    const wrongExtension = parse(bytes, { filename: "synthetic.xls" });
    const invalidBytes = parse(new Uint8Array([1, 2, 3, 4]));

    expect(issueCodes(wrongExtension)).toContain(XLSX_INGESTION_ISSUE_CODES.UNSUPPORTED_FILE_TYPE);
    expect(issueCodes(invalidBytes)).toContain(XLSX_INGESTION_ISSUE_CODES.XLSX_READ_FAILED);
  });
});

describe("logical XLSX data region", () => {
  it("ignores trailing relevant blanks and used-range inflation in unrelated columns", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow(), [], []],
      mutate(worksheet) {
        worksheet.Z1000 = { t: "s", v: "non-ERP trailing metadata" };
        worksheet["!ref"] = "A1:Z1000";
      },
    }]);

    expect(successful(parse(bytes)).candidate.rows).toHaveLength(1);
  });

  it("rejects an internal blank row between business rows", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow(), [], baseRow({ fcnoinv: "INV-02" })],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.EMPTY_ROW_IN_DATA_REGION);
  });

  it("does not silently drop a partially populated row", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fdjt: undefined })],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL);
  });

  it("returns no candidate when any source row fails normalization", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow(), baseRow({ fcnoinv: "INV-02", fdjt: "31-Feb-26" })],
    }]));

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("value.candidate");
    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL);
  });

  it("constructs an empty candidate and leaves empty-dataset rejection to CODEX-013", () => {
    const candidate = successful(parse(workbookBytes([{ name: "ERP", rows: [HEADERS] }]))).candidate;
    const validation = validateImportCandidate(candidate);

    expect(candidate.rows).toEqual([]);
    expect(validation.candidateEligible).toBe(false);
    expect(validation.issues.map((issue) => issue.code)).toContain("EMPTY_DATASET");
  });

  it("parses hidden business rows instead of treating visibility as business logic", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet["!rows"] = [undefined, { hidden: true }];
      },
    }]);

    expect(successful(parse(bytes)).candidate.rows).toHaveLength(1);
  });

  it("rejects required business values supplied through merged cells", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 1, c: 1 } }];
      },
    }]);

    expect(issueCodes(parse(bytes))).toContain(
      XLSX_INGESTION_ISSUE_CODES.MERGED_REQUIRED_DATA_CELL,
    );
  });
});

describe("identifier, date, and monetary normalization", () => {
  it("preserves leading-zero textual IDs, case, and punctuation", () => {
    const candidate = successful(parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fcnoinv: "00/Inv-A", fckdcust: "00-Cust/A" })],
    }]))).candidate;

    expect(candidate.rows[0].fcnoinv).toBe("00/Inv-A");
    expect(candidate.rows[0].fckdcust).toBe("00-Cust/A");
  });

  it("rejects numeric identifier cells even when number formatting displays leading zeroes", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.A2 = { t: "n", v: 12345, z: "000000", w: "012345" };
      },
    }]);
    const result = parse(bytes);

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_IDENTIFIER_CELL);
  });

  it("preserves domain rejection of surrounding identifier whitespace", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fckdcust: " CUST-1" })],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_IDENTIFIER_CELL);
  });

  it("normalizes strict DD-Mon-YY text with an explicit 2000-based year rule", () => {
    const row = successful(parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fdtgl: "02-Jan-26", fdjt: "03-Feb-26" })],
    }]))).candidate.rows[0];

    expect(row.fdtgl).toBe("2026-01-02");
    expect(row.fdjt).toBe("2026-02-03");
  });

  it("normalizes a real Excel serial without timezone conversion", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.D2 = {
          t: "n",
          v: excelSerial(2026, 9, 30),
          z: "dd-mmm-yy",
        };
      },
    }]);

    expect(successful(parse(bytes)).candidate.rows[0].fdjt).toBe("2026-09-30");
  });

  it("respects the workbook 1904 date system", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.C2 = { t: "n", v: excelSerial(2026, 9, 1, true), z: "dd-mmm-yy" };
        worksheet.D2 = { t: "n", v: excelSerial(2026, 9, 30, true), z: "dd-mmm-yy" };
      },
    }], { date1904: true });
    const value = successful(parse(bytes));

    expect(value.workbookMetadata.dateSystem).toBe("1904");
    expect(value.candidate.rows[0]).toMatchObject({
      fdtgl: "2026-09-01",
      fdjt: "2026-09-30",
    });
  });

  it.each(["2026-09-01", "1-Sep-26", "31-Feb-26", "01-sep-26"])(
    "rejects unsupported or invalid date text %s",
    (invalidDate) => {
      const result = parse(workbookBytes([{
        name: "ERP",
        rows: [HEADERS, baseRow({ fdtgl: invalidDate })],
      }]));

      expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL);
    },
  );

  it("rejects Excel serials carrying a time component", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.D2 = { t: "n", v: excelSerial(2026, 9, 30) + 0.5, z: "dd-mmm-yy hh:mm" };
      },
    }]);

    expect(issueCodes(parse(bytes))).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL);
  });

  it("normalizes numeric and strict text money directly into ExactDecimal", () => {
    const candidate = successful(parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({
        fnthrg: 1234567890.12,
        fnongkir: "0.10",
        fnpisau: "0.01",
        fndp: "0",
        fntbyr: "0",
        fnsaldo: "1234567890.23",
      })],
    }]))).candidate;

    expect(candidate.rows[0].fnthrg.toString()).toBe("1234567890.12");
    expect(candidate.rows[0].fnongkir.toString()).toBe("0.1");
    expect(candidate.rows[0].fnpisau.toString()).toBe("0.01");
  });

  it.each(["1,234.56", "1.234,56", "Rp 1.000"])(
    "rejects locale-ambiguous monetary text %s",
    (invalidMoney) => {
      const result = parse(workbookBytes([{
        name: "ERP",
        rows: [HEADERS, baseRow({ fnthrg: invalidMoney })],
      }]));

      expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL);
    },
  );

  it("rejects numeric values whose canonical form uses scientific notation", () => {
    const result = parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fnongkir: 1e-7 })],
    }]));

    expect(issueCodes(result)).toContain(XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL);
  });

  it("uses stored formula results without evaluating formula expressions", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.E2 = { t: "n", v: 100.25, f: "50+50.25" };
      },
    }]);

    expect(successful(parse(bytes)).candidate.rows[0].fnthrg.toString()).toBe("100.25");
  });

  it("fails when a formula has no stored result", () => {
    const bytes = workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
      mutate(worksheet) {
        worksheet.E2 = { t: "n", f: "50+50.25" };
      },
    }]);

    expect(issueCodes(parse(bytes))).toContain(XLSX_INGESTION_ISSUE_CODES.FORMULA_RESULT_MISSING);
  });
});

describe("domain handoff boundaries", () => {
  it("passes Snapshot Date and prior identity context through without workbook inference", () => {
    const value = successful(parse(
      workbookBytes([{ name: "ERP", rows: [HEADERS, baseRow()] }]),
      {
        snapshotDate: "2026-10-01",
        latestAcceptedSnapshotDate: "2026-09-30",
        existingInvoiceCustomerBindings: [{
          fcnoinv: "000INV-01",
          fckdcust: "000CUST",
        }],
      },
    ));

    expect(value.candidate.snapshotDate).toBe("2026-10-01");
    expect(value.candidate.latestAcceptedSnapshotDate).toBe("2026-09-30");
    expect(value.candidate.existingInvoiceCustomerBindings).toEqual([{
      fcnoinv: "000INV-01",
      fckdcust: "000CUST",
    }]);
  });

  it("leaves negative-outstanding and formula rules to CODEX-013", () => {
    const candidate = successful(parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow({ fnsaldo: -1 })],
    }]))).candidate;
    const validation = validateImportCandidate(candidate);

    expect(candidate.rows[0].fnsaldo.toString()).toBe("-1");
    expect(validation.candidateEligible).toBe(false);
    expect(validation.issues.map((issue) => issue.code)).toContain("NEGATIVE_OUTSTANDING");
  });

  it("proves XLSX → candidate → validation → fingerprint integration", async () => {
    const candidate = successful(parse(workbookBytes([{
      name: "ERP",
      rows: [HEADERS, baseRow()],
    }]))).candidate;
    const validation = validateImportCandidate(candidate);
    const first = await fingerprintValidatedCandidate(candidate, createWebCryptoSha256Hasher());
    const second = await fingerprintValidatedCandidate(candidate, createWebCryptoSha256Hasher());

    expect(validation.candidateEligible).toBe(true);
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    if (first.ok) expect(first.value.digest).toMatch(/^[0-9a-f]{64}$/);
  });
});
