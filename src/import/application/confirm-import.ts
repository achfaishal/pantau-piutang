import { createAuditService } from "../../audit/audit-service.js";
import { AUDIT_ENTITY_TYPES, AUDIT_EVENT_TYPES } from "../../audit/taxonomy.js";
import type { AuditClock } from "../../audit/types.js";
import { AUTHORIZATION_ERROR_CODES } from "../../authorization/authorization-result.js";
import { requireCapability } from "../../authorization/require-capability.js";
import { CAPABILITIES } from "../../domain/authorization/policy.js";
import {
  SNAPSHOT_CLASSIFICATIONS,
  businessContentFingerprintsEqual,
  classifySnapshotCandidate,
  fingerprintValidatedCandidate,
  validateImportCandidate,
  type Sha256Hasher,
} from "../../domain/import/index.js";
import { reconcileSnapshots } from "../../domain/reconciliation/index.js";
import { createWebCryptoSha256Hasher } from "../web-crypto-sha256.js";
import {
  IMPORT_ACTIVATION_ERROR_CODES,
  type ConfirmPreparedImportInput,
  type ConfirmPreparedImportResult,
  type ImportActivationErrorCode,
  type ImportActivationFailure,
  type ImportActivationRepository,
  type PreparedActivationState,
} from "./activation-types.js";
import {
  ActivationCasError,
  ActivationTransitionError,
} from "./sql-import-activation-repository.js";

const SYSTEM_CLOCK: AuditClock = Object.freeze({ now: () => new Date() });

class StructuredActivationError extends Error {
  constructor(readonly code: ImportActivationErrorCode, message: string) {
    super(message);
  }
}

class ActivationAuditError extends Error {}

export type ConfirmPreparedImportOptions = Readonly<{
  repository: ImportActivationRepository;
  hasher?: Sha256Hasher;
  clock?: AuditClock;
  auditCryptoApi?: Crypto;
}>;

function failure(code: ImportActivationErrorCode, message: string): ImportActivationFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

function baselineMatches(prepared: PreparedActivationState): boolean {
  const expected = prepared.expectedBaseline;
  const current = prepared.currentActiveState;
  return expected.stateExists === current.stateExists &&
    expected.activeSnapshotId === current.activeSnapshotId &&
    expected.revision === current.revision;
}

function classificationLinksMatch(prepared: PreparedActivationState): boolean {
  const baselineId = prepared.currentBaseline?.id ?? null;
  if (prepared.classification === SNAPSHOT_CLASSIFICATIONS.FIRST_SNAPSHOT) {
    return baselineId === null &&
      prepared.predecessorSnapshotId === null &&
      prepared.revisedFromSnapshotId === null;
  }
  if (prepared.classification === SNAPSHOT_CLASSIFICATIONS.NEWER_SNAPSHOT) {
    return baselineId !== null &&
      prepared.predecessorSnapshotId === baselineId &&
      prepared.revisedFromSnapshotId === null;
  }
  return baselineId !== null &&
    prepared.predecessorSnapshotId === baselineId &&
    prepared.revisedFromSnapshotId === baselineId;
}

function reconciliationMatches(
  prepared: PreparedActivationState,
  recomputed: readonly Readonly<{ type: string; invoiceId: string }>[],
): boolean {
  const key = (value: Readonly<{ type: string; invoiceId: string }>) =>
    `${value.invoiceId}\u0000${value.type}`;
  const expected = prepared.persistedReconciliation.map(key).sort();
  const actual = recomputed.map(key).sort();
  return expected.length === actual.length &&
    expected.every((value, index) => value === actual[index]);
}

function validTimestamp(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new Error("Activation clock returned an invalid date.");
  return date.toISOString();
}

