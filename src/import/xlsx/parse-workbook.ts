import * as XLSX from "xlsx";

import {
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  createNormalizedErpRow,
  type NormalizedErpRow,
  type NormalizedErpRowInput,
  type RequiredErpColumn,
} from "../../domain/import/contracts.js";
import {
  normalizeDateCell,
  normalizeDecimalCell,
  normalizeIdentifierCell,
  normalizeOptionalDisplayCell,
} from "./normalize-cell.js";
import {
  XLSX_INGESTION_ISSUE_CODES,
  type CellContext,
  type WorkbookImportInput,
  type WorkbookImportMetadata,
  type WorkbookImportResult,
  type XlsxIngestionIssue,
  xlsxFailure,
  xlsxIssue,
} from "./types.js";

const MAX_HEADER_SEARCH_ROWS = 100;
const OPTIONAL_DISPLAY_COLUMN = "fcnmcust";
const IDENTIFIER_FIELDS = Object.freeze(["fcnoinv", "fckdcust"] as const);
const DATE_FIELDS = Object.freeze(["fdtgl", "fdjt"] as const);

type HeaderSelection = Readonly<{
  sheetName: string;
  worksheet: XLSX.WorkSheet;
  headerRow: number;
  columns: ReadonlyMap<string, number>;
  providedColumns: readonly string[];
}>;

function getCell(
  worksheet: XLSX.WorkSheet,
  row: number,
  column: number,
): XLSX.CellObject | undefined {
  return worksheet[XLSX.utils.encode_cell({ r: row, c: column })] as
    | XLSX.CellObject
    | undefined;
}

function cellHasContent(cell: XLSX.CellObject | undefined): boolean {
  if (cell === undefined || cell.t === "z") return false;
  if (cell.f !== undefined) return true;
  return cell.v !== undefined && cell.v !== null && cell.v !== "";
}

function candidateHeaderRows(
  worksheet: XLSX.WorkSheet,
): Array<Readonly<{
  row: number;
  columns: ReadonlyMap<string, number>;
  providedColumns: readonly string[];
  duplicateCanonicalHeaders: readonly string[];
}>> {
  if (worksheet["!ref"] === undefined) return [];
  const range = XLSX.utils.decode_range(worksheet["!ref"]);
  const lastSearchRow = Math.min(range.e.r, range.s.r + MAX_HEADER_SEARCH_ROWS - 1);
  const cellsByRow = new Map<number, Array<Readonly<{ column: number; value: string }>>>();

  for (const address of Object.keys(worksheet)) {
    if (address.startsWith("!")) continue;
    const position = XLSX.utils.decode_cell(address);
    if (position.r < range.s.r || position.r > lastSearchRow) continue;
    const cell = worksheet[address] as XLSX.CellObject | undefined;
    if (
      cell?.f !== undefined ||
      cell?.t !== "s" ||
      typeof cell.v !== "string" ||
      cell.v.length === 0
    ) continue;
    const rowCells = cellsByRow.get(position.r) ?? [];
    rowCells.push(Object.freeze({ column: position.c, value: cell.v }));
    cellsByRow.set(position.r, rowCells);
  }

  const candidates = [];
  for (const [row, cells] of cellsByRow) {
    cells.sort((left, right) => left.column - right.column);
    const columns = new Map<string, number>();
    const duplicates = new Set<string>();
    for (const cell of cells) {
      if (columns.has(cell.value)) {
        if (
          REQUIRED_ERP_COLUMNS.includes(cell.value as RequiredErpColumn) ||
          cell.value === OPTIONAL_DISPLAY_COLUMN
        ) duplicates.add(cell.value);
      } else {
        columns.set(cell.value, cell.column);
      }
    }
    if (REQUIRED_ERP_COLUMNS.every((field) => columns.has(field))) {
      candidates.push(Object.freeze({
        row,
        columns,
        providedColumns: Object.freeze(cells.map((cell) => cell.value)),
        duplicateCanonicalHeaders: Object.freeze([...duplicates]),
      }));
    }
  }
  return candidates;
}

function cellIsMerged(
  worksheet: XLSX.WorkSheet,
  row: number,
  column: number,
): boolean {
  return (worksheet["!merges"] ?? []).some((range) => (
    row >= range.s.r &&
    row <= range.e.r &&
    column >= range.s.c &&
    column <= range.e.c
  ));
}

