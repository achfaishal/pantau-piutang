import { compareDateOnly } from "../shared/date-only.js";
import { parseExactDecimal } from "../shared/exact-decimal.js";
import {
  REQUIRED_ERP_COLUMNS,
  type ImportCandidate,
  type NormalizedErpRow,
  type RequiredErpColumn,
} from "./contracts.js";

export const IMPORT_VALIDATION_SEVERITIES = {
  FATAL: "FATAL",
  WARNING: "WARNING",
  CONFIRMATION: "CONFIRMATION",
} as const;

export type ImportValidationSeverity =
  (typeof IMPORT_VALIDATION_SEVERITIES)[keyof typeof IMPORT_VALIDATION_SEVERITIES];

export const IMPORT_VALIDATION_STATUSES = {
  VALID: "VALID",
  VALID_WITH_WARNINGS: "VALID_WITH_WARNINGS",
  CONFIRMATION_REQUIRED: "CONFIRMATION_REQUIRED",
  REJECTED: "REJECTED",
} as const;

export type ImportValidationStatus =
  (typeof IMPORT_VALIDATION_STATUSES)[keyof typeof IMPORT_VALIDATION_STATUSES];

export const IMPORT_VALIDATION_ISSUE_CODES = {
  MISSING_REQUIRED_COLUMN: "MISSING_REQUIRED_COLUMN",
  EMPTY_DATASET: "EMPTY_DATASET",
  DUPLICATE_INVOICE: "DUPLICATE_INVOICE",
  CUSTOMER_IDENTITY_CONFLICT: "CUSTOMER_IDENTITY_CONFLICT",
  NEGATIVE_OUTSTANDING: "NEGATIVE_OUTSTANDING",
  DUE_DATE_BEFORE_INVOICE_DATE: "DUE_DATE_BEFORE_INVOICE_DATE",
  FUTURE_INVOICE_DATE: "FUTURE_INVOICE_DATE",
  FORMULA_MISMATCH: "FORMULA_MISMATCH",
  BACKDATED_SNAPSHOT: "BACKDATED_SNAPSHOT",
} as const;

export type ImportValidationIssueCode =
  (typeof IMPORT_VALIDATION_ISSUE_CODES)[keyof typeof IMPORT_VALIDATION_ISSUE_CODES];

export type ImportValidationIssue = Readonly<{
  code: ImportValidationIssueCode;
  severity: ImportValidationSeverity;
  message: string;
  sourceRowNumber?: number;
  field?: RequiredErpColumn | "snapshotDate";
  relatedFields?: readonly RequiredErpColumn[];
  details?: Readonly<Record<string, unknown>>;
}>;

export type ImportValidationSummary = Readonly<{
  fatalCount: number;
  warningCount: number;
  confirmationCount: number;
}>;

export type ImportValidationResult = Readonly<{
  status: ImportValidationStatus;
  candidateEligible: boolean;
  issues: readonly ImportValidationIssue[];
  summary: ImportValidationSummary;
}>;

export const DUE_DATE_BEFORE_INVOICE_DATE_MESSAGE =
  "Import ditolak: ditemukan Due Date yang lebih awal dari Invoice Date. Periksa kembali data pada ERP/export. Tidak ada data yang berubah.";

const zeroResult = parseExactDecimal("0");
if (!zeroResult.ok) throw new Error("ExactDecimal zero constant is invalid.");
const ZERO = zeroResult.value;

function rowLocation(row: NormalizedErpRow, rowIndex: number): number {
  return row.sourceRowNumber ?? rowIndex + 1;
}

function issue(input: ImportValidationIssue): ImportValidationIssue {
  return Object.freeze({
    ...input,
    ...(input.relatedFields === undefined
      ? {}
      : { relatedFields: Object.freeze([...input.relatedFields]) }),
    ...(input.details === undefined
      ? {}
      : { details: Object.freeze({ ...input.details }) }),
  });
}

function validateRequiredColumns(candidate: ImportCandidate, issues: ImportValidationIssue[]): void {
  const provided = new Set(candidate.providedColumns);
  for (const requiredColumn of REQUIRED_ERP_COLUMNS) {
    if (provided.has(requiredColumn)) continue;
    issues.push(issue({
      code: IMPORT_VALIDATION_ISSUE_CODES.MISSING_REQUIRED_COLUMN,
      severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
      field: requiredColumn,
      message: `Required ERP column ${requiredColumn} is missing.`,
      details: { column: requiredColumn },
    }));
  }
}

function validateCandidateDates(candidate: ImportCandidate, issues: ImportValidationIssue[]): void {
  if (
    candidate.latestAcceptedSnapshotDate !== null &&
    compareDateOnly(candidate.snapshotDate, candidate.latestAcceptedSnapshotDate) < 0
  ) {
    issues.push(issue({
      code: IMPORT_VALIDATION_ISSUE_CODES.BACKDATED_SNAPSHOT,
      severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
      field: "snapshotDate",
      message: "Candidate Snapshot Date is older than the latest accepted Snapshot Date.",
      details: {
        candidateSnapshotDate: candidate.snapshotDate,
        latestAcceptedSnapshotDate: candidate.latestAcceptedSnapshotDate,
      },
    }));
  }
}

function validateDuplicateInvoices(candidate: ImportCandidate, issues: ImportValidationIssue[]): void {
  const locationsByInvoice = new Map<string, number[]>();
  candidate.rows.forEach((row, index) => {
    const locations = locationsByInvoice.get(row.fcnoinv) ?? [];
    locations.push(rowLocation(row, index));
    locationsByInvoice.set(row.fcnoinv, locations);
  });
  for (const [invoiceId, sourceRows] of locationsByInvoice) {
    if (sourceRows.length < 2) continue;
    issues.push(issue({
      code: IMPORT_VALIDATION_ISSUE_CODES.DUPLICATE_INVOICE,
      severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
      field: "fcnoinv",
      message: "Duplicate invoice identifier exists within the import candidate.",
      details: {
        invoiceId,
        sourceRows: Object.freeze([...sourceRows]),
      },
    }));
  }
}

