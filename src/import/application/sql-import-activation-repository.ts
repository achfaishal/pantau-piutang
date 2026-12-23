import { SqlAuditRepository } from "../../audit/persistence/sql-audit-repository.js";
import {
  REQUIRED_ERP_COLUMNS,
  SNAPSHOT_CLASSIFICATIONS,
  createImportCandidate,
  createNormalizedErpRow,
  parseBusinessContentFingerprint,
  type NormalizedErpRow,
} from "../../domain/import/index.js";
import { RECONCILIATION_FINDING_TYPE_ORDER } from "../../domain/reconciliation/index.js";
import { parseDateOnly } from "../../domain/shared/date-only.js";
import { D1GuardConflictError } from "../../persistence/d1-batch-executor.js";
import {
  loadImportPreparationBaseline,
  type ImportSqlExecutor,
  type TransactionalImportSqlExecutor,
} from "./sql-import-preparation-repository.js";
import type {
  ActivatePreparedStateInput,
  ImportActivationRepository,
  ImportActivationTransaction,
  PersistedReconciliationReference,
  PreparedActivationLookup,
} from "./activation-types.js";

type PreparedHeaderRow = {
  attempt_status: string;
  attempt_snapshot_date: string;
  content_fingerprint: string | null;
  content_fingerprint_version: string | null;
  content_fingerprint_algorithm: string | null;
  snapshot_classification: string | null;
  expected_active_state_exists: number | null;
  expected_active_snapshot_id: string | null;
  expected_active_revision: number | null;
  export_range_confirmation_required: number | null;
  snapshot_id: string | null;
  snapshot_status: string | null;
  snapshot_date: string | null;
  version: number | null;
  snapshot_fingerprint: string | null;
  predecessor_snapshot_id: string | null;
  revised_from_snapshot_id: string | null;
};

type SnapshotInvoiceRow = {
  fcnoinv: string;
  fckdcust: string;
  customer_display_name: string | null;
  fdtgl: string;
  fdjt: string;
  fnthrg: string;
  fnongkir: string;
  fnpisau: string;
  fndp: string;
  fntbyr: string;
  fnsaldo: string;
  source_row: number;
};

export class ActivationCasError extends Error {}
export class ActivationTransitionError extends Error {}

function normalizedRow(row: SnapshotInvoiceRow): NormalizedErpRow {
  const result = createNormalizedErpRow({
    fcnoinv: row.fcnoinv,
    fckdcust: row.fckdcust,
    fdtgl: row.fdtgl,
    fdjt: row.fdjt,
    fnthrg: row.fnthrg,
    fnongkir: row.fnongkir,
    fnpisau: row.fnpisau,
    fndp: row.fndp,
    fntbyr: row.fntbyr,
    fnsaldo: row.fnsaldo,
    ...(row.customer_display_name === null ? {} : { fcnmcust: row.customer_display_name }),
    sourceRowNumber: row.source_row,
  });
  if (!result.ok) throw new Error("Prepared financial rows violate normalized ERP invariants.");
  return result.value;
}

function classificationFromRow(value: string | null) {
  if (
    value === SNAPSHOT_CLASSIFICATIONS.FIRST_SNAPSHOT ||
    value === SNAPSHOT_CLASSIFICATIONS.NEWER_SNAPSHOT ||
    value === SNAPSHOT_CLASSIFICATIONS.REVISED_SAME_DATE
  ) return value;
  throw new Error("Prepared import classification is not activation-eligible.");
}

class SqlImportActivationTransaction implements ImportActivationTransaction {
  readonly auditRepository: SqlAuditRepository;

  constructor(private readonly executor: ImportSqlExecutor) {
    this.auditRepository = new SqlAuditRepository(executor);
  }