export function createConfirmAndActivatePreparedImport(options: ConfirmPreparedImportOptions) {
  const repository = options.repository;
  const hasher = options.hasher ?? createWebCryptoSha256Hasher();
  const clock = options.clock ?? SYSTEM_CLOCK;

  return async function confirmAndActivatePreparedImport(
    input: ConfirmPreparedImportInput,
  ): Promise<ConfirmPreparedImportResult> {
    const baseAuthorization = requireCapability(input.authentication, CAPABILITIES.ERP_UPLOAD);
    if (!baseAuthorization.ok) {
      return baseAuthorization.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED
        ? failure(IMPORT_ACTIVATION_ERROR_CODES.UNAUTHENTICATED, "A current trusted authentication context is required.")
        : failure(IMPORT_ACTIVATION_ERROR_CODES.FORBIDDEN, "ERP upload capability is required for activation.");
    }
    if (!input.authentication?.ok) {
      return failure(IMPORT_ACTIVATION_ERROR_CODES.UNAUTHENTICATED, "A current trusted authentication context is required.");
    }
    const actor = input.authentication.value;
    if (
      typeof input.importAttemptId !== "string" ||
      input.importAttemptId.length === 0 ||
      input.importAttemptId !== input.importAttemptId.trim() ||
      typeof input.preparedSnapshotId !== "string" ||
      input.preparedSnapshotId.length === 0 ||
      input.preparedSnapshotId !== input.preparedSnapshotId.trim()
    ) {
      return failure(
        IMPORT_ACTIVATION_ERROR_CODES.PREPARED_IMPORT_NOT_FOUND,
        "Prepared import reference is invalid or unavailable.",
      );
    }

    try {
      return await repository.transaction(async (transaction) => {
        const lookup = await transaction.loadPrepared(
          input.importAttemptId,
          input.preparedSnapshotId,
        );
        if (lookup.state === "NOT_FOUND") {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.PREPARED_IMPORT_NOT_FOUND,
            "Prepared import was not found.",
          );
        }
        if (lookup.state === "ALREADY_FINALIZED") {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.PREPARED_IMPORT_ALREADY_FINALIZED,
            "Prepared import is already finalized or is not activation-eligible.",
          );
        }
        const prepared = lookup.value;
        if (prepared.exportRangeConfirmationRequired && input.exportRangeConfirmed !== true) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.EXPORT_RANGE_CONFIRMATION_REQUIRED,
            "Explicit export-range acknowledgement is required.",
          );
        }
        const revised = prepared.classification === SNAPSHOT_CLASSIFICATIONS.REVISED_SAME_DATE;
        if (revised && input.revisedSnapshotConfirmed !== true) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.REVISED_CONFIRMATION_REQUIRED,
            "Explicit revised-snapshot confirmation is required.",
          );
        }
        if (revised) {
          const revisedAuthorization = requireCapability(
            input.authentication,
            CAPABILITIES.REVISED_SNAPSHOT_CONFIRM,
          );
          if (!revisedAuthorization.ok) {
            throw new StructuredActivationError(
              revisedAuthorization.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED
                ? IMPORT_ACTIVATION_ERROR_CODES.UNAUTHENTICATED
                : IMPORT_ACTIVATION_ERROR_CODES.FORBIDDEN,
              "Revised-snapshot confirmation capability is required.",
            );
          }
        }
        if (!baselineMatches(prepared)) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.STALE_IMPORT_BASELINE,
            "Prepared import baseline no longer matches active financial state.",
          );
        }

        const validation = validateImportCandidate(prepared.candidate);
        if (!validation.candidateEligible) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT,
            "Durable prepared candidate no longer satisfies import invariants.",
          );
        }
        const fingerprint = await fingerprintValidatedCandidate(prepared.candidate, hasher);
        if (!fingerprint.ok || !businessContentFingerprintsEqual(fingerprint.value, prepared.fingerprint)) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.PREPARED_CONTENT_FINGERPRINT_MISMATCH,
            "Durable prepared financial content does not match its preview fingerprint.",
          );
        }
        const classification = classifySnapshotCandidate({
          candidateSnapshotDate: prepared.snapshotDate,
          candidateFingerprint: fingerprint.value,
          latestAcceptedSnapshotDate: prepared.currentBaseline?.snapshotDate ?? null,
          latestAcceptedFingerprint: prepared.currentBaseline?.fingerprint ?? null,
        });
        if (
          !classification.ok ||
          classification.value.classification !== prepared.classification ||
          !classificationLinksMatch(prepared)
        ) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT,
            "Prepared classification or predecessor context is inconsistent.",
          );
        }

        let recomputedFindings: readonly Readonly<{ type: string; invoiceId: string }>[] = [];
        if (prepared.currentBaseline !== null) {
          const reconciliation = reconcileSnapshots({
            previousSnapshot: {
              snapshotDate: prepared.currentBaseline.snapshotDate,
              rows: prepared.currentBaseline.rows,
            },
            candidate: prepared.candidate,
          });
          if (!reconciliation.ok) {
            throw new StructuredActivationError(
              IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT,
              "Prepared reconciliation could not be verified.",
            );
          }
          recomputedFindings = reconciliation.value.findings;
        }
        if (!reconciliationMatches(prepared, recomputedFindings)) {
          throw new StructuredActivationError(
            IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT,
            "Persisted reconciliation findings differ from durable candidate facts.",
          );
        }

        const occurredAt = validTimestamp(clock.now());
        const activated = await transaction.activate({
          prepared,
          actorUserId: actor.userId,
          occurredAt,
          exportRangeConfirmed: input.exportRangeConfirmed === true,
        });
        const audit = createAuditService({
          repository: transaction.auditRepository,
          clock,
          ...(options.auditCryptoApi === undefined ? {} : { cryptoApi: options.auditCryptoApi }),
        });
        if (revised) {
          const revisedAudit = await audit.recordAuditEvent({
            actor,
            eventType: AUDIT_EVENT_TYPES.REVISED_SNAPSHOT_CONFIRMED,
            entityType: AUDIT_ENTITY_TYPES.ERP_SNAPSHOT,
            entityId: prepared.snapshotId,
            correlationId: prepared.importAttemptId,
            context: {
              previousSnapshotId: prepared.currentBaseline?.id ?? null,
              activatedSnapshotId: prepared.snapshotId,
              snapshotDate: prepared.snapshotDate,
              reasonCode: "REVISED_SAME_DATE_CONFIRMATION",
            },
          });
          if (!revisedAudit.ok) throw new ActivationAuditError("Revised confirmation audit failed.");
        }
        const acceptedAudit = await audit.recordAuditEvent({
          actor,
          eventType: AUDIT_EVENT_TYPES.IMPORT_ACCEPTED,
          entityType: AUDIT_ENTITY_TYPES.ERP_SNAPSHOT,
          entityId: prepared.snapshotId,
          correlationId: prepared.importAttemptId,
          context: {
            previousSnapshotId: prepared.currentBaseline?.id ?? null,
            activatedSnapshotId: prepared.snapshotId,
            snapshotDate: prepared.snapshotDate,
          },
        });
        if (!acceptedAudit.ok) throw new ActivationAuditError("Import acceptance audit failed.");

        return Object.freeze({ ok: true, value: Object.freeze({
          importAttemptId: prepared.importAttemptId,
          snapshotId: prepared.snapshotId,
          snapshotDate: prepared.snapshotDate,
          version: prepared.version,
          classification: prepared.classification,
          snapshotStatus: "ACCEPTED",
          attemptStatus: "ACCEPTED",
          activeSnapshotId: activated.activeSnapshotId,
          activeRevision: activated.activeRevision,
          fingerprint: prepared.fingerprint,
          fingerprintVerified: true,
          reconciliationFindingCount: prepared.persistedReconciliation.length,
          revisedSnapshotConfirmed: revised,
          exportRangeConfirmed: prepared.exportRangeConfirmationRequired,
        }) });
      });
    } catch (error) {
      if (error instanceof StructuredActivationError) return failure(error.code, error.message);
      if (error instanceof ActivationCasError) {
        return failure(
          IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT,
          "Active-state compare-and-swap failed; activation was rolled back.",
        );
      }
      if (error instanceof ActivationTransitionError || error instanceof ActivationAuditError) {
        return failure(
          IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_PERSISTENCE_FAILED,
          "Atomic snapshot activation failed and was rolled back.",
        );
      }
      return failure(
        IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_PERSISTENCE_FAILED,
        "Prepared import could not be activated safely.",
      );
    }
  };
}
