import { SqlAuditRepository } from "../audit/persistence/sql-audit-repository.js";
import { D1GuardConflictError } from "../persistence/d1-batch-executor.js";
import { parseDateOnly, type DateOnly } from "../domain/shared/date-only.js";
import type { InvoiceId } from "../domain/shared/identifiers.js";
import { SqlFollowUpHistoryReadRepository } from "./sql-follow-up-history-repository.js";
import type { FollowUpHistoryLoadResult } from "./types.js";
import type {
  CorrectionTarget,
  FollowUpActivityWrite,
  FollowUpResultWrite,
  FollowUpWriteRepository,
  FollowUpWriteTransaction,
  PersistedFollowUpReference,
} from "./write-types.js";

export type FollowUpWriteSqlValue = string | number | null;
export interface FollowUpWriteSqlExecutor {
  first<T>(sql: string, parameters: readonly FollowUpWriteSqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, parameters: readonly FollowUpWriteSqlValue[]): Promise<readonly T[]>;
  run(sql: string, parameters: readonly FollowUpWriteSqlValue[]): Promise<Readonly<{ changes: number }>>;
}
export interface TransactionalFollowUpWriteSqlExecutor extends FollowUpWriteSqlExecutor {
  transaction<T>(work: (executor: FollowUpWriteSqlExecutor) => Promise<T>): Promise<T>;
}

function expectOne(result: Readonly<{ changes: number }>, label: string): void {
  if (result.changes !== 1) throw new Error(`${label} did not affect exactly one row.`);
}

class SqlFollowUpWriteTransaction implements FollowUpWriteTransaction {
  readonly auditRepository;
  constructor(private readonly executor: FollowUpWriteSqlExecutor) {
    this.auditRepository = new SqlAuditRepository(executor);
  }

  async activeSnapshotMatches(snapshotId: string, revision: number): Promise<boolean> {
    const row = await this.executor.first<{ active_snapshot_id: string; revision: number }>(`
      SELECT active_snapshot_id, revision FROM active_snapshot_state WHERE state_key = 'PRIMARY'
    `, []);
    return row?.active_snapshot_id === snapshotId && row.revision === revision;
  }

  async loadCurrentReferences(snapshotId: string, invoiceIds: readonly string[]): Promise<readonly PersistedFollowUpReference[]> {
    if (invoiceIds.length === 0) return [];
    const placeholders = invoiceIds.map(() => "?").join(", ");
    const rows = await this.executor.all<{
      invoice_identity_id: string; snapshot_invoice_id: string; customer_record_id: string; fcnoinv: string; fckdcust: string;
    }>(`
      SELECT si.invoice_identity_id, si.id AS snapshot_invoice_id,
             customer.id AS customer_record_id, si.fcnoinv, si.fckdcust
      FROM snapshot_invoices si
      JOIN ar_customers customer ON customer.fckdcust = si.fckdcust
      WHERE si.snapshot_id = ? AND si.fcnoinv IN (${placeholders})
      ORDER BY si.fcnoinv
    `, [snapshotId, ...invoiceIds]);
    return Object.freeze(rows.map((row) => Object.freeze({
      invoiceIdentityId: row.invoice_identity_id,
      snapshotInvoiceId: row.snapshot_invoice_id,
      customerRecordId: row.customer_record_id,
      invoiceId: row.fcnoinv,
      customerId: row.fckdcust,
    })));
  }

