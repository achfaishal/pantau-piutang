import {
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  createNormalizedErpRow,
  parseBusinessContentFingerprint,
  type ExistingInvoiceCustomerBinding,
  type NormalizedErpRow,
} from "../../domain/import/index.js";
import { createCustomerId, createInvoiceId } from "../../domain/shared/identifiers.js";
import {
  RECONCILIATION_FINDING_TYPE_ORDER,
  type ReconciliationFindingType,
} from "../../domain/reconciliation/index.js";
import {
  createD1BatchExecutor,
  normalizeD1BatchError,
  type D1BatchDatabase,
  type D1BatchResult,
  type D1PreparedStatement,
  type D1SqlValue,
} from "../../persistence/d1-batch-executor.js";
import { loadImportPreparationBaseline, SqlImportPreparationRepository } from "./sql-import-preparation-repository.js";
import type {
  ImportAttemptWrite,
  ImportPreparationBaseline,
  ImportPreparationRepository,
  ImportPreparationTransaction,
  PersistPreparedCandidateInput,
  PersistedPreparedCandidate,
} from "./types.js";

export const D1_MAX_BOUND_PARAMETERS_PER_QUERY = 100;
export const D1_STAGING_STATEMENTS_PER_BATCH_INTERNAL_SAFETY_CAP = 25;

export type D1ChunkedStagingMetrics = Readonly<{
  candidateRows: number;
  candidateRowStatements: number;
  reconciliationRows: number;
  reconciliationStatements: number;
  batchCalls: number;
  totalWriteStatements: number;
  largestBoundParameterCount: number;
}>;

export type D1ChunkedImportPreparationOptions = Readonly<{
  maxBoundParameters?: number;
  statementsPerBatch?: number;
  onComplete?(metrics: D1ChunkedStagingMetrics): void;
}>;

type StagedInvoiceRow = Readonly<{
  id: string;
  stagingId: string;
  customerRecordId: string;
  invoiceIdentityId: string;
  row: NormalizedErpRow;
}>;

type StagedReconciliationRow = Readonly<{
  id: string;
  stagingId: string;
  fromSnapshotId: string;
  invoiceIdentityId: string;
  findingType: ReconciliationFindingType;
  beforeSnapshotInvoiceId: string | null;
  afterSnapshotInvoiceId: string | null;
}>;

