import {
  createImportCandidate,
  isNormalizedErpRow,
  REQUIRED_ERP_COLUMNS,
  type ImportCandidate,
  type NormalizedErpRow,
} from "../import/contracts.js";
import { validateImportCandidate } from "../import/validation.js";
import { compareDateOnly, parseDateOnly } from "../shared/date-only.js";
import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "../shared/domain-result.js";
import { parseExactDecimal } from "../shared/exact-decimal.js";
import {
  RECONCILIATION_ERROR_CODES,
  RECONCILIATION_FINANCIAL_FIELDS,
  RECONCILIATION_FINDING_TYPES,
  type FinancialChangedFinding,
  type ReconcileSnapshotsInput,
  type ReconciliationCountsByType,
  type ReconciliationFinding,
  type ReconciliationResult,
  type ReconciliationSnapshot,
  type ReconciliationSnapshotInput,
} from "./types.js";

const ZERO_RESULT = parseExactDecimal("0");
if (!ZERO_RESULT.ok) throw new Error("ExactDecimal zero constant is invalid.");
const ZERO = ZERO_RESULT.value;

function compareCodeUnits(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function cloneCandidate(candidate: ImportCandidate): DomainResult<ImportCandidate> {
  return createImportCandidate({
    snapshotDate: candidate.snapshotDate,
    providedColumns: candidate.providedColumns,
    rows: candidate.rows,
    latestAcceptedSnapshotDate: candidate.latestAcceptedSnapshotDate,
    existingInvoiceCustomerBindings: candidate.existingInvoiceCustomerBindings,
  });
}

function preparePreviousSnapshot(
  input: ReconciliationSnapshotInput,
): DomainResult<ReconciliationSnapshot> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_PREVIOUS_SNAPSHOT,
      "Previous reconciliation snapshot must be an object.",
    );
  }

  const snapshotDate = parseDateOnly(input.snapshotDate);
  if (!snapshotDate.ok || !Array.isArray(input.rows) || input.rows.some((row) => !isNormalizedErpRow(row))) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_PREVIOUS_SNAPSHOT,
      "Previous reconciliation snapshot must contain a canonical date and normalized ERP rows.",
    );
  }

  const seen = new Set<string>();
  for (const row of input.rows) {
    if (seen.has(row.fcnoinv)) {
      return domainFailure(
        "CONFLICT",
        RECONCILIATION_ERROR_CODES.DUPLICATE_PREVIOUS_INVOICE,
        "Previous accepted snapshot contains a duplicate invoice identifier.",
        { invoiceId: row.fcnoinv },
      );
    }
    seen.add(row.fcnoinv);
  }

  const syntheticCandidate = createImportCandidate({
    snapshotDate: snapshotDate.value,
    providedColumns: REQUIRED_ERP_COLUMNS,
    rows: input.rows,
  });
  if (!syntheticCandidate.ok) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_PREVIOUS_SNAPSHOT,
      "Previous reconciliation snapshot could not be constructed from normalized ERP state.",
      { cause: syntheticCandidate.error.code },
    );
  }

  const validation = validateImportCandidate(syntheticCandidate.value);
  if (!validation.candidateEligible) {
    return domainFailure(
      "BUSINESS_RULE_VIOLATION",
      RECONCILIATION_ERROR_CODES.PREVIOUS_SNAPSHOT_NOT_ELIGIBLE,
      "Previous accepted snapshot violates accepted-snapshot invariants.",
      { validationStatus: validation.status, issues: validation.issues },
    );
  }

  return domainSuccess(Object.freeze({
    snapshotDate: snapshotDate.value,
    rows: Object.freeze([...input.rows]),
  }));
}

function changedFinancialFields(
  previous: NormalizedErpRow,
  current: NormalizedErpRow,
): FinancialChangedFinding["detail"]["changedFields"] {
  return Object.freeze(RECONCILIATION_FINANCIAL_FIELDS.flatMap((field) => {
    if (previous[field].equals(current[field])) return [];
    return [Object.freeze({
      field,
      previous: previous[field].toString(),
      current: current[field].toString(),
    })];
  }));
}

function frozenFinding<T extends ReconciliationFinding>(finding: T): T {
  return Object.freeze({
    ...finding,
    detail: Object.freeze(finding.detail),
  }) as T;
}

function emptyCounts(): Record<keyof ReconciliationCountsByType, number> {
  return {
    FINANCIAL_CHANGED: 0,
    INVOICE_DATE_CHANGED: 0,
    DUE_DATE_CHANGED: 0,
    NO_LONGER_OUTSTANDING: 0,
    OUTSTANDING_REOPENED: 0,
    MISSING_FROM_IMPORT: 0,
  };
}