function selectWorkbookSheet(workbook: XLSX.WorkBook):
  | Readonly<{ ok: true; value: HeaderSelection }>
  | Readonly<{ ok: false; issues: readonly XlsxIngestionIssue[] }> {
  const selections: HeaderSelection[] = [];
  const structuralIssues: XlsxIngestionIssue[] = [];

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (worksheet === undefined) continue;
    const candidates = candidateHeaderRows(worksheet);
    if (candidates.length > 1) {
      structuralIssues.push(xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.AMBIGUOUS_HEADER_ROW,
        "Worksheet contains more than one canonical required-header row.",
        { sheetName },
      ));
      continue;
    }
    const candidate = candidates[0];
    if (candidate === undefined) continue;
    if (candidate.duplicateCanonicalHeaders.length > 0) {
      structuralIssues.push(xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.DUPLICATE_HEADER,
        "Canonical ERP header occurs more than once in a candidate header row.",
        { sheetName, rowNumber: candidate.row + 1 },
      ));
      continue;
    }
    const mergedHeader = REQUIRED_ERP_COLUMNS.find((field) => {
      const column = candidate.columns.get(field);
      return column !== undefined && cellIsMerged(worksheet, candidate.row, column);
    });
    if (mergedHeader !== undefined) {
      structuralIssues.push(xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.MERGED_REQUIRED_DATA_CELL,
        "Merged cells cannot supply canonical required-header values.",
        { sheetName, rowNumber: candidate.row + 1, column: mergedHeader },
      ));
      continue;
    }
    selections.push(Object.freeze({
      sheetName,
      worksheet,
      headerRow: candidate.row,
      columns: candidate.columns,
      providedColumns: candidate.providedColumns,
    }));
  }

  if (structuralIssues.length > 0) {
    return Object.freeze({ ok: false, issues: Object.freeze(structuralIssues) });
  }
  if (selections.length === 0) {
    return Object.freeze({
      ok: false,
      issues: Object.freeze([xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.NO_CANDIDATE_WORKSHEET,
        "No worksheet contains one unambiguous canonical required-header set.",
      )]),
    });
  }
  if (selections.length > 1) {
    return Object.freeze({
      ok: false,
      issues: Object.freeze([xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.AMBIGUOUS_CANDIDATE_WORKSHEET,
        "More than one worksheet contains the canonical required-header set.",
      )]),
    });
  }
  return Object.freeze({ ok: true, value: selections[0] as HeaderSelection });
}

function contextFor(
  selection: HeaderSelection,
  row: number,
  column: string,
): CellContext {
  return Object.freeze({
    sheetName: selection.sheetName,
    rowNumber: row + 1,
    column,
  });
}

function normalizeRow(
  selection: HeaderSelection,
  rowNumber: number,
  date1904: boolean,
): Readonly<{ ok: true; value: NormalizedErpRow }>
  | Readonly<{ ok: false; issues: readonly XlsxIngestionIssue[] }> {
  const issues: XlsxIngestionIssue[] = [];
  const values: Record<string, unknown> = {
    sourceRowNumber: rowNumber + 1,
  };

  for (const field of REQUIRED_ERP_COLUMNS) {
    const columnIndex = selection.columns.get(field);
    if (columnIndex === undefined) continue;
    const context = contextFor(selection, rowNumber, field);
    if (cellIsMerged(selection.worksheet, rowNumber, columnIndex)) {
      issues.push(xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.MERGED_REQUIRED_DATA_CELL,
        "Merged cells cannot supply required ERP business values.",
        context,
      ));
      continue;
    }
    const cell = getCell(selection.worksheet, rowNumber, columnIndex);
    const normalized = IDENTIFIER_FIELDS.includes(field as (typeof IDENTIFIER_FIELDS)[number])
      ? normalizeIdentifierCell(cell, field === "fcnoinv" ? "invoice" : "customer", context)
      : DATE_FIELDS.includes(field as (typeof DATE_FIELDS)[number])
        ? normalizeDateCell(cell, date1904, context)
        : normalizeDecimalCell(cell, context);
    if (!normalized.ok) issues.push(normalized.issue);
    else values[field] = normalized.value;
  }

  const displayColumn = selection.columns.get(OPTIONAL_DISPLAY_COLUMN);
  if (displayColumn !== undefined) {
    const display = normalizeOptionalDisplayCell(
      getCell(selection.worksheet, rowNumber, displayColumn),
      contextFor(selection, rowNumber, OPTIONAL_DISPLAY_COLUMN),
    );
    if (!display.ok) issues.push(display.issue);
    else if (display.value !== undefined) values.fcnmcust = display.value;
  }

  if (issues.length > 0) {
    return Object.freeze({ ok: false, issues: Object.freeze(issues) });
  }
  const normalizedRow = createNormalizedErpRow({
    fcnoinv: values.fcnoinv,
    fckdcust: values.fckdcust,
    fdtgl: values.fdtgl,
    fdjt: values.fdjt,
    fnthrg: values.fnthrg,
    fnongkir: values.fnongkir,
    fnpisau: values.fnpisau,
    fndp: values.fndp,
    fntbyr: values.fntbyr,
    fnsaldo: values.fnsaldo,
    fcnmcust: values.fcnmcust,
    sourceRowNumber: values.sourceRowNumber,
  } satisfies NormalizedErpRowInput);
  if (!normalizedRow.ok) {
    return Object.freeze({
      ok: false,
      issues: Object.freeze([xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.ROW_NORMALIZATION_FAILED,
        "Normalized row could not be constructed through the canonical domain boundary.",
        {
          sheetName: selection.sheetName,
          rowNumber: rowNumber + 1,
          cause: normalizedRow.error.code,
        },
      )]),
    });
  }
  return Object.freeze({ ok: true, value: normalizedRow.value });
}