function validateRows(candidate: ImportCandidate, issues: ImportValidationIssue[]): void {
  const knownCustomerByInvoice = new Map(
    candidate.existingInvoiceCustomerBindings.map((binding) => [binding.fcnoinv, binding.fckdcust]),
  );

  candidate.rows.forEach((row, index) => {
    const sourceRowNumber = rowLocation(row, index);
    const knownCustomerId = knownCustomerByInvoice.get(row.fcnoinv);
    if (knownCustomerId !== undefined && knownCustomerId !== row.fckdcust) {
      issues.push(issue({
        code: IMPORT_VALIDATION_ISSUE_CODES.CUSTOMER_IDENTITY_CONFLICT,
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        sourceRowNumber,
        field: "fckdcust",
        relatedFields: ["fcnoinv", "fckdcust"],
        message: "Invoice identifier conflicts with its existing canonical customer binding.",
        details: {
          invoiceId: row.fcnoinv,
          expectedCustomerId: knownCustomerId,
          candidateCustomerId: row.fckdcust,
        },
      }));
    }

    if (row.fnsaldo.compare(ZERO) < 0) {
      issues.push(issue({
        code: IMPORT_VALIDATION_ISSUE_CODES.NEGATIVE_OUTSTANDING,
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        sourceRowNumber,
        field: "fnsaldo",
        message: "Official ERP outstanding must not be negative.",
        details: { invoiceId: row.fcnoinv, outstanding: row.fnsaldo.toString() },
      }));
    }

    if (compareDateOnly(row.fdjt, row.fdtgl) < 0) {
      issues.push(issue({
        code: IMPORT_VALIDATION_ISSUE_CODES.DUE_DATE_BEFORE_INVOICE_DATE,
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        sourceRowNumber,
        field: "fdjt",
        relatedFields: ["fdtgl", "fdjt"],
        message: DUE_DATE_BEFORE_INVOICE_DATE_MESSAGE,
        details: {
          invoiceId: row.fcnoinv,
          invoiceDate: row.fdtgl,
          dueDate: row.fdjt,
        },
      }));
    }

    if (compareDateOnly(row.fdtgl, candidate.snapshotDate) > 0) {
      issues.push(issue({
        code: IMPORT_VALIDATION_ISSUE_CODES.FUTURE_INVOICE_DATE,
        severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
        sourceRowNumber,
        field: "fdtgl",
        relatedFields: ["fdtgl"],
        message: "Invoice Date is later than the candidate Snapshot Date.",
        details: {
          invoiceId: row.fcnoinv,
          invoiceDate: row.fdtgl,
          snapshotDate: candidate.snapshotDate,
        },
      }));
    }

    const calculatedOutstanding = row.fnthrg
      .add(row.fnongkir)
      .add(row.fnpisau)
      .subtract(row.fndp)
      .subtract(row.fntbyr);
    if (!calculatedOutstanding.equals(row.fnsaldo)) {
      issues.push(issue({
        code: IMPORT_VALIDATION_ISSUE_CODES.FORMULA_MISMATCH,
        severity: IMPORT_VALIDATION_SEVERITIES.WARNING,
        sourceRowNumber,
        field: "fnsaldo",
        relatedFields: ["fnthrg", "fnongkir", "fnpisau", "fndp", "fntbyr", "fnsaldo"],
        message: "ERP formula components do not exactly reconcile to official fnsaldo.",
        details: {
          invoiceId: row.fcnoinv,
          calculatedOutstanding: calculatedOutstanding.toString(),
          officialOutstanding: row.fnsaldo.toString(),
        },
      }));
    }
  });
}

export function validateImportCandidate(candidate: ImportCandidate): ImportValidationResult {
  const issues: ImportValidationIssue[] = [];
  validateRequiredColumns(candidate, issues);
  if (candidate.rows.length === 0) {
    issues.push(issue({
      code: IMPORT_VALIDATION_ISSUE_CODES.EMPTY_DATASET,
      severity: IMPORT_VALIDATION_SEVERITIES.FATAL,
      message: "Import candidate contains zero invoice rows and cannot represent an accepted snapshot.",
    }));
  }
  validateCandidateDates(candidate, issues);
  validateDuplicateInvoices(candidate, issues);
  validateRows(candidate, issues);

  const fatalCount = issues.filter((entry) => entry.severity === IMPORT_VALIDATION_SEVERITIES.FATAL).length;
  const warningCount = issues.filter((entry) => entry.severity === IMPORT_VALIDATION_SEVERITIES.WARNING).length;
  const confirmationCount = issues.filter(
    (entry) => entry.severity === IMPORT_VALIDATION_SEVERITIES.CONFIRMATION,
  ).length;
  const status = fatalCount > 0
    ? IMPORT_VALIDATION_STATUSES.REJECTED
    : confirmationCount > 0
      ? IMPORT_VALIDATION_STATUSES.CONFIRMATION_REQUIRED
      : warningCount > 0
        ? IMPORT_VALIDATION_STATUSES.VALID_WITH_WARNINGS
        : IMPORT_VALIDATION_STATUSES.VALID;

  return Object.freeze({
    status,
    candidateEligible:
      status === IMPORT_VALIDATION_STATUSES.VALID ||
      status === IMPORT_VALIDATION_STATUSES.VALID_WITH_WARNINGS,
    issues: Object.freeze(issues),
    summary: Object.freeze({ fatalCount, warningCount, confirmationCount }),
  });
}