  async loadCorrectionTarget(activityId: string, invoiceId: string): Promise<CorrectionTarget | null> {
    const row = await this.executor.first<{
      activity_id: string; result_id: string; invoice_identity_id: string; snapshot_invoice_id: string | null;
      customer_record_id: string; fcnoinv: string; fckdcust: string; branch_count: number;
    }>(`
      SELECT activity.id AS activity_id, result.id AS result_id,
             result.invoice_identity_id, result.snapshot_invoice_id,
             activity.customer_id AS customer_record_id,
             identity.fcnoinv, identity.fckdcust,
             (SELECT count(*) FROM follow_up_activities correction
              JOIN follow_up_invoice_results correction_result ON correction_result.activity_id = correction.id
              WHERE correction.supersedes_activity_id = activity.id
                AND correction_result.invoice_identity_id = result.invoice_identity_id) AS branch_count
      FROM follow_up_activities activity
      JOIN follow_up_invoice_results result ON result.activity_id = activity.id
      JOIN invoice_identities identity ON identity.id = result.invoice_identity_id
      WHERE activity.id = ? AND identity.fcnoinv = ?
    `, [activityId, invoiceId]);
    if (!row || row.snapshot_invoice_id === null) return null;
    const lineage = await this.executor.all<{
      id: string;
      supersedes_activity_id: string | null;
      business_date: string | null;
      depth: number;
    }>(`
      WITH RECURSIVE lineage(id, supersedes_activity_id, business_date, depth, path) AS (
        SELECT id, supersedes_activity_id, business_date, 0, '|' || id || '|'
        FROM follow_up_activities
        WHERE id = ?
        UNION ALL
        SELECT parent.id, parent.supersedes_activity_id, parent.business_date,
               lineage.depth + 1, lineage.path || parent.id || '|'
        FROM lineage
        JOIN follow_up_activities parent ON parent.id = lineage.supersedes_activity_id
        WHERE instr(lineage.path, '|' || parent.id || '|') = 0
      )
      SELECT id, supersedes_activity_id, business_date, depth
      FROM lineage
      ORDER BY depth
    `, [activityId]);
    const root = lineage[lineage.length - 1];
    const parsedRoot = root?.business_date === null
      ? null
      : root?.business_date === undefined ? undefined : parseDateOnly(root.business_date);
    const businessDate: DateOnly | null = parsedRoot === null
      ? null
      : parsedRoot?.ok ? parsedRoot.value : null;
    const lineageBusinessDateConsistent = lineage.length > 0 &&
      root?.supersedes_activity_id === null &&
      parsedRoot !== undefined &&
      (parsedRoot === null || parsedRoot.ok) &&
      lineage.every((member, index) => {
        if (member.depth !== index) return false;
        if (businessDate === null) return member.business_date === null;
        return member.business_date === businessDate;
      });
    return Object.freeze({
      activityId: row.activity_id,
      resultId: row.result_id,
      invoiceIdentityId: row.invoice_identity_id,
      snapshotInvoiceId: row.snapshot_invoice_id,
      customerRecordId: row.customer_record_id,
      invoiceId: row.fcnoinv,
      customerId: row.fckdcust,
      hasCorrectionBranch: row.branch_count > 0,
      businessDate,
      lineageBusinessDateConsistent,
    });
  }

  loadSameBusinessDateHistory(
    invoiceIds: readonly InvoiceId[],
    businessDate: DateOnly,
  ): Promise<FollowUpHistoryLoadResult> {
    return new SqlFollowUpHistoryReadRepository(this.executor)
      .loadForInvoiceIdsAndBusinessDate(invoiceIds, businessDate);
  }

  async insertActivity(activity: FollowUpActivityWrite): Promise<void> {
    expectOne(await this.executor.run(`
      INSERT INTO follow_up_activities
        (id, performed_by_user_id, customer_id, activity_at, business_date, snapshot_id,
         supersedes_activity_id, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [activity.id, activity.performedByUserId, activity.customerRecordId, activity.activityAt,
      activity.businessDate, activity.snapshotId, activity.supersedesActivityId, activity.note]), "Follow-up activity insert");
  }

  async insertResults(results: readonly FollowUpResultWrite[]): Promise<void> {
    for (const result of results) {
      expectOne(await this.executor.run(`
        INSERT INTO follow_up_invoice_results
          (id, activity_id, invoice_identity_id, snapshot_invoice_id, outcome, note,
           promise_date, next_follow_up_date, outstanding_at_contact, due_date_at_contact)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [result.id, result.activityId, result.invoiceIdentityId, result.snapshotInvoiceId,
        result.outcome, result.note, result.promiseDate, result.nextFollowUpDate,
        result.outstandingAtContact, result.dueDateAtContact]), "Follow-up result insert");
    }
  }
}

export class SqlFollowUpWriteRepository implements FollowUpWriteRepository {
  constructor(private readonly executor: TransactionalFollowUpWriteSqlExecutor) {}
  transaction<T>(work: (transaction: FollowUpWriteTransaction) => Promise<T>): Promise<T> {
    return this.executor
      .transaction((executor) => work(new SqlFollowUpWriteTransaction(executor)))
      .catch((error: unknown) => {
        if (error instanceof D1GuardConflictError) {
          if (error.guard === "FOLLOW_UP_CURRENT_STATE") throw new Error("STALE");
          if (error.guard === "FOLLOW_UP_CORRECTION_BRANCH") throw new Error("TARGET");
        }
        throw error;
      });
  }
}
