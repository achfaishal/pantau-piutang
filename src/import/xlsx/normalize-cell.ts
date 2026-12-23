import * as XLSX from "xlsx";

import { parseDateOnly } from "../../domain/shared/date-only.js";
import { parseExactDecimal } from "../../domain/shared/exact-decimal.js";
import {
  createCustomerId,
  createInvoiceId,
} from "../../domain/shared/identifiers.js";
import {
  XLSX_INGESTION_ISSUE_CODES,
  type CellContext,
  type XlsxIngestionIssue,
  xlsxIssue,
} from "./types.js";

type CellResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; issue: XlsxIngestionIssue }>;

const ERP_MONTHS = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const);
const ERP_TEXT_DATE_PATTERN = /^(\d{2})-([A-Z][a-z]{2})-(\d{2})$/;

function success<T>(value: T): CellResult<T> {
  return Object.freeze({ ok: true, value });
}

function failure<T>(issue: XlsxIngestionIssue): CellResult<T> {
  return Object.freeze({ ok: false, issue });
}

function formulaHasNoStoredResult(cell: XLSX.CellObject | undefined): boolean {
  return cell?.f !== undefined && (cell.v === undefined || cell.v === null);
}

function formulaResultFailure(context: CellContext): CellResult<never> {
  return failure(xlsxIssue(
    XLSX_INGESTION_ISSUE_CODES.FORMULA_RESULT_MISSING,
    "Formula cell does not contain a usable stored result.",
    context,
  ));
}

export function normalizeIdentifierCell(
  cell: XLSX.CellObject | undefined,
  kind: "invoice" | "customer",
  context: CellContext,
): CellResult<string> {
  if (formulaHasNoStoredResult(cell)) return formulaResultFailure(context);
  if (
    cell === undefined ||
    cell.f !== undefined ||
    cell.t !== "s" ||
    typeof cell.v !== "string"
  ) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_IDENTIFIER_CELL,
      "Identifier cell must contain an exact stored text value.",
      context,
    ));
  }

  const parsed = kind === "invoice"
    ? createInvoiceId(cell.v)
    : createCustomerId(cell.v);
  if (!parsed.ok) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_IDENTIFIER_CELL,
      "Identifier cell does not satisfy the canonical textual identifier contract.",
      { ...context, cause: parsed.error.code },
    ));
  }
  return success(parsed.value);
}

function canonicalDate(
  year: number,
  month: number,
  day: number,
  context: CellContext,
): CellResult<string> {
  const value = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = parseDateOnly(value);
  if (!parsed.ok) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
      "Date cell does not represent a valid Gregorian calendar date.",
      { ...context, cause: parsed.error.code },
    ));
  }
  return success(parsed.value);
}

function normalizeErpTextDate(value: string, context: CellContext): CellResult<string> {
  const match = ERP_TEXT_DATE_PATTERN.exec(value);
  if (match === null) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
      "Text date must use the evidenced DD-Mon-YY format.",
      context,
    ));
  }
  const monthIndex = ERP_MONTHS.indexOf(match[2] as (typeof ERP_MONTHS)[number]);
  if (monthIndex < 0 || match[1] === undefined || match[3] === undefined) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
      "Text date contains an unsupported English month token.",
      context,
    ));
  }

  // Current direct-export evidence is from the 2000s. This avoids JavaScript's
  // implicit two-digit-year rules while keeping the conversion explicit.
  return canonicalDate(
    2000 + Number(match[3]),
    monthIndex + 1,
    Number(match[1]),
    context,
  );
}

function normalizeExcelSerialDate(
  value: number,
  date1904: boolean,
  context: CellContext,
): CellResult<string> {
  if (!Number.isFinite(value) || value < 0) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
      "Excel date serial must be a finite non-negative number.",
      context,
    ));
  }
  const parsed = XLSX.SSF.parse_date_code(value, { date1904 }) as
    | Readonly<{ y: number; m: number; d: number; H: number; M: number; S: number; u: number }>
    | null;
  if (
    parsed === null ||
    parsed.H !== 0 ||
    parsed.M !== 0 ||
    parsed.S !== 0 ||
    parsed.u !== 0
  ) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
      "Excel date cell must represent a date without a time component.",
      context,
    ));
  }
  return canonicalDate(parsed.y, parsed.m, parsed.d, context);
}

export function normalizeDateCell(
  cell: XLSX.CellObject | undefined,
  date1904: boolean,
  context: CellContext,
): CellResult<string> {
  if (formulaHasNoStoredResult(cell)) return formulaResultFailure(context);
  if (cell?.t === "s" && typeof cell.v === "string") {
    return normalizeErpTextDate(cell.v, context);
  }
  if (cell?.t === "n" && typeof cell.v === "number") {
    return normalizeExcelSerialDate(cell.v, date1904, context);
  }
  return failure(xlsxIssue(
    XLSX_INGESTION_ISSUE_CODES.INVALID_DATE_CELL,
    "Date cell must contain strict DD-Mon-YY text or an Excel date serial.",
    context,
  ));
}

function numericCellToDecimalText(
  value: number,
  context: CellContext,
): CellResult<string> {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL,
      "Numeric monetary cell is outside the safely recoverable range.",
      context,
    ));
  }
  const text = String(value);
  if (/[eE]/.test(text)) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL,
      "Scientific-notation monetary cells are not accepted by this adapter.",
      context,
    ));
  }
  return success(text);
}

export function normalizeDecimalCell(
  cell: XLSX.CellObject | undefined,
  context: CellContext,
): CellResult<string> {
  if (formulaHasNoStoredResult(cell)) return formulaResultFailure(context);

  let text: CellResult<string>;
  if (cell?.t === "n" && typeof cell.v === "number") {
    text = numericCellToDecimalText(cell.v, context);
  } else if (cell?.t === "s" && typeof cell.v === "string") {
    text = success(cell.v);
  } else {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL,
      "Monetary cell must contain a numeric value or strict plain-decimal text.",
      context,
    ));
  }
  if (!text.ok) return text;

  const parsed = parseExactDecimal(text.value);
  if (!parsed.ok) {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DECIMAL_CELL,
      "Monetary cell does not satisfy the exact-decimal contract.",
      { ...context, cause: parsed.error.code },
    ));
  }
  return success(parsed.value.toString());
}

export function normalizeOptionalDisplayCell(
  cell: XLSX.CellObject | undefined,
  context: CellContext,
): CellResult<string | undefined> {
  if (cell === undefined || (cell.f === undefined && (cell.v === undefined || cell.v === ""))) {
    return success(undefined);
  }
  if (formulaHasNoStoredResult(cell)) return formulaResultFailure(context);
  if (cell.f !== undefined || cell.t !== "s" || typeof cell.v !== "string") {
    return failure(xlsxIssue(
      XLSX_INGESTION_ISSUE_CODES.INVALID_DISPLAY_CELL,
      "Optional customer display cell must contain stored text when supplied.",
      context,
    ));
  }
  return success(cell.v);
}