  async loadPrepared(
    importAttemptId: string,
    preparedSnapshotId: string,
  ): Promise<PreparedActivationLookup> {
    const header = await this.executor.first<PreparedHeaderRow>(`
      SELECT a.status AS attempt_status,
             a.snapshot_date AS attempt_snapshot_date,
             a.content_fingerprint,
             a.content_fingerprint_version,
             a.content_fingerprint_algorithm,
             a.snapshot_classification,
             a.expected_active_state_exists,
             a.expected_active_snapshot_id,
             a.expected_active_revision,
             a.export_range_confirmation_required,
             s.id AS snapshot_id,
             s.status AS snapshot_status,
             s.snapshot_date,
             s.version,
             s.content_fingerprint AS snapshot_fingerprint,
             s.predecessor_snapshot_id,
             s.revised_from_snapshot_id
      FROM import_attempts a
      LEFT JOIN erp_snapshots s ON s.import_attempt_id = a.id
      WHERE a.id = ?
    `, [importAttemptId]);
    if (header === undefined) return Object.freeze({ state: "NOT_FOUND" });
    if (header.snapshot_id !== preparedSnapshotId) {
      return Object.freeze({ state: "NOT_FOUND" });
    }
    if (header.attempt_status !== "PREPARED" || header.snapshot_status !== "PREPARED") {
      return Object.freeze({ state: "ALREADY_FINALIZED" });
    }

    const snapshotDate = parseDateOnly(header.snapshot_date);
    const attemptSnapshotDate = parseDateOnly(header.attempt_snapshot_date);
    const fingerprint = parseBusinessContentFingerprint({
      version: header.content_fingerprint_version,
      algorithm: header.content_fingerprint_algorithm,
      digest: header.content_fingerprint,
    });
    if (
      !snapshotDate.ok ||
      !attemptSnapshotDate.ok ||
      snapshotDate.value !== attemptSnapshotDate.value ||
      !fingerprint.ok ||
      header.snapshot_fingerprint !== fingerprint.value.digest ||
      !Number.isSafeInteger(header.version) ||
      (header.version as number) <= 0 ||
      (header.expected_active_state_exists !== 0 && header.expected_active_state_exists !== 1) ||
      !Number.isSafeInteger(header.expected_active_revision) ||
      (header.expected_active_revision as number) < 0 ||
      (header.export_range_confirmation_required !== 0 && header.export_range_confirmation_required !== 1)
    ) {
      throw new Error("Prepared import metadata is incomplete or internally inconsistent.");
    }
    const classification = classificationFromRow(header.snapshot_classification);
    const baseline = await loadImportPreparationBaseline(this.executor);
    const persistedRows = await this.executor.all<SnapshotInvoiceRow>(`
      SELECT fcnoinv, fckdcust, customer_display_name, fdtgl, fdjt,
             fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row
      FROM snapshot_invoices
      WHERE snapshot_id = ?
      ORDER BY fcnoinv
    `, [preparedSnapshotId]);
    const candidate = createImportCandidate({
      snapshotDate: snapshotDate.value,
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: persistedRows.map(normalizedRow),
      latestAcceptedSnapshotDate: baseline.acceptedSnapshot?.snapshotDate ?? null,
      existingInvoiceCustomerBindings: baseline.existingInvoiceCustomerBindings,
    });
    if (!candidate.ok) throw new Error("Prepared candidate could not be reconstructed.");

    const persistedReconciliation = await this.executor.all<{
      finding_type: string;
      fcnoinv: string;
    }>(`
      SELECT r.finding_type, i.fcnoinv
      FROM reconciliation_results r
      JOIN invoice_identities i ON i.id = r.invoice_identity_id
      WHERE r.to_snapshot_id = ?
      ORDER BY i.fcnoinv, r.finding_type
    `, [preparedSnapshotId]);
    const allowed = new Set<string>(RECONCILIATION_FINDING_TYPE_ORDER);
    if (persistedReconciliation.some((finding) => !allowed.has(finding.finding_type))) {
      throw new Error("Persisted reconciliation taxonomy is invalid.");
    }
    const references = Object.freeze(persistedReconciliation.map((finding) => Object.freeze({
      type: finding.finding_type,
      invoiceId: finding.fcnoinv,
    }) as PersistedReconciliationReference));

    return Object.freeze({
      state: "PREPARED",
      value: Object.freeze({
        importAttemptId,
        snapshotId: preparedSnapshotId,
        snapshotDate: snapshotDate.value,
        version: header.version as number,
        classification,
        fingerprint: fingerprint.value,
        expectedBaseline: Object.freeze({
          stateExists: header.expected_active_state_exists === 1,
          activeSnapshotId: header.expected_active_snapshot_id,
          revision: header.expected_active_revision as number,
        }),
        currentActiveState: baseline.activeState,
        currentBaseline: baseline.acceptedSnapshot,
        candidate: candidate.value,
        exportRangeConfirmationRequired: header.export_range_confirmation_required === 1,
        predecessorSnapshotId: header.predecessor_snapshot_id,
        revisedFromSnapshotId: header.revised_from_snapshot_id,
        persistedReconciliation: references,
      }),
    });
  }