function dataRegionRows(selection: HeaderSelection): readonly number[] {
  const relevantColumns = REQUIRED_ERP_COLUMNS
    .map((field) => selection.columns.get(field))
    .filter((value): value is number => value !== undefined);
  const optionalColumn = selection.columns.get(OPTIONAL_DISPLAY_COLUMN);
  if (optionalColumn !== undefined) relevantColumns.push(optionalColumn);

  const range = selection.worksheet["!ref"] === undefined
    ? null
    : XLSX.utils.decode_range(selection.worksheet["!ref"]);
  if (range === null || range.e.r <= selection.headerRow) return Object.freeze([]);

  let lastLogicalRow = selection.headerRow;
  for (let row = selection.headerRow + 1; row <= range.e.r; row += 1) {
    if (relevantColumns.some((column) => cellHasContent(getCell(selection.worksheet, row, column)))) {
      lastLogicalRow = row;
    }
  }
  if (lastLogicalRow === selection.headerRow) return Object.freeze([]);
  return Object.freeze(Array.from(
    { length: lastLogicalRow - selection.headerRow },
    (_, index) => selection.headerRow + index + 1,
  ));
}

function bytesFromInput(bytes: ArrayBuffer | Uint8Array): Uint8Array | null {
  if (bytes instanceof Uint8Array) return Uint8Array.from(bytes);
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes.slice(0));
  return null;
}

export function parseXlsxWorkbook(input: WorkbookImportInput): WorkbookImportResult {
  if (typeof input.filename !== "string" || !/\.xlsx$/i.test(input.filename)) {
    return xlsxFailure([xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.UNSUPPORTED_FILE_TYPE,
      "ERP ingestion accepts only .xlsx workbooks.",
    )]);
  }
  const bytes = bytesFromInput(input.bytes);
  if (
    bytes === null ||
    bytes.byteLength < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    return xlsxFailure([xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.XLSX_READ_FAILED,
      "Workbook bytes are not a readable XLSX ZIP package.",
    )]);
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, {
      type: "array",
      raw: true,
      cellDates: false,
      cellFormula: true,
      cellNF: true,
      cellText: true,
      sheetStubs: true,
    });
  } catch {
    return xlsxFailure([xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.XLSX_READ_FAILED,
      "Workbook could not be parsed as XLSX.",
    )]);
  }

  const selected = selectWorkbookSheet(workbook);
  if (!selected.ok) return xlsxFailure(selected.issues);

  const date1904 = workbook.Workbook?.WBProps?.date1904 === true;
  const rowNumbers = dataRegionRows(selected.value);
  const normalizedRows: NormalizedErpRow[] = [];
  const issues: XlsxIngestionIssue[] = [];
  for (const rowNumber of rowNumbers) {
    const requiredCells = REQUIRED_ERP_COLUMNS.map((field) => {
      const column = selected.value.columns.get(field);
      return column === undefined ? undefined : getCell(selected.value.worksheet, rowNumber, column);
    });
    if (requiredCells.every((cell) => !cellHasContent(cell))) {
      issues.push(xlsxIssue(
        XLSX_INGESTION_ISSUE_CODES.EMPTY_ROW_IN_DATA_REGION,
        "Completely blank row occurs inside the logical ERP data region.",
        { sheetName: selected.value.sheetName, rowNumber: rowNumber + 1 },
      ));
      continue;
    }
    const normalized = normalizeRow(selected.value, rowNumber, date1904);
    if (!normalized.ok) issues.push(...normalized.issues);
    else normalizedRows.push(normalized.value);
  }
  if (issues.length > 0) return xlsxFailure(issues);

  const candidate = createImportCandidate({
    snapshotDate: input.snapshotDate,
    providedColumns: selected.value.providedColumns,
    rows: normalizedRows,
    latestAcceptedSnapshotDate: input.latestAcceptedSnapshotDate,
    existingInvoiceCustomerBindings: input.existingInvoiceCustomerBindings,
  });
  if (!candidate.ok) {
    return xlsxFailure([xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.CANDIDATE_CONSTRUCTION_FAILED,
      "Workbook context could not construct the canonical ImportCandidate.",
      { cause: candidate.error.code },
    )]);
  }

  const workbookMetadata: WorkbookImportMetadata = Object.freeze({
    sheetCount: workbook.SheetNames.length,
    selectedSheetName: selected.value.sheetName,
    headerRowNumber: selected.value.headerRow + 1,
    logicalDataRowCount: normalizedRows.length,
    dateSystem: date1904 ? "1904" : "1900",
  });
  return Object.freeze({
    ok: true,
    value: Object.freeze({ candidate: candidate.value, workbookMetadata }),
  });
}
