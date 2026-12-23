import { SqlAuditRepository } from "../../audit/persistence/sql-audit-repository.js";
import {
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  createNormalizedErpRow,
  parseBusinessContentFingerprint,
  type BusinessContentFingerprint,
  type ExistingInvoiceCustomerBinding,
  type ImportCandidate,
  type NormalizedErpRow,
} from "../../domain/import/index.js";
import { createCustomerId, createInvoiceId } from "../../domain/shared/identifiers.js";
import {
  RECONCILIATION_FINDING_TYPE_ORDER,
  type ReconciliationFindingType,
} from "../../domain/reconciliation/index.js";
import { parseDateOnly, type DateOnly } from "../../domain/shared/date-only.js";
import type {
  AcceptedImportBaseline,
  ActiveBaselineExpectation,
  BaselineInvoiceReference,
  ImportAttemptWrite,
  ImportPreparationBaseline,
  ImportPreparationRepository,
  ImportPreparationTransaction,
  PersistPreparedCandidateInput,
  PersistedPreparedCandidate,
} from "./types.js";

export type ImportSqlValue = string | number | null;

export interface ImportSqlExecutor {
  readonly writesAreDeferred?: boolean;
  first<T>(sql: string, parameters: readonly ImportSqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, parameters: readonly ImportSqlValue[]): Promise<readonly T[]>;
  run(sql: string, parameters: readonly ImportSqlValue[]): Promise<Readonly<{ changes: number }>>;
}

export interface TransactionalImportSqlExecutor extends ImportSqlExecutor {
  transaction<T>(work: (executor: ImportSqlExecutor) => Promise<T>): Promise<T>;
}

type ActiveStateRow = {
  active_snapshot_id: string | null;
  revision: number;
};

type SnapshotHeaderRow = {
  id: string;
  snapshot_date: string;
  version: number;
  status: string;
  content_fingerprint: string;
  content_fingerprint_version: string | null;
  content_fingerprint_algorithm: string | null;
};

