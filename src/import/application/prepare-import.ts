import { createAuditService } from "../../audit/audit-service.js";
import { AUDIT_ENTITY_TYPES, AUDIT_EVENT_TYPES } from "../../audit/taxonomy.js";
import type { AuditClock } from "../../audit/types.js";
import { requireCapability } from "../../authorization/require-capability.js";
import { AUTHORIZATION_ERROR_CODES } from "../../authorization/authorization-result.js";
import {
  SNAPSHOT_CLASSIFICATIONS,
  businessContentFingerprintsEqual,
  classifySnapshotCandidate,
  fingerprintValidatedCandidate,
  validateImportCandidate,
  type ImportValidationIssue,
  type Sha256Hasher,
} from "../../domain/import/index.js";
import {
  RECONCILIATION_FINDING_TYPE_ORDER,
  reconcileSnapshots,
  type ReconciliationFinding,
  type ReconciliationFindingType,
  type ReconciliationSummary,
} from "../../domain/reconciliation/index.js";
import { CAPABILITIES } from "../../domain/authorization/policy.js";
import { parseDateOnly, type DateOnly } from "../../domain/shared/date-only.js";
import { D1GuardConflictError } from "../../persistence/d1-batch-executor.js";
import { createWebCryptoSha256Hasher } from "../web-crypto-sha256.js";
import { parseXlsxWorkbook } from "../xlsx/index.js";
import type { XlsxIngestionIssue } from "../xlsx/types.js";
import {
  IMPORT_PREPARATION_ERROR_CODES,
  type ActiveBaselineExpectation,
  type EmptyReconciliationSummary,
  type ImportAttemptWrite,
  type ImportPreparationFailure,
  type ImportPreparationPreview,
  type ImportPreparationRepository,
  type PersistedPreparedCandidate,
  type PrepareErpImportInput,
  type PrepareErpImportResult,
} from "./types.js";

const EXPECTED_EXPORT_RANGE_START = "2025-05-01";

const EMPTY_COUNTS = Object.freeze(Object.fromEntries(
  RECONCILIATION_FINDING_TYPE_ORDER.map((type) => [type, 0]),
) as Record<ReconciliationFindingType, number>);

const EMPTY_RECONCILIATION_SUMMARY: EmptyReconciliationSummary = Object.freeze({
  findingCount: 0,
  countsByType: EMPTY_COUNTS,
  comparedInvoiceCount: 0,
  newInvoiceCount: 0,
  unchangedInvoiceCount: 0,
});

class StaleImportBaselineError extends Error {}

export type PrepareErpImportOptions = Readonly<{
  repository: ImportPreparationRepository;
  hasher?: Sha256Hasher;
  idGenerator?: () => string;
  auditClock?: AuditClock;
  auditCryptoApi?: Crypto;
}>;

type ExportRangeContext = Readonly<{
  startDate: DateOnly | null;
  endDate: DateOnly | null;
  confirmationRequired: boolean;
}>;

function failure(
  code: ImportPreparationFailure["error"]["code"],
  message: string,
  details: Omit<ImportPreparationFailure["error"], "code" | "message"> = {},
): ImportPreparationFailure {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ code, message, ...details }),
  });
}

function exportRangeContext(
  input: PrepareErpImportInput["declaredExportRange"],
  snapshotDate: DateOnly,
): ExportRangeContext {
  if (input === undefined) {
    return Object.freeze({ startDate: null, endDate: null, confirmationRequired: true });
  }
  const start = parseDateOnly(input.startDate);
  const end = parseDateOnly(input.endDate);
  return Object.freeze({
    startDate: start.ok ? start.value : null,
    endDate: end.ok ? end.value : null,
    confirmationRequired: !(
      input.verified === true &&
      start.ok &&
      end.ok &&
      start.value === EXPECTED_EXPORT_RANGE_START &&
      end.value === snapshotDate
    ),
  });
}

function sanitizedXlsxIssues(issues: readonly XlsxIngestionIssue[]): readonly Readonly<Record<string, unknown>>[] {
  return Object.freeze(issues.map((issue) => Object.freeze({
    code: issue.code,
    ...(issue.rowNumber === undefined ? {} : { sourceRowNumber: issue.rowNumber }),
    ...(issue.column === undefined ? {} : { field: issue.column }),
    ...(issue.cause === undefined ? {} : { cause: issue.cause }),
  })));
}