export function reconcileSnapshots(
  input: ReconcileSnapshotsInput,
): DomainResult<ReconciliationResult> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_INPUT,
      "Reconciliation input must provide a previous snapshot and an eligible candidate.",
    );
  }

  const previousResult = preparePreviousSnapshot(input.previousSnapshot);
  if (!previousResult.ok) return previousResult;

  if (typeof input.candidate !== "object" || input.candidate === null) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_CANDIDATE,
      "Reconciliation candidate must be created through the import candidate boundary.",
    );
  }
  const candidateResult = cloneCandidate(input.candidate);
  if (!candidateResult.ok) {
    return domainFailure(
      "INVALID_INPUT",
      RECONCILIATION_ERROR_CODES.INVALID_CANDIDATE,
      "Reconciliation candidate must be created through the import candidate boundary.",
      { cause: candidateResult.error.code },
    );
  }
  const candidate = candidateResult.value;

  if (compareDateOnly(candidate.snapshotDate, previousResult.value.snapshotDate) < 0) {
    return domainFailure(
      "BUSINESS_RULE_VIOLATION",
      RECONCILIATION_ERROR_CODES.BACKDATED_CANDIDATE,
      "Candidate Snapshot Date must not be older than the previous accepted Snapshot Date.",
      {
        previousSnapshotDate: previousResult.value.snapshotDate,
        candidateSnapshotDate: candidate.snapshotDate,
      },
    );
  }

  const candidateValidation = validateImportCandidate(candidate);
  if (!candidateValidation.candidateEligible) {
    return domainFailure(
      "BUSINESS_RULE_VIOLATION",
      RECONCILIATION_ERROR_CODES.CANDIDATE_NOT_ELIGIBLE,
      "Rejected or confirmation-pending candidates cannot be reconciled.",
      { validationStatus: candidateValidation.status, issues: candidateValidation.issues },
    );
  }

  const previousByInvoice = new Map(
    previousResult.value.rows.map((row) => [row.fcnoinv, row] as const),
  );
  const candidateByInvoice = new Map(candidate.rows.map((row) => [row.fcnoinv, row] as const));
  const invoiceIds = [...new Set([...previousByInvoice.keys(), ...candidateByInvoice.keys()])]
    .sort(compareCodeUnits);

  for (const invoiceId of invoiceIds) {
    const previous = previousByInvoice.get(invoiceId);
    const current = candidateByInvoice.get(invoiceId);
    if (previous === undefined || current === undefined) continue;
    if (previous.fckdcust !== current.fckdcust) {
      return domainFailure(
        "CONFLICT",
        RECONCILIATION_ERROR_CODES.CUSTOMER_IDENTITY_CONFLICT,
        "The same invoice identifier is bound to different canonical customers across snapshots.",
        {
          invoiceId,
          previousCustomerId: previous.fckdcust,
          candidateCustomerId: current.fckdcust,
        },
      );
    }
  }

  const findings: ReconciliationFinding[] = [];
  const counts = emptyCounts();
  let comparedInvoiceCount = 0;
  let newInvoiceCount = 0;
  let unchangedInvoiceCount = 0;

  const addFinding = (finding: ReconciliationFinding): void => {
    findings.push(frozenFinding(finding));
    counts[finding.type] += 1;
  };

  for (const invoiceId of invoiceIds) {
    const previous = previousByInvoice.get(invoiceId);
    const current = candidateByInvoice.get(invoiceId);
    if (previous === undefined && current !== undefined) {
      newInvoiceCount += 1;
      continue;
    }
    if (previous !== undefined && current === undefined) {
      if (previous.fnsaldo.compare(ZERO) > 0) {
        addFinding({
          type: RECONCILIATION_FINDING_TYPES.MISSING_FROM_IMPORT,
          invoiceId: previous.fcnoinv,
          customerId: previous.fckdcust,
          detail: { previousOutstanding: previous.fnsaldo.toString() },
        });
      }
      continue;
    }
    if (previous === undefined || current === undefined) continue;

    comparedInvoiceCount += 1;
    const findingCountBeforeInvoice = findings.length;
    const financialChanges = changedFinancialFields(previous, current);
    if (financialChanges.length > 0) {
      addFinding({
        type: RECONCILIATION_FINDING_TYPES.FINANCIAL_CHANGED,
        invoiceId,
        customerId: current.fckdcust,
        detail: { changedFields: financialChanges },
      });
    }
    if (previous.fdtgl !== current.fdtgl) {
      addFinding({
        type: RECONCILIATION_FINDING_TYPES.INVOICE_DATE_CHANGED,
        invoiceId,
        customerId: current.fckdcust,
        detail: {
          previousInvoiceDate: previous.fdtgl,
          currentInvoiceDate: current.fdtgl,
        },
      });
    }
    if (previous.fdjt !== current.fdjt) {
      addFinding({
        type: RECONCILIATION_FINDING_TYPES.DUE_DATE_CHANGED,
        invoiceId,
        customerId: current.fckdcust,
        detail: {
          previousDueDate: previous.fdjt,
          currentDueDate: current.fdjt,
        },
      });
    }

    const previousOutstanding = previous.fnsaldo.compare(ZERO);
    const currentOutstanding = current.fnsaldo.compare(ZERO);
    if (previousOutstanding > 0 && currentOutstanding === 0) {
      addFinding({
        type: RECONCILIATION_FINDING_TYPES.NO_LONGER_OUTSTANDING,
        invoiceId,
        customerId: current.fckdcust,
        detail: {
          previousOutstanding: previous.fnsaldo.toString(),
          currentOutstanding: current.fnsaldo.toString(),
        },
      });
    } else if (previousOutstanding === 0 && currentOutstanding > 0) {
      addFinding({
        type: RECONCILIATION_FINDING_TYPES.OUTSTANDING_REOPENED,
        invoiceId,
        customerId: current.fckdcust,
        detail: {
          previousOutstanding: previous.fnsaldo.toString(),
          currentOutstanding: current.fnsaldo.toString(),
        },
      });
    }

    if (findings.length === findingCountBeforeInvoice) unchangedInvoiceCount += 1;
  }

  const frozenCounts = Object.freeze({ ...counts });
  const summary = Object.freeze({
    findingCount: findings.length,
    countsByType: frozenCounts,
    comparedInvoiceCount,
    newInvoiceCount,
    unchangedInvoiceCount,
  });

  return domainSuccess(Object.freeze({
    previousSnapshotDate: previousResult.value.snapshotDate,
    candidateSnapshotDate: candidate.snapshotDate,
    findings: Object.freeze(findings),
    summary,
  }));
}
