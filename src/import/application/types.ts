import type { AuditRepository } from "../../audit/types.js";
import type { AuthResult } from "../../auth/auth-result.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type {
  BusinessContentFingerprint,
  ExistingInvoiceCustomerBinding,
  ImportCandidate,
  ImportValidationIssue,
  ImportValidationSummary,
  NormalizedErpRow,
  SnapshotClassification,
} from "../../domain/import/index.js";
import type {
  ReconciliationFinding,
  ReconciliationFindingType,
  ReconciliationSummary,
} from "../../domain/reconciliation/index.js";
import type { DateOnly } from "../../domain/shared/date-only.js";

export const IMPORT_PREPARATION_ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  XLSX_INGESTION_FAILED: "XLSX_INGESTION_FAILED",
  IMPORT_VALIDATION_REJECTED: "IMPORT_VALIDATION_REJECTED",
  STALE_IMPORT_BASELINE: "STALE_IMPORT_BASELINE",
  PERSISTENCE_FAILED: "PERSISTENCE_FAILED",
});

export type ImportPreparationErrorCode =
  (typeof IMPORT_PREPARATION_ERROR_CODES)[keyof typeof IMPORT_PREPARATION_ERROR_CODES];

export type DeclaredExportRange = Readonly<{
  startDate: unknown;
  endDate: unknown;
  verified: boolean;
}>;

export type PrepareErpImportInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  filename: string;
  workbookBytes: ArrayBuffer | Uint8Array;
  snapshotDate: unknown;
  declaredExportRange?: DeclaredExportRange;
}>;

export type ImportPreparationFailure = Readonly<{
  ok: false;
  error: Readonly<{
    code: ImportPreparationErrorCode;
    message: string;
    importAttemptId?: string;
    issues?: readonly Readonly<Record<string, unknown>>[];
    validationSummary?: ImportValidationSummary;
  }>;
}>;

export type EmptyReconciliationSummary = Readonly<{
  findingCount: 0;
  countsByType: Readonly<Record<ReconciliationFindingType, number>>;
  comparedInvoiceCount: 0;
  newInvoiceCount: 0;
  unchangedInvoiceCount: 0;
}>;

export type ImportPreparationPreview = Readonly<{
  importAttemptId: string;
  snapshotDate: DateOnly;
  classification: SnapshotClassification["classification"];
  candidateStatus: "PREPARED" | "IDEMPOTENT_NO_OP";
  preparedSnapshotId: string | null;
  preparedVersion: number | null;
  fingerprint: BusinessContentFingerprint;
  validationSummary: ImportValidationSummary;
  validationIssues: readonly ImportValidationIssue[];
  reconciliationSummary: ReconciliationSummary | EmptyReconciliationSummary;
  reconciliationFindings: readonly ReconciliationFinding[];
  expectedActiveStateExists: boolean;
  expectedActiveSnapshotId: string | null;
  expectedActiveRevision: number;
  revisedSnapshotConfirmationRequired: boolean;
  exportRangeConfirmationRequired: boolean;
  persistedFingerprintVerified: boolean;
}>;

export type ImportPreparationSuccess = Readonly<{
  ok: true;
  value: ImportPreparationPreview;
}>;

export type PrepareErpImportResult = ImportPreparationSuccess | ImportPreparationFailure;

export type ActiveBaselineExpectation = Readonly<{
  stateExists: boolean;
  activeSnapshotId: string | null;
  revision: number;
}>;

export type BaselineInvoiceReference = Readonly<{
  snapshotInvoiceId: string;
  invoiceIdentityId: string;
  row: NormalizedErpRow;
}>;

export type AcceptedImportBaseline = Readonly<{
  id: string;
  snapshotDate: DateOnly;
  version: number;
  fingerprint: BusinessContentFingerprint;
  rows: readonly NormalizedErpRow[];
  invoiceReferences: ReadonlyMap<string, BaselineInvoiceReference>;
}>;

export type ImportPreparationBaseline = Readonly<{
  activeState: ActiveBaselineExpectation;
  acceptedSnapshot: AcceptedImportBaseline | null;
  existingInvoiceCustomerBindings: readonly ExistingInvoiceCustomerBinding[];
}>;

export type ImportAttemptStatus = "VALIDATING" | "REJECTED" | "FAILED" | "NO_OP" | "PREPARED";

export type ImportAttemptWrite = Readonly<{
  id: string;
  snapshotDate: DateOnly;
  uploadedByUserId: string;
  status: ImportAttemptStatus;
  sourceFileName: string;
  fingerprint: BusinessContentFingerprint | null;
  classification: SnapshotClassification["classification"] | null;
  expectedBaseline: ActiveBaselineExpectation;
  declaredExportRangeStart: DateOnly | null;
  declaredExportRangeEnd: DateOnly | null;
  exportRangeConfirmationRequired: boolean;
  failureCode: string | null;
  failureSummary: string | null;
  failureDetailsJson: string | null;
}>;

export type PersistPreparedCandidateInput = Readonly<{
  attempt: ImportAttemptWrite;
  snapshotId: string;
  candidate: ImportCandidate;
  classification: SnapshotClassification["classification"];
  baseline: AcceptedImportBaseline | null;
  findings: readonly ReconciliationFinding[];
  createdByUserId: string;
  createTechnicalId(): string;
}>;

export type PersistedPreparedCandidate = Readonly<{
  snapshotId: string;
  version: number;
  candidate: ImportCandidate;
  fingerprint: BusinessContentFingerprint;
  findingTypes: readonly ReconciliationFindingType[];
}>;

export interface ImportPreparationTransaction {
  readonly auditRepository: AuditRepository;
  activeBaselineMatches(expected: ActiveBaselineExpectation): Promise<boolean>;
  insertAttempt(attempt: ImportAttemptWrite): Promise<void>;
  persistPreparedCandidate(input: PersistPreparedCandidateInput): Promise<PersistedPreparedCandidate>;
}

export interface ImportPreparationRepository {
  loadBaseline(): Promise<ImportPreparationBaseline>;
  transaction<T>(work: (transaction: ImportPreparationTransaction) => Promise<T>): Promise<T>;
  stageAndFinalizePreparedCandidate?(
    input: PersistPreparedCandidateInput,
    verify: (candidate: PersistedPreparedCandidate) => Promise<void>,
  ): Promise<PersistedPreparedCandidate>;
}