function sanitizedValidationIssues(
  issues: readonly ImportValidationIssue[],
): readonly Readonly<Record<string, unknown>>[] {
  return Object.freeze(issues.map((issue) => Object.freeze({
    code: issue.code,
    severity: issue.severity,
    ...(issue.sourceRowNumber === undefined ? {} : { sourceRowNumber: issue.sourceRowNumber }),
    ...(issue.field === undefined ? {} : { field: issue.field }),
    ...(issue.relatedFields === undefined ? {} : { relatedFields: [...issue.relatedFields] }),
  })));
}

function attemptWrite(input: Readonly<{
  id: string;
  snapshotDate: DateOnly;
  userId: string;
  status: ImportAttemptWrite["status"];
  filename: string;
  expectedBaseline: ActiveBaselineExpectation;
  exportRange: ExportRangeContext;
  fingerprint?: ImportAttemptWrite["fingerprint"];
  classification?: ImportAttemptWrite["classification"];
  failureCode?: string;
  failureSummary?: string;
  failureDetails?: readonly Readonly<Record<string, unknown>>[];
}>): ImportAttemptWrite {
  return Object.freeze({
    id: input.id,
    snapshotDate: input.snapshotDate,
    uploadedByUserId: input.userId,
    status: input.status,
    sourceFileName: input.filename,
    fingerprint: input.fingerprint ?? null,
    classification: input.classification ?? null,
    expectedBaseline: input.expectedBaseline,
    declaredExportRangeStart: input.exportRange.startDate,
    declaredExportRangeEnd: input.exportRange.endDate,
    exportRangeConfirmationRequired: input.exportRange.confirmationRequired,
    failureCode: input.failureCode ?? null,
    failureSummary: input.failureSummary ?? null,
    failureDetailsJson: input.failureDetails === undefined
      ? null
      : JSON.stringify(input.failureDetails),
  });
}

function findingTypesMatch(
  expected: readonly ReconciliationFinding[],
  actual: readonly ReconciliationFindingType[],
): boolean {
  const left = expected.map((finding) => finding.type).sort();
  const right = [...actual].sort();
  return left.length === right.length && left.every((type, index) => type === right[index]);
}