  async activate(input: ActivatePreparedStateInput): Promise<Readonly<{
    activeSnapshotId: string;
    activeRevision: number;
  }>> {
    const prepared = input.prepared;
    if (prepared.exportRangeConfirmationRequired) {
      if (!input.exportRangeConfirmed) {
        throw new ActivationTransitionError("Required export-range confirmation was not supplied.");
      }
      const confirmation = await this.executor.run(`
        UPDATE import_attempts
        SET export_range_confirmed_at = ?, export_range_confirmed_by_user_id = ?,
            updated_at = ?
        WHERE id = ? AND status = 'PREPARED'
          AND export_range_confirmation_required = 1
          AND export_range_confirmed_at IS NULL
          AND export_range_confirmed_by_user_id IS NULL
      `, [input.occurredAt, input.actorUserId, input.occurredAt, prepared.importAttemptId]);
      if (confirmation.changes !== 1) {
        throw new ActivationTransitionError("Export-range confirmation evidence could not be finalized.");
      }
    }

    const accepted = await this.executor.run(`
      UPDATE erp_snapshots
      SET status = 'ACCEPTED', accepted_at = ?, activated_at = ?
      WHERE id = ? AND import_attempt_id = ? AND status = 'PREPARED'
    `, [input.occurredAt, input.occurredAt, prepared.snapshotId, prepared.importAttemptId]);
    if (accepted.changes !== 1) {
      throw new ActivationTransitionError("Prepared snapshot was not transitioned exactly once.");
    }

    let activeRevision: number;
    if (!prepared.expectedBaseline.stateExists) {
      const inserted = await this.executor.run(`
        INSERT INTO active_snapshot_state
          (state_key, active_snapshot_id, revision, updated_by_user_id, updated_at)
        VALUES ('PRIMARY', ?, 1, ?, ?)
      `, [prepared.snapshotId, input.actorUserId, input.occurredAt]);
      if (inserted.changes !== 1) throw new ActivationCasError("First-snapshot CAS did not create active state.");
      activeRevision = 1;
    } else {
      const expected = prepared.expectedBaseline;
      const updated = await this.executor.run(`
        UPDATE active_snapshot_state
        SET active_snapshot_id = ?, revision = revision + 1,
            updated_by_user_id = ?, updated_at = ?
        WHERE state_key = 'PRIMARY'
          AND active_snapshot_id IS ?
          AND revision = ?
      `, [
        prepared.snapshotId,
        input.actorUserId,
        input.occurredAt,
        expected.activeSnapshotId,
        expected.revision,
      ]);
      if (updated.changes !== 1) throw new ActivationCasError("Active-state CAS did not match exactly once.");
      activeRevision = expected.revision + 1;
    }

    const finalized = await this.executor.run(`
      UPDATE import_attempts
      SET status = 'ACCEPTED', updated_at = ?
      WHERE id = ? AND status = 'PREPARED'
        AND content_fingerprint = ?
        AND snapshot_classification = ?
    `, [
      input.occurredAt,
      prepared.importAttemptId,
      prepared.fingerprint.digest,
      prepared.classification,
    ]);
    if (finalized.changes !== 1) {
      throw new ActivationTransitionError("Import attempt finalization did not match exactly once.");
    }

    if (this.executor.writesAreDeferred) {
      return Object.freeze({
        activeSnapshotId: prepared.snapshotId,
        activeRevision,
      });
    }

    const readback = await this.executor.first<{
      active_snapshot_id: string | null;
      revision: number;
      snapshot_status: string;
      attempt_status: string;
    }>(`
      SELECT a.active_snapshot_id, a.revision,
             s.status AS snapshot_status, i.status AS attempt_status
      FROM active_snapshot_state a
      JOIN erp_snapshots s ON s.id = a.active_snapshot_id
      JOIN import_attempts i ON i.id = s.import_attempt_id
      WHERE a.state_key = 'PRIMARY'
    `, []);
    if (
      readback === undefined ||
      readback.active_snapshot_id !== prepared.snapshotId ||
      readback.revision !== activeRevision ||
      readback.snapshot_status !== "ACCEPTED" ||
      readback.attempt_status !== "ACCEPTED"
    ) {
      throw new ActivationTransitionError("Activated state readback failed.");
    }
    return Object.freeze({
      activeSnapshotId: prepared.snapshotId,
      activeRevision,
    });
  }
}

export class SqlImportActivationRepository implements ImportActivationRepository {
  constructor(private readonly executor: TransactionalImportSqlExecutor) {}

  transaction<T>(work: (transaction: ImportActivationTransaction) => Promise<T>): Promise<T> {
    return this.executor
      .transaction((executor) => work(new SqlImportActivationTransaction(executor)))
      .catch((error: unknown) => {
        if (error instanceof D1GuardConflictError && error.guard === "ACTIVATION_BASELINE") {
          throw new ActivationCasError("Active-state guard rejected stale activation.");
        }
        throw error;
      });
  }
}