type ReadbackInvoiceRow = {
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

function deterministicCanonicalId(prefix: "customer" | "invoice", value: string): string {
  const hex = Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}:${hex}`;
}

function slices<T>(values: readonly T[], size: number): readonly (readonly T[])[] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function placeholders(rowCount: number, columnCount: number): string {
  const row = `(${Array.from({ length: columnCount }, () => "?").join(", ")})`;
  return Array.from({ length: rowCount }, () => row).join(", ");
}

function normalizedReadback(row: ReadbackInvoiceRow): NormalizedErpRow {
  const normalized = createNormalizedErpRow({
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
  if (!normalized.ok) throw new Error("Staged candidate row violates normalized ERP invariants.");
  return normalized.value;
}

function attemptParameters(attempt: ImportAttemptWrite): readonly D1SqlValue[] {
  return [
    attempt.id,
    attempt.snapshotDate,
    attempt.uploadedByUserId,
    "VALIDATING",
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

export class D1ChunkedImportPreparationRepository implements ImportPreparationRepository {
  private readonly database: D1BatchDatabase;
  private readonly sql;
  private readonly fallback: SqlImportPreparationRepository;
  private readonly maxBoundParameters: number;
  private readonly statementsPerBatch: number;

  constructor(database: D1BatchDatabase, private readonly options: D1ChunkedImportPreparationOptions = {}) {
    this.database = database.withSession?.("first-primary") ?? database;
    this.sql = createD1BatchExecutor(this.database);
    this.fallback = new SqlImportPreparationRepository(this.sql);
    this.maxBoundParameters = options.maxBoundParameters ?? D1_MAX_BOUND_PARAMETERS_PER_QUERY;
    this.statementsPerBatch = options.statementsPerBatch ?? D1_STAGING_STATEMENTS_PER_BATCH_INTERNAL_SAFETY_CAP;
    if (!Number.isSafeInteger(this.maxBoundParameters) || this.maxBoundParameters <= 0 || this.maxBoundParameters > 100) {
      throw new Error("D1 staging bound-parameter cap must be an integer from 1 through 100.");
    }
    if (!Number.isSafeInteger(this.statementsPerBatch) || this.statementsPerBatch <= 0) {
      throw new Error("D1 staging statements-per-batch safety cap must be a positive integer.");
    }
  }

  loadBaseline(): Promise<ImportPreparationBaseline> {
    return loadImportPreparationBaseline(this.sql);
  }

  transaction<T>(work: (transaction: ImportPreparationTransaction) => Promise<T>): Promise<T> {
    return this.fallback.transaction(work);
  }

  private prepared(sql: string, parameters: readonly D1SqlValue[]): D1PreparedStatement {
    return this.database.prepare(sql).bind(...parameters);
  }

  private async batch(statements: readonly D1PreparedStatement[]): Promise<void> {
    if (statements.length === 0) return;
    let results: readonly D1BatchResult[];
    try {
      results = await this.database.batch(statements);
    } catch (error) {
      throw normalizeD1BatchError(error);
    }
    if (results.length !== statements.length || results.some((result) => result.success === false)) {
      throw new Error("D1 staging batch did not commit every statement.");
    }
  }

  private async batches(statements: readonly D1PreparedStatement[]): Promise<number> {
    const groups = slices(statements, this.statementsPerBatch);
    for (const group of groups) await this.batch(group);
    return groups.length;
  }

  private async existingIdentityIds(invoiceIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const result = new Map<string, string>();
    for (const group of slices(invoiceIds, this.maxBoundParameters)) {
      const rows = await this.sql.all<{ id: string; fcnoinv: string }>(`
        SELECT id, fcnoinv FROM invoice_identities
        WHERE fcnoinv IN (${group.map(() => "?").join(", ")})
      `, group);
      for (const row of rows) result.set(row.fcnoinv, row.id);
    }
    return result;
  }

  private invoiceInsertStatements(rows: readonly StagedInvoiceRow[]): readonly D1PreparedStatement[] {
    const columnCount = 16;
    const rowsPerStatement = Math.floor(this.maxBoundParameters / columnCount);
    if (rowsPerStatement < 1) throw new Error("D1 staging parameter budget cannot hold one candidate row.");
    return slices(rows, rowsPerStatement).map((group) => this.prepared(`
      INSERT INTO import_candidate_invoice_rows
        (id, staging_id, customer_record_id, invoice_identity_id, fcnoinv, fckdcust,
         customer_display_name, fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp,
         fntbyr, fnsaldo, source_row)
      VALUES ${placeholders(group.length, columnCount)}
    `, group.flatMap((item) => [
      item.id,
      item.stagingId,
      item.customerRecordId,
      item.invoiceIdentityId,
      item.row.fcnoinv,
      item.row.fckdcust,
      item.row.fcnmcust ?? null,
      item.row.fdtgl,
      item.row.fdjt,
      item.row.fnthrg.toString(),
      item.row.fnongkir.toString(),
      item.row.fnpisau.toString(),
      item.row.fndp.toString(),
      item.row.fntbyr.toString(),
      item.row.fnsaldo.toString(),
      item.row.sourceRowNumber ?? 1,
    ])));
  }

  private reconciliationInsertStatements(rows: readonly StagedReconciliationRow[]): readonly D1PreparedStatement[] {
    const columnCount = 7;
    const rowsPerStatement = Math.floor(this.maxBoundParameters / columnCount);
    if (rowsPerStatement < 1) throw new Error("D1 staging parameter budget cannot hold one reconciliation row.");
    return slices(rows, rowsPerStatement).map((group) => this.prepared(`
      INSERT INTO import_candidate_reconciliation_rows
        (id, staging_id, from_snapshot_id, invoice_identity_id, finding_type,
         before_snapshot_invoice_id, after_snapshot_invoice_id)
      VALUES ${placeholders(group.length, columnCount)}
    `, group.flatMap((item) => [
      item.id,
      item.stagingId,
      item.fromSnapshotId,
      item.invoiceIdentityId,
      item.findingType,
      item.beforeSnapshotInvoiceId,
      item.afterSnapshotInvoiceId,
    ])));
  }

  private async markFailed(attemptId: string, stagingId: string): Promise<void> {
    try {
      await this.batch([
        this.prepared(`
          UPDATE import_attempts
          SET status = 'FAILED', failure_code = 'PERSISTENCE_FAILED',
              failure_summary = 'Chunked candidate staging did not finalize.', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'VALIDATING'
        `, [attemptId]),
        this.prepared(`
          UPDATE import_candidate_staging
          SET status = 'FAILED', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'STAGING'
        `, [stagingId]),
      ]);
    } catch {
      // STAGING remains permanently inert even if best-effort failure marking cannot commit.
    }
  }

  private async readback(
    input: PersistPreparedCandidateInput,
    version: number,
  ): Promise<PersistedPreparedCandidate> {
    const rows = await this.sql.all<ReadbackInvoiceRow>(`
      SELECT id, invoice_identity_id, fcnoinv, fckdcust, customer_display_name,
             fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row
      FROM import_candidate_invoice_rows
      WHERE staging_id = ?
      ORDER BY fcnoinv
    `, [input.snapshotId]);
    const bindings = await this.sql.all<{ fcnoinv: string; fckdcust: string }>(`
      SELECT fcnoinv, fckdcust FROM invoice_identities ORDER BY fcnoinv
    `, []);
    const candidateBindings: ExistingInvoiceCustomerBinding[] = bindings.map((binding) => {
      const invoice = createInvoiceId(binding.fcnoinv);
      const customer = createCustomerId(binding.fckdcust);
      if (!invoice.ok || !customer.ok) throw new Error("Persisted identity binding is invalid.");
      return Object.freeze({ fcnoinv: invoice.value, fckdcust: customer.value });
    });
    const candidate = createImportCandidate({
      snapshotDate: input.candidate.snapshotDate,
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: rows.map(normalizedReadback),
      latestAcceptedSnapshotDate: input.baseline?.snapshotDate ?? null,
      existingInvoiceCustomerBindings: candidateBindings,
    });
    if (!candidate.ok || candidate.value.rows.length !== input.candidate.rows.length) {
      throw new Error("Staged candidate could not be reconstructed completely.");
    }
    const metadata = await this.sql.first<{
      content_fingerprint: string | null;
      content_fingerprint_version: string | null;
      content_fingerprint_algorithm: string | null;
    }>(`
      SELECT content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm
      FROM import_attempts WHERE id = ? AND status = 'VALIDATING'
    `, [input.attempt.id]);
    const fingerprint = parseBusinessContentFingerprint({
      version: metadata?.content_fingerprint_version,
      algorithm: metadata?.content_fingerprint_algorithm,
      digest: metadata?.content_fingerprint,
    });
    if (!fingerprint.ok) throw new Error("Staged fingerprint metadata is invalid.");
    const findingRows = await this.sql.all<{ finding_type: string }>(`
      SELECT finding_type FROM import_candidate_reconciliation_rows
      WHERE staging_id = ? ORDER BY finding_type, id
    `, [input.snapshotId]);
    const allowed = new Set<string>(RECONCILIATION_FINDING_TYPE_ORDER);
    if (findingRows.some((finding) => !allowed.has(finding.finding_type))) {
      throw new Error("Staged reconciliation finding is invalid.");
    }
    return Object.freeze({
      snapshotId: input.snapshotId,
      version,
      candidate: candidate.value,
      fingerprint: fingerprint.value,
      findingTypes: Object.freeze(findingRows.map((row) => row.finding_type as ReconciliationFindingType)),
    });
  }

  async stageAndFinalizePreparedCandidate(
    input: PersistPreparedCandidateInput,
    verify: (candidate: PersistedPreparedCandidate) => Promise<void>,
  ): Promise<PersistedPreparedCandidate> {
    if (input.attempt.fingerprint === null) throw new Error("Prepared candidate requires fingerprint metadata.");
    if (input.findings.length > 0 && input.baseline === null) {
      throw new Error("Reconciliation findings require an accepted baseline.");
    }
    const versionRow = await this.sql.first<{ next_version: number }>(`
      SELECT COALESCE(MAX(version), 0) + 1 AS next_version
      FROM erp_snapshots WHERE snapshot_date = ?
    `, [input.candidate.snapshotDate]);
    const version = versionRow?.next_version;
    if (!Number.isSafeInteger(version) || (version as number) <= 0) {
      throw new Error("Snapshot version allocation failed.");
    }

    const existingIdentities = await this.existingIdentityIds(input.candidate.rows.map((row) => row.fcnoinv));
    const stagedInvoices: StagedInvoiceRow[] = input.candidate.rows.map((row) => Object.freeze({
      id: input.createTechnicalId(),
      stagingId: input.snapshotId,
      customerRecordId: deterministicCanonicalId("customer", row.fckdcust),
      invoiceIdentityId: existingIdentities.get(row.fcnoinv) ?? deterministicCanonicalId("invoice", row.fcnoinv),
      row,
    }));
    const invoiceByNumber = new Map(stagedInvoices.map((row) => [row.row.fcnoinv, row]));
    const stagedFindings: StagedReconciliationRow[] = input.findings.map((finding) => {
      const before = input.baseline?.invoiceReferences.get(finding.invoiceId);
      const after = invoiceByNumber.get(finding.invoiceId);
      const identityId = after?.invoiceIdentityId ?? before?.invoiceIdentityId;
      if (input.baseline === null || identityId === undefined) {
        throw new Error("Reconciliation staging identity could not be resolved.");
      }
      return Object.freeze({
        id: input.createTechnicalId(),
        stagingId: input.snapshotId,
        fromSnapshotId: input.baseline.id,
        invoiceIdentityId: identityId,
        findingType: finding.type,
        beforeSnapshotInvoiceId: before?.snapshotInvoiceId ?? null,
        afterSnapshotInvoiceId: after?.id ?? null,
      });
    });
    const invoiceStatements = this.invoiceInsertStatements(stagedInvoices);
    const reconciliationStatements = this.reconciliationInsertStatements(stagedFindings);
    let batchCalls = 0;
    try {
      await this.batch([
        this.prepared(`
          INSERT INTO import_attempts
            (id, snapshot_date, uploaded_by_user_id, status, source_file_name,
             content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm,
             snapshot_classification, expected_active_state_exists,
             expected_active_snapshot_id, expected_active_revision,
             declared_export_range_start, declared_export_range_end,
             export_range_confirmation_required, failure_code, failure_summary, failure_details_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, attemptParameters(input.attempt)),
        this.prepared(`
          INSERT INTO import_candidate_staging
            (id, import_attempt_id, snapshot_id, snapshot_date, version, content_fingerprint,
             predecessor_snapshot_id, revised_from_snapshot_id, created_by_user_id,
             expected_candidate_row_count, expected_reconciliation_row_count, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STAGING')
        `, [
          input.snapshotId,
          input.attempt.id,
          input.snapshotId,
          input.candidate.snapshotDate,
          version as number,
          input.attempt.fingerprint.digest,
          input.baseline?.id ?? null,
          input.classification === "REVISED_SAME_DATE" ? input.baseline?.id ?? null : null,
          input.createdByUserId,
          stagedInvoices.length,
          stagedFindings.length,
        ]),
      ]);
      batchCalls += 1;
      batchCalls += await this.batches(invoiceStatements);
      batchCalls += await this.batches(reconciliationStatements);

      const durable = await this.readback(input, version as number);
      await verify(durable);

      const finalization = [
        this.prepared(`
          INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
          SELECT customer_record_id, fckdcust, MAX(customer_display_name), 1
          FROM import_candidate_invoice_rows
          WHERE staging_id = ? GROUP BY customer_record_id, fckdcust
          ON CONFLICT(fckdcust) DO NOTHING
        `, [input.snapshotId]),
        this.prepared(`
          INSERT INTO invoice_identities (id, fcnoinv, fckdcust)
          SELECT invoice_identity_id, fcnoinv, fckdcust
          FROM import_candidate_invoice_rows WHERE staging_id = ?
          ON CONFLICT(fcnoinv) DO NOTHING
        `, [input.snapshotId]),
        this.prepared(`
          INSERT INTO erp_snapshots
            (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
             predecessor_snapshot_id, revised_from_snapshot_id, created_by_user_id)
          SELECT snapshot_id, import_attempt_id, snapshot_date, version, 'PREPARED', content_fingerprint,
                 predecessor_snapshot_id, revised_from_snapshot_id, created_by_user_id
          FROM import_candidate_staging WHERE id = ? AND status = 'STAGING'
        `, [input.snapshotId]),
        this.prepared(`
          INSERT INTO snapshot_invoices
            (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust, customer_display_name,
             fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row)
          SELECT id, ?, invoice_identity_id, fcnoinv, fckdcust, customer_display_name,
                 fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row
          FROM import_candidate_invoice_rows WHERE staging_id = ?
        `, [input.snapshotId, input.snapshotId]),
        this.prepared(`
          INSERT INTO reconciliation_results
            (id, from_snapshot_id, to_snapshot_id, invoice_identity_id, finding_type,
             before_snapshot_invoice_id, after_snapshot_invoice_id)
          SELECT id, from_snapshot_id, ?, invoice_identity_id, finding_type,
                 before_snapshot_invoice_id, after_snapshot_invoice_id
          FROM import_candidate_reconciliation_rows WHERE staging_id = ?
        `, [input.snapshotId, input.snapshotId]),
        this.prepared(`
          UPDATE import_attempts SET status = 'PREPARED', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'VALIDATING'
        `, [input.attempt.id]),
        this.prepared(`
          UPDATE import_candidate_staging
          SET status = 'FINALIZED', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'STAGING'
        `, [input.snapshotId]),
      ];
      await this.batch(finalization);
      batchCalls += 1;
      this.options.onComplete?.(Object.freeze({
        candidateRows: stagedInvoices.length,
        candidateRowStatements: invoiceStatements.length,
        reconciliationRows: stagedFindings.length,
        reconciliationStatements: reconciliationStatements.length,
        batchCalls,
        totalWriteStatements: 2 + invoiceStatements.length + reconciliationStatements.length + finalization.length,
        largestBoundParameterCount: Math.max(
          18,
          ...slices(stagedInvoices, Math.floor(this.maxBoundParameters / 16)).map((group) => group.length * 16),
          ...slices(stagedFindings, Math.floor(this.maxBoundParameters / 7)).map((group) => group.length * 7),
        ),
      }));
      return durable;
    } catch (error) {
      await this.markFailed(input.attempt.id, input.snapshotId);
      throw error;
    }
  }
}