type SnapshotInvoiceRow = {
  id: string;
  invoice_identity_id: string;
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

type IdentityRow = { id: string; fcnoinv: string; fckdcust: string };

function expectSingleChange(result: Readonly<{ changes: number }>, operation: string): void {
  if (result.changes !== 1) throw new Error(`${operation} did not affect exactly one row.`);
}

function deterministicCanonicalId(prefix: "customer" | "invoice", value: string): string {
  const bytes = new TextEncoder().encode(value);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}:${hex}`;
}

function activeExpectation(row: ActiveStateRow | undefined): ActiveBaselineExpectation {
  if (row === undefined) {
    return Object.freeze({ stateExists: false, activeSnapshotId: null, revision: 0 });
  }
  if (!Number.isSafeInteger(row.revision) || row.revision < 0) {
    throw new Error("Persisted active snapshot revision is invalid.");
  }
  return Object.freeze({
    stateExists: true,
    activeSnapshotId: row.active_snapshot_id,
    revision: row.revision,
  });
}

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
  if (!result.ok) throw new Error("Persisted snapshot invoice violates normalized ERP invariants.");
  return result.value;
}

async function readBindings(executor: ImportSqlExecutor): Promise<readonly ExistingInvoiceCustomerBinding[]> {
  const rows = await executor.all<{ fcnoinv: string; fckdcust: string }>(`
    SELECT fcnoinv, fckdcust
    FROM invoice_identities
    ORDER BY fcnoinv
  `, []);
  return Object.freeze(rows.map((row) => {
    const invoice = createInvoiceId(row.fcnoinv);
    const customer = createCustomerId(row.fckdcust);
    if (!invoice.ok || !customer.ok) {
      throw new Error("Persisted invoice/customer identity binding is invalid.");
    }
    return Object.freeze({ fcnoinv: invoice.value, fckdcust: customer.value });
  }));
}

async function readSnapshotInvoiceRows(
  executor: ImportSqlExecutor,
  snapshotId: string,
): Promise<readonly SnapshotInvoiceRow[]> {
  return executor.all<SnapshotInvoiceRow>(`
    SELECT id, invoice_identity_id, fcnoinv, fckdcust, customer_display_name,
           fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row
    FROM snapshot_invoices
    WHERE snapshot_id = ?
    ORDER BY fcnoinv
  `, [snapshotId]);
}

async function readAcceptedBaseline(
  executor: ImportSqlExecutor,
  snapshotId: string,
): Promise<AcceptedImportBaseline> {
  const header = await executor.first<SnapshotHeaderRow>(`
    SELECT s.id, s.snapshot_date, s.version, s.status, s.content_fingerprint,
           a.content_fingerprint_version, a.content_fingerprint_algorithm
    FROM erp_snapshots s
    JOIN import_attempts a ON a.id = s.import_attempt_id
    WHERE s.id = ?
  `, [snapshotId]);
  if (header === undefined || header.status !== "ACCEPTED") {
    throw new Error("Active snapshot pointer does not reference an ACCEPTED snapshot.");
  }
  const snapshotDate = parseDateOnly(header.snapshot_date);
  const fingerprint = parseBusinessContentFingerprint({
    version: header.content_fingerprint_version,
    algorithm: header.content_fingerprint_algorithm,
    digest: header.content_fingerprint,
  });
  if (!snapshotDate.ok || !fingerprint.ok || !Number.isSafeInteger(header.version) || header.version <= 0) {
    throw new Error("Accepted active snapshot metadata is invalid or incomplete.");
  }
  const persistedRows = await readSnapshotInvoiceRows(executor, snapshotId);
  const references = new Map<string, BaselineInvoiceReference>();
  const rows = persistedRows.map((persisted) => {
    const row = normalizedRow(persisted);
    references.set(row.fcnoinv, Object.freeze({
      snapshotInvoiceId: persisted.id,
      invoiceIdentityId: persisted.invoice_identity_id,
      row,
    }));
    return row;
  });
  return Object.freeze({
    id: header.id,
    snapshotDate: snapshotDate.value,
    version: header.version,
    fingerprint: fingerprint.value,
    rows: Object.freeze(rows),
    invoiceReferences: references,
  });
}

export async function loadImportPreparationBaseline(
  executor: ImportSqlExecutor,
): Promise<ImportPreparationBaseline> {
  const activeRow = await executor.first<ActiveStateRow>(`
    SELECT active_snapshot_id, revision
    FROM active_snapshot_state
    WHERE state_key = 'PRIMARY'
  `, []);
  const activeState = activeExpectation(activeRow);
  const acceptedSnapshot = activeState.activeSnapshotId === null
    ? null
    : await readAcceptedBaseline(executor, activeState.activeSnapshotId);
  return Object.freeze({
    activeState,
    acceptedSnapshot,
    existingInvoiceCustomerBindings: await readBindings(executor),
  });
}

function attemptParameters(attempt: ImportAttemptWrite): readonly ImportSqlValue[] {
  return [
    attempt.id,
    attempt.snapshotDate,
    attempt.uploadedByUserId,
    attempt.status,
    attempt.sourceFileName,
    attempt.fingerprint?.digest ?? null,
    attempt.fingerprint?.version ?? null,
    attempt.fingerprint?.algorithm ?? null,
    attempt.classification,
    attempt.expectedBaseline.stateExists ? 1 : 0,
    attempt.expectedBaseline.activeSnapshotId,
    attempt.expectedBaseline.revision,
    attempt.declaredExportRangeStart,
    attempt.declaredExportRangeEnd,
    attempt.exportRangeConfirmationRequired ? 1 : 0,
    attempt.failureCode,
    attempt.failureSummary,
    attempt.failureDetailsJson,
  ];
}

class SqlImportPreparationTransaction implements ImportPreparationTransaction {
  readonly auditRepository: SqlAuditRepository;
  private readonly plannedCustomerIds = new Set<string>();

  constructor(private readonly executor: ImportSqlExecutor) {
    this.auditRepository = new SqlAuditRepository(executor);
  }

  async activeBaselineMatches(expected: ActiveBaselineExpectation): Promise<boolean> {
    const row = await this.executor.first<ActiveStateRow>(`
      SELECT active_snapshot_id, revision
      FROM active_snapshot_state
      WHERE state_key = 'PRIMARY'
    `, []);
    const current = activeExpectation(row);
    return current.stateExists === expected.stateExists &&
      current.activeSnapshotId === expected.activeSnapshotId &&
      current.revision === expected.revision;
  }

  async insertAttempt(attempt: ImportAttemptWrite): Promise<void> {
    const result = await this.executor.run(`
      INSERT INTO import_attempts
        (id, snapshot_date, uploaded_by_user_id, status, source_file_name,
         content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm,
         snapshot_classification, expected_active_state_exists,
         expected_active_snapshot_id, expected_active_revision,
         declared_export_range_start, declared_export_range_end,
         export_range_confirmation_required, failure_code, failure_summary,
         failure_details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, attemptParameters(attempt));
    expectSingleChange(result, "Import attempt insert");
  }

  private async resolveCustomer(row: NormalizedErpRow): Promise<void> {
    if (this.executor.writesAreDeferred && this.plannedCustomerIds.has(row.fckdcust)) return;
    const existing = await this.executor.first<{ id: string }>(`
      SELECT id FROM ar_customers WHERE fckdcust = ?
    `, [row.fckdcust]);
    if (existing !== undefined) return;
    this.plannedCustomerIds.add(row.fckdcust);
    expectSingleChange(await this.executor.run(`
      INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(fckdcust) DO NOTHING
    `, [
      deterministicCanonicalId("customer", row.fckdcust),
      row.fckdcust,
      row.fcnmcust ?? null,
    ]), "Customer identity insert");
  }

  private async resolveInvoice(row: NormalizedErpRow): Promise<IdentityRow> {
    const existing = await this.executor.first<IdentityRow>(`
      SELECT id, fcnoinv, fckdcust FROM invoice_identities WHERE fcnoinv = ?
    `, [row.fcnoinv]);
    if (existing !== undefined) {
      if (existing.fckdcust !== row.fckdcust) {
        throw new Error("Canonical invoice/customer ownership conflict reached persistence.");
      }
      return existing;
    }
    const identity: IdentityRow = {
      id: deterministicCanonicalId("invoice", row.fcnoinv),
      fcnoinv: row.fcnoinv,
      fckdcust: row.fckdcust,
    };
    expectSingleChange(await this.executor.run(`
      INSERT INTO invoice_identities (id, fcnoinv, fckdcust)
      VALUES (?, ?, ?)
      ON CONFLICT(fcnoinv) DO NOTHING
    `, [identity.id, identity.fcnoinv, identity.fckdcust]), "Invoice identity insert");
    return identity;
  }

  async persistPreparedCandidate(
    input: PersistPreparedCandidateInput,
  ): Promise<PersistedPreparedCandidate> {
    await this.insertAttempt(input.attempt);
    const versionRow = await this.executor.first<{ next_version: number }>(`
      SELECT COALESCE(MAX(version), 0) + 1 AS next_version
      FROM erp_snapshots
      WHERE snapshot_date = ?
    `, [input.candidate.snapshotDate]);
    const version = versionRow?.next_version;
    if (!Number.isSafeInteger(version) || (version as number) <= 0) {
      throw new Error("Snapshot version allocation failed.");
    }

    const identityByInvoice = new Map<string, IdentityRow>();
    for (const row of input.candidate.rows) {
      await this.resolveCustomer(row);
      identityByInvoice.set(row.fcnoinv, await this.resolveInvoice(row));
    }

    const predecessorId = input.baseline?.id ?? null;
    const revisedFromId = input.classification === "REVISED_SAME_DATE" ? predecessorId : null;
    expectSingleChange(await this.executor.run(`
      INSERT INTO erp_snapshots
        (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
         predecessor_snapshot_id, revised_from_snapshot_id, created_by_user_id)
      VALUES (?, ?, ?, ?, 'PREPARED', ?, ?, ?, ?)
    `, [
      input.snapshotId,
      input.attempt.id,
      input.candidate.snapshotDate,
      version as number,
      input.attempt.fingerprint?.digest ?? null,
      predecessorId,
      revisedFromId,
      input.createdByUserId,
    ]), "Prepared snapshot insert");

    const currentInvoiceReferences = new Map<string, Readonly<{
      snapshotInvoiceId: string;
      invoiceIdentityId: string;
    }>>();
    for (const row of input.candidate.rows) {
      const identity = identityByInvoice.get(row.fcnoinv);
      if (identity === undefined) throw new Error("Invoice identity resolution was incomplete.");
      const snapshotInvoiceId = input.createTechnicalId();
      expectSingleChange(await this.executor.run(`
        INSERT INTO snapshot_invoices
          (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust,
           customer_display_name, fdtgl, fdjt, fnthrg, fnongkir, fnpisau,
           fndp, fntbyr, fnsaldo, source_row)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        snapshotInvoiceId,
        input.snapshotId,
        identity.id,
        row.fcnoinv,
        row.fckdcust,
        row.fcnmcust ?? null,
        row.fdtgl,
        row.fdjt,
        row.fnthrg.toString(),
        row.fnongkir.toString(),
        row.fnpisau.toString(),
        row.fndp.toString(),
        row.fntbyr.toString(),
        row.fnsaldo.toString(),
        row.sourceRowNumber ?? 1,
      ]), "Snapshot invoice insert");
      currentInvoiceReferences.set(row.fcnoinv, Object.freeze({
        snapshotInvoiceId,
        invoiceIdentityId: identity.id,
      }));
    }

    if (input.findings.length > 0 && input.baseline === null) {
      throw new Error("Reconciliation findings cannot exist without a baseline.");
    }
    for (const finding of input.findings) {
      const before = input.baseline?.invoiceReferences.get(finding.invoiceId);
      const after = currentInvoiceReferences.get(finding.invoiceId);
      const invoiceIdentityId = after?.invoiceIdentityId ?? before?.invoiceIdentityId;
      if (input.baseline === null || invoiceIdentityId === undefined) {
        throw new Error("Reconciliation finding identity could not be resolved.");
      }
      expectSingleChange(await this.executor.run(`
        INSERT INTO reconciliation_results
          (id, from_snapshot_id, to_snapshot_id, invoice_identity_id, finding_type,
           before_snapshot_invoice_id, after_snapshot_invoice_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, [
        input.createTechnicalId(),
        input.baseline.id,
        input.snapshotId,
        invoiceIdentityId,
        finding.type,
        before?.snapshotInvoiceId ?? null,
        after?.snapshotInvoiceId ?? null,
      ]), "Reconciliation finding insert");
    }

    if (this.executor.writesAreDeferred) {
      return Object.freeze({
        snapshotId: input.snapshotId,
        version: version as number,
        candidate: input.candidate,
        fingerprint: input.attempt.fingerprint!,
        findingTypes: Object.freeze(input.findings.map((finding) => finding.type)),
      });
    }

    const persistedRows = await readSnapshotInvoiceRows(this.executor, input.snapshotId);
    const readbackRows = persistedRows.map(normalizedRow);
    const bindings = await readBindings(this.executor);
    const candidate = createImportCandidate({
      snapshotDate: input.candidate.snapshotDate,
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: readbackRows,
      latestAcceptedSnapshotDate: input.baseline?.snapshotDate ?? null,
      existingInvoiceCustomerBindings: bindings,
    });
    if (!candidate.ok) throw new Error("Prepared candidate could not be reconstructed from persistence.");
    const persistedAttempt = await this.executor.first<{
      content_fingerprint: string | null;
      content_fingerprint_version: string | null;
      content_fingerprint_algorithm: string | null;
    }>(`
      SELECT content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm
      FROM import_attempts WHERE id = ?
    `, [input.attempt.id]);
    const fingerprint = parseBusinessContentFingerprint({
      version: persistedAttempt?.content_fingerprint_version,
      algorithm: persistedAttempt?.content_fingerprint_algorithm,
      digest: persistedAttempt?.content_fingerprint,
    });
    if (!fingerprint.ok) throw new Error("Prepared fingerprint metadata could not be reconstructed.");
    const findings = await this.executor.all<{ finding_type: string }>(`
      SELECT finding_type
      FROM reconciliation_results
      WHERE to_snapshot_id = ?
      ORDER BY finding_type, id
    `, [input.snapshotId]);
    const allowedFindingTypes = new Set<string>(RECONCILIATION_FINDING_TYPE_ORDER);
    if (findings.some((finding) => !allowedFindingTypes.has(finding.finding_type))) {
      throw new Error("Persisted reconciliation finding type is invalid.");
    }
    return Object.freeze({
      snapshotId: input.snapshotId,
      version: version as number,
      candidate: candidate.value,
      fingerprint: fingerprint.value,
      findingTypes: Object.freeze(findings.map((finding) => finding.finding_type as ReconciliationFindingType)),
    });
  }
}

export class SqlImportPreparationRepository implements ImportPreparationRepository {
  constructor(private readonly executor: TransactionalImportSqlExecutor) {}

  loadBaseline(): Promise<ImportPreparationBaseline> {
    return loadImportPreparationBaseline(this.executor);
  }

  transaction<T>(work: (transaction: ImportPreparationTransaction) => Promise<T>): Promise<T> {
    return this.executor.transaction((executor) => work(new SqlImportPreparationTransaction(executor)));
  }
}
