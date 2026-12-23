import type { AuditRepository } from "../../audit/types.js";
import type { AuthResult } from "../../auth/auth-result.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type {
  BusinessContentFingerprint,
  ImportCandidate,
  SnapshotClassification,
} from "../../domain/import/index.js";
import type {
  ReconciliationFinding,
  ReconciliationFindingType,
} from "../../domain/reconciliation/index.js";
import type { DateOnly } from "../../domain/shared/date-only.js";
import type {
  AcceptedImportBaseline,
  ActiveBaselineExpectation,
} from "./types.js";

export const IMPORT_ACTIVATION_ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  PREPARED_IMPORT_NOT_FOUND: "PREPARED_IMPORT_NOT_FOUND",
  PREPARED_IMPORT_ALREADY_FINALIZED: "PREPARED_IMPORT_ALREADY_FINALIZED",
  PREPARED_CONTENT_FINGERPRINT_MISMATCH: "PREPARED_CONTENT_FINGERPRINT_MISMATCH",
  REVISED_CONFIRMATION_REQUIRED: "REVISED_CONFIRMATION_REQUIRED",
  EXPORT_RANGE_CONFIRMATION_REQUIRED: "EXPORT_RANGE_CONFIRMATION_REQUIRED",
  STALE_IMPORT_BASELINE: "STALE_IMPORT_BASELINE",
  ACTIVATION_CONFLICT: "ACTIVATION_CONFLICT",
  ACTIVATION_PERSISTENCE_FAILED: "ACTIVATION_PERSISTENCE_FAILED",
});

export type ImportActivationErrorCode =
  (typeof IMPORT_ACTIVATION_ERROR_CODES)[keyof typeof IMPORT_ACTIVATION_ERROR_CODES];

export type ConfirmPreparedImportInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  importAttemptId: string;
  preparedSnapshotId: string;
  revisedSnapshotConfirmed: boolean;
  exportRangeConfirmed: boolean;
}>;

export type ImportActivationFailure = Readonly<{
  ok: false;
  error: Readonly<{
    code: ImportActivationErrorCode;
    message: string;
  }>;
}>;

export type ImportActivationSuccess = Readonly<{
  ok: true;
  value: Readonly<{
    importAttemptId: string;
    snapshotId: string;
    snapshotDate: DateOnly;
    version: number;
    classification: SnapshotClassification["classification"];
    snapshotStatus: "ACCEPTED";
    attemptStatus: "ACCEPTED";
    activeSnapshotId: string;
    activeRevision: number;
    fingerprint: BusinessContentFingerprint;
    fingerprintVerified: true;
    reconciliationFindingCount: number;
    revisedSnapshotConfirmed: boolean;
    exportRangeConfirmed: boolean;
  }>;
}>;

export type ConfirmPreparedImportResult = ImportActivationSuccess | ImportActivationFailure;

export type PersistedReconciliationReference = Readonly<{
  type: ReconciliationFindingType;
  invoiceId: string;
}>;

export type PreparedActivationState = Readonly<{
  importAttemptId: string;
  snapshotId: string;
  snapshotDate: DateOnly;
  version: number;
  classification: SnapshotClassification["classification"];
  fingerprint: BusinessContentFingerprint;
  expectedBaseline: ActiveBaselineExpectation;
  currentActiveState: ActiveBaselineExpectation;
  currentBaseline: AcceptedImportBaseline | null;
  candidate: ImportCandidate;
  exportRangeConfirmationRequired: boolean;
  predecessorSnapshotId: string | null;
  revisedFromSnapshotId: string | null;
  persistedReconciliation: readonly PersistedReconciliationReference[];
}>;

export type PreparedActivationLookup =
  | Readonly<{ state: "NOT_FOUND" }>
  | Readonly<{ state: "ALREADY_FINALIZED" }>
  | Readonly<{ state: "PREPARED"; value: PreparedActivationState }>;

export type ActivatePreparedStateInput = Readonly<{
  prepared: PreparedActivationState;
  actorUserId: string;
  occurredAt: string;
  exportRangeConfirmed: boolean;
}>;

export interface ImportActivationTransaction {
  readonly auditRepository: AuditRepository;
  loadPrepared(
    importAttemptId: string,
    preparedSnapshotId: string,
  ): Promise<PreparedActivationLookup>;
  activate(input: ActivatePreparedStateInput): Promise<Readonly<{
    activeSnapshotId: string;
    activeRevision: number;
  }>>;
}

export interface ImportActivationRepository {
  transaction<T>(work: (transaction: ImportActivationTransaction) => Promise<T>): Promise<T>;
}

export type RecomputedActivationEvidence = Readonly<{
  findings: readonly ReconciliationFinding[];
}>;