export function createPrepareErpImport(options: PrepareErpImportOptions) {
  const repository = options.repository;
  const hasher = options.hasher ?? createWebCryptoSha256Hasher();
  const createId = options.idGenerator ?? (() => globalThis.crypto.randomUUID());

  return async function prepareErpImport(input: PrepareErpImportInput): Promise<PrepareErpImportResult> {
    const authorization = requireCapability(input.authentication, CAPABILITIES.ERP_UPLOAD);
    if (!authorization.ok) {
      return authorization.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED
        ? failure(IMPORT_PREPARATION_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.")
        : failure(IMPORT_PREPARATION_ERROR_CODES.FORBIDDEN, "ERP upload capability is required.");
    }
    if (!input.authentication?.ok) {
      return failure(IMPORT_PREPARATION_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.");
    }
    const actor = input.authentication.value;
    const snapshotDate = parseDateOnly(input.snapshotDate);
    if (!snapshotDate.ok) {
      return failure(
        IMPORT_PREPARATION_ERROR_CODES.XLSX_INGESTION_FAILED,
        "Snapshot Date must be an explicit canonical date-only value.",
      );
    }

    let baseline;
    try {
      baseline = await repository.loadBaseline();
    } catch {
      return failure(
        IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
        "The active financial baseline could not be resolved safely.",
      );
    }
    const exportRange = exportRangeContext(input.declaredExportRange, snapshotDate.value);
    const filename = typeof input.filename === "string" && input.filename.length > 0
      ? input.filename.slice(0, 500)
      : "invalid-upload";
    const importAttemptId = createId();

    const parsed = parseXlsxWorkbook({
      filename: input.filename,
      bytes: input.workbookBytes,
      snapshotDate: snapshotDate.value,
      latestAcceptedSnapshotDate: baseline.acceptedSnapshot?.snapshotDate ?? null,
      existingInvoiceCustomerBindings: baseline.existingInvoiceCustomerBindings,
    });

    const persistRejection = async (
      code: "XLSX_INGESTION_FAILED" | "IMPORT_VALIDATION_REJECTED",
      summary: string,
      diagnostics: readonly Readonly<Record<string, unknown>>[],
    ): Promise<ImportPreparationFailure> => {
      const rejectedAttempt = attemptWrite({
        id: importAttemptId,
        snapshotDate: snapshotDate.value,
        userId: actor.userId,
        status: "REJECTED",
        filename,
        expectedBaseline: baseline.activeState,
        exportRange,
        failureCode: code,
        failureSummary: summary,
        failureDetails: diagnostics,
      });
      try {
        await repository.transaction(async (transaction) => {
          await transaction.insertAttempt(rejectedAttempt);
          const audit = createAuditService({
            repository: transaction.auditRepository,
            ...(options.auditClock === undefined ? {} : { clock: options.auditClock }),
            ...(options.auditCryptoApi === undefined ? {} : { cryptoApi: options.auditCryptoApi }),
          });
          const recorded = await audit.recordAuditEvent({
            actor,
            eventType: AUDIT_EVENT_TYPES.IMPORT_REJECTED,
            entityType: AUDIT_ENTITY_TYPES.IMPORT_ATTEMPT,
            entityId: importAttemptId,
            correlationId: importAttemptId,
            context: { snapshotDate: snapshotDate.value, reasonCode: code },
          });
          if (!recorded.ok) throw new Error("Rejected import audit could not be recorded atomically.");
        });
      } catch {
        return failure(
          IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
          "Rejected import attempt and its audit could not be persisted atomically.",
        );
      }
      return failure(code, summary, { importAttemptId, issues: diagnostics });
    };

    if (!parsed.ok) {
      return persistRejection(
        IMPORT_PREPARATION_ERROR_CODES.XLSX_INGESTION_FAILED,
        `Workbook ingestion rejected with ${parsed.issues.length} issue(s).`,
        sanitizedXlsxIssues(parsed.issues),
      );
    }

    const validation = validateImportCandidate(parsed.value.candidate);
    if (!validation.candidateEligible) {
      return persistRejection(
        IMPORT_PREPARATION_ERROR_CODES.IMPORT_VALIDATION_REJECTED,
        `Import validation rejected the candidate with ${validation.summary.fatalCount} fatal issue(s).`,
        sanitizedValidationIssues(validation.issues),
      ).then((result) => Object.freeze({
        ...result,
        ...(result.error.code === IMPORT_PREPARATION_ERROR_CODES.IMPORT_VALIDATION_REJECTED
          ? { error: Object.freeze({ ...result.error, validationSummary: validation.summary }) }
          : {}),
      }) as ImportPreparationFailure);
    }

    const fingerprint = await fingerprintValidatedCandidate(parsed.value.candidate, hasher);
    if (!fingerprint.ok) {
      return failure(
        IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
        "Eligible import candidate could not be fingerprinted.",
      );
    }
    const classification = classifySnapshotCandidate({
      candidateSnapshotDate: parsed.value.candidate.snapshotDate,
      candidateFingerprint: fingerprint.value,
      latestAcceptedSnapshotDate: baseline.acceptedSnapshot?.snapshotDate ?? null,
      latestAcceptedFingerprint: baseline.acceptedSnapshot?.fingerprint ?? null,
    });
    if (!classification.ok) {
      return failure(
        IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
        "Import candidate could not be classified against the accepted baseline.",
      );
    }

    if (classification.value.classification === SNAPSHOT_CLASSIFICATIONS.IDEMPOTENT_SAME_DATE) {
      const noOpAttempt = attemptWrite({
        id: importAttemptId,
        snapshotDate: snapshotDate.value,
        userId: actor.userId,
        status: "NO_OP",
        filename,
        expectedBaseline: baseline.activeState,
        exportRange,
        fingerprint: fingerprint.value,
        classification: classification.value.classification,
      });
      try {
        await repository.transaction(async (transaction) => {
          if (!await transaction.activeBaselineMatches(baseline.activeState)) {
            throw new StaleImportBaselineError();
          }
          await transaction.insertAttempt(noOpAttempt);
        });
      } catch (error) {
        return error instanceof StaleImportBaselineError
          ? failure(IMPORT_PREPARATION_ERROR_CODES.STALE_IMPORT_BASELINE, "Active snapshot changed during import preparation.")
          : failure(IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED, "Idempotent import attempt could not be persisted.");
      }
      return Object.freeze({ ok: true, value: Object.freeze({
        importAttemptId,
        snapshotDate: snapshotDate.value,
        classification: classification.value.classification,
        candidateStatus: "IDEMPOTENT_NO_OP",
        preparedSnapshotId: null,
        preparedVersion: null,
        fingerprint: fingerprint.value,
        validationSummary: validation.summary,
        validationIssues: validation.issues,
        reconciliationSummary: EMPTY_RECONCILIATION_SUMMARY,
        reconciliationFindings: Object.freeze([]),
        expectedActiveStateExists: baseline.activeState.stateExists,
        expectedActiveSnapshotId: baseline.activeState.activeSnapshotId,
        expectedActiveRevision: baseline.activeState.revision,
        revisedSnapshotConfirmationRequired: false,
        exportRangeConfirmationRequired: exportRange.confirmationRequired,
        persistedFingerprintVerified: true,
      }) });
    }

    let findings: readonly ReconciliationFinding[] = Object.freeze([]);
    let reconciliationSummary: ReconciliationSummary | EmptyReconciliationSummary =
      EMPTY_RECONCILIATION_SUMMARY;
    if (baseline.acceptedSnapshot !== null) {
      const reconciliation = reconcileSnapshots({
        previousSnapshot: {
          snapshotDate: baseline.acceptedSnapshot.snapshotDate,
          rows: baseline.acceptedSnapshot.rows,
        },
        candidate: parsed.value.candidate,
      });
      if (!reconciliation.ok) {
        return failure(
          IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
          "Import candidate could not be reconciled safely against the accepted baseline.",
        );
      }
      findings = reconciliation.value.findings;
      reconciliationSummary = reconciliation.value.summary;
    }

    const snapshotId = createId();
    const preparedAttempt = attemptWrite({
      id: importAttemptId,
      snapshotDate: snapshotDate.value,
      userId: actor.userId,
      status: "PREPARED",
      filename,
      expectedBaseline: baseline.activeState,
      exportRange,
      fingerprint: fingerprint.value,
      classification: classification.value.classification,
    });

    try {
      const persistInput = {
        attempt: preparedAttempt,
        snapshotId,
        candidate: parsed.value.candidate,
        classification: classification.value.classification,
        baseline: baseline.acceptedSnapshot,
        findings,
        createdByUserId: actor.userId,
        createTechnicalId: createId,
      } as const;
      const verifyDurableCandidate = async (durable: PersistedPreparedCandidate): Promise<void> => {
        const readbackFingerprint = await fingerprintValidatedCandidate(durable.candidate, hasher);
        if (
          !readbackFingerprint.ok ||
          !businessContentFingerprintsEqual(fingerprint.value, readbackFingerprint.value) ||
          !businessContentFingerprintsEqual(fingerprint.value, durable.fingerprint) ||
          !findingTypesMatch(findings, durable.findingTypes)
        ) {
          throw new Error("Prepared candidate readback did not match previewed business content.");
        }
      };
      const persisted = repository.stageAndFinalizePreparedCandidate === undefined
        ? await repository.transaction(async (transaction) => {
        if (!await transaction.activeBaselineMatches(baseline.activeState)) {
          throw new StaleImportBaselineError();
        }
        const durable = await transaction.persistPreparedCandidate(persistInput);
        await verifyDurableCandidate(durable);
        return durable;
      })
        : await repository.stageAndFinalizePreparedCandidate(persistInput, verifyDurableCandidate);

      const preview: ImportPreparationPreview = Object.freeze({
        importAttemptId,
        snapshotDate: snapshotDate.value,
        classification: classification.value.classification,
        candidateStatus: "PREPARED",
        preparedSnapshotId: persisted.snapshotId,
        preparedVersion: persisted.version,
        fingerprint: fingerprint.value,
        validationSummary: validation.summary,
        validationIssues: validation.issues,
        reconciliationSummary,
        reconciliationFindings: findings,
        expectedActiveStateExists: baseline.activeState.stateExists,
        expectedActiveSnapshotId: baseline.activeState.activeSnapshotId,
        expectedActiveRevision: baseline.activeState.revision,
        revisedSnapshotConfirmationRequired: classification.value.confirmationRequired,
        exportRangeConfirmationRequired: exportRange.confirmationRequired,
        persistedFingerprintVerified: true,
      });
      return Object.freeze({ ok: true, value: preview });
    } catch (error) {
      if (
        error instanceof StaleImportBaselineError ||
        (error instanceof D1GuardConflictError && error.guard === "PREPARATION_BASELINE")
      ) {
        return failure(
          IMPORT_PREPARATION_ERROR_CODES.STALE_IMPORT_BASELINE,
          "Active snapshot changed during import preparation.",
        );
      }
      try {
        await repository.transaction(async (transaction) => {
          await transaction.insertAttempt(attemptWrite({
            id: importAttemptId,
            snapshotDate: snapshotDate.value,
            userId: actor.userId,
            status: "FAILED",
            filename,
            expectedBaseline: baseline.activeState,
            exportRange,
            fingerprint: fingerprint.value,
            classification: classification.value.classification,
            failureCode: IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
            failureSummary: "Prepared candidate persistence rolled back.",
          }));
        });
      } catch {
        // The candidate transaction already rolled back. A durable FAILED marker is best effort only.
      }
      return failure(
        IMPORT_PREPARATION_ERROR_CODES.PERSISTENCE_FAILED,
        "Prepared candidate persistence failed and no partial candidate was retained.",
        { importAttemptId },
      );
    }
  };
}
