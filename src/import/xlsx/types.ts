import type {
  ExistingInvoiceCustomerBindingInput,
  ImportCandidate,
} from "../../domain/import/contracts.js";

export const XLSX_INGESTION_ISSUE_CODES = Object.freeze({
  UNSUPPORTED_FILE_TYPE: "UNSUPPORTED_FILE_TYPE",
  XLSX_READ_FAILED: "XLSX_READ_FAILED",
  NO_CANDIDATE_WORKSHEET: "NO_CANDIDATE_WORKSHEET",
  AMBIGUOUS_CANDIDATE_WORKSHEET: "AMBIGUOUS_CANDIDATE_WORKSHEET",
  AMBIGUOUS_HEADER_ROW: "AMBIGUOUS_HEADER_ROW",
  DUPLICATE_HEADER: "DUPLICATE_HEADER",
  EMPTY_ROW_IN_DATA_REGION: "EMPTY_ROW_IN_DATA_REGION",
  INVALID_IDENTIFIER_CELL: "INVALID_IDENTIFIER_CELL",
  INVALID_DATE_CELL: "INVALID_DATE_CELL",
  INVALID_DECIMAL_CELL: "INVALID_DECIMAL_CELL",
  INVALID_DISPLAY_CELL: "INVALID_DISPLAY_CELL",
  FORMULA_RESULT_MISSING: "FORMULA_RESULT_MISSING",
  MERGED_REQUIRED_DATA_CELL: "MERGED_REQUIRED_DATA_CELL",
  ROW_NORMALIZATION_FAILED: "ROW_NORMALIZATION_FAILED",
  CANDIDATE_CONSTRUCTION_FAILED: "CANDIDATE_CONSTRUCTION_FAILED",
} as const);

export type XlsxIngestionIssueCode =
  (typeof XLSX_INGESTION_ISSUE_CODES)[keyof typeof XLSX_INGESTION_ISSUE_CODES];

export type XlsxIngestionIssue = Readonly<{
  code: XlsxIngestionIssueCode;
  message: string;
  sheetName?: string;
  rowNumber?: number;
  column?: string;
  cause?: string;
}>;

export type WorkbookImportInput = Readonly<{
  filename: string;
  bytes: ArrayBuffer | Uint8Array;
  snapshotDate: unknown;
  latestAcceptedSnapshotDate?: unknown;
  existingInvoiceCustomerBindings?: readonly ExistingInvoiceCustomerBindingInput[];
}>;

export type WorkbookImportMetadata = Readonly<{
  sheetCount: number;
  selectedSheetName: string;
  headerRowNumber: number;
  logicalDataRowCount: number;
  dateSystem: "1900" | "1904";
}>;

export type WorkbookImportSuccess = Readonly<{
  ok: true;
  value: Readonly<{
    candidate: ImportCandidate;
    workbookMetadata: WorkbookImportMetadata;
  }>;
}>;

export type WorkbookImportFailure = Readonly<{
  ok: false;
  issues: readonly XlsxIngestionIssue[];
}>;

export type WorkbookImportResult = WorkbookImportSuccess | WorkbookImportFailure;

export type CellContext = Readonly<{
  sheetName: string;
  rowNumber: number;
  column: string;
}>;

export function xlsxIssue(
  code: XlsxIngestionIssueCode,
  message: string,
  context?: Partial<CellContext> & Readonly<{ cause?: string }>,
): XlsxIngestionIssue {
  return Object.freeze({ code, message, ...context });
}

export function xlsxFailure(
  issues: readonly XlsxIngestionIssue[],
): WorkbookImportFailure {
  return Object.freeze({
    ok: false,
    issues: Object.freeze([...issues]),
  });
}
