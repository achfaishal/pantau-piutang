import { parseDateOnly, type DateOnly } from "../domain/shared/date-only.js";
import { createCustomerId, createInvoiceId, type InvoiceId } from "../domain/shared/identifiers.js";
import {
  FOLLOW_UP_OUTCOMES,
  FOLLOW_UP_QUEUE_ERROR_CODES,
  type FollowUpHistoryLoadResult,
  type FollowUpHistoryReadRepository,
  type FollowUpHistoryRecord,
  type FollowUpOutcome,
} from "./types.js";

export type FollowUpReadSqlValue = string | number | null;

export interface FollowUpReadSqlExecutor {
  all<T>(sql: string, parameters: readonly FollowUpReadSqlValue[]): Promise<readonly T[]>;
}

type HistoryRow = Readonly<{
  result_id: string;
  activity_id: string;
  supersedes_activity_id: string | null;
  fcnoinv: string;
  identity_customer_id: string;
  activity_customer_id: string;
  performed_by_user_id: string;
  activity_at: string;
  created_at: string;
  business_date: string | null;
  outcome: string;
  activity_note: string | null;
  result_note: string | null;
  promise_date: string | null;
  next_follow_up_date: string | null;
}>;

const OUTCOMES = new Set<string>(Object.values(FOLLOW_UP_OUTCOMES));
const MAX_IDS_PER_QUERY = 200;

function failure(message: string): FollowUpHistoryLoadResult {
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_HISTORY_DATA_INVALID,
      message,
    }),
  });
}

function optionalDate(value: string | null): DateOnly | null | undefined {
  if (value === null) return null;
  const parsed = parseDateOnly(value);
  return parsed.ok ? parsed.value : undefined;
}

function parseRow(row: HistoryRow): FollowUpHistoryRecord | null {
  const invoiceId = createInvoiceId(row.fcnoinv);
  const identityCustomer = createCustomerId(row.identity_customer_id);
  const activityCustomer = createCustomerId(row.activity_customer_id);
  const promiseDate = optionalDate(row.promise_date);
  const nextFollowUpDate = optionalDate(row.next_follow_up_date);
  const businessDate = optionalDate(row.business_date);
  if (
    !invoiceId.ok ||
    !identityCustomer.ok ||
    !activityCustomer.ok ||
    identityCustomer.value !== activityCustomer.value ||
    promiseDate === undefined ||
    nextFollowUpDate === undefined ||
    businessDate === undefined ||
    !OUTCOMES.has(row.outcome) ||
    typeof row.result_id !== "string" || row.result_id.length === 0 ||
    typeof row.activity_id !== "string" || row.activity_id.length === 0 ||
    typeof row.performed_by_user_id !== "string" || row.performed_by_user_id.length === 0 ||
    typeof row.activity_at !== "string" || row.activity_at.length === 0 ||
    typeof row.created_at !== "string" || row.created_at.length === 0
  ) {
    return null;
  }
  return Object.freeze({
    resultId: row.result_id,
    activityId: row.activity_id,
    supersedesActivityId: row.supersedes_activity_id,
    invoiceId: invoiceId.value,
    customerId: identityCustomer.value,
    performedByUserId: row.performed_by_user_id,
    activityAt: row.activity_at,
    createdAt: row.created_at,
    businessDate,
    outcome: row.outcome as FollowUpOutcome,
    activityNote: row.activity_note,
    note: row.result_note,
    promiseDate,
    nextFollowUpDate,
  });
}

export class SqlFollowUpHistoryReadRepository implements FollowUpHistoryReadRepository {
  constructor(private readonly executor: FollowUpReadSqlExecutor) {}

  async loadForInvoiceIds(invoiceIds: readonly InvoiceId[]): Promise<FollowUpHistoryLoadResult> {
    const uniqueIds = [...new Set<string>(invoiceIds)];
    if (uniqueIds.length === 0) {
      return Object.freeze({ ok: true, value: Object.freeze([]) });
    }

    const records: FollowUpHistoryRecord[] = [];
    for (let start = 0; start < uniqueIds.length; start += MAX_IDS_PER_QUERY) {
      const chunk = uniqueIds.slice(start, start + MAX_IDS_PER_QUERY);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = await this.executor.all<HistoryRow>(`
        SELECT result.id AS result_id,
               activity.id AS activity_id,
               activity.supersedes_activity_id,
               identity.fcnoinv,
               identity.fckdcust AS identity_customer_id,
               customer.fckdcust AS activity_customer_id,
               activity.performed_by_user_id,
               activity.activity_at,
               activity.created_at,
               activity.business_date,
               result.outcome,
               activity.note AS activity_note,
               result.note AS result_note,
               result.promise_date,
               result.next_follow_up_date
        FROM follow_up_invoice_results result
        JOIN follow_up_activities activity ON activity.id = result.activity_id
        JOIN invoice_identities identity ON identity.id = result.invoice_identity_id
        JOIN ar_customers customer ON customer.id = activity.customer_id
        WHERE identity.fcnoinv IN (${placeholders})
        ORDER BY identity.fcnoinv, activity.activity_at, activity.created_at,
                 activity.id, result.id
      `, chunk);
      for (const row of rows) {
        const parsed = parseRow(row);
        if (parsed === null) return failure("Persisted follow-up history contains invalid canonical data.");
        records.push(parsed);
      }
    }
    return Object.freeze({ ok: true, value: Object.freeze(records) });
  }

  async loadForInvoiceIdsAndBusinessDate(
    invoiceIds: readonly InvoiceId[],
    businessDate: DateOnly,
  ): Promise<FollowUpHistoryLoadResult> {
    const uniqueIds = [...new Set<string>(invoiceIds)];
    if (uniqueIds.length === 0) {
      return Object.freeze({ ok: true, value: Object.freeze([]) });
    }

    const records: FollowUpHistoryRecord[] = [];
    for (let start = 0; start < uniqueIds.length; start += MAX_IDS_PER_QUERY) {
      const chunk = uniqueIds.slice(start, start + MAX_IDS_PER_QUERY);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = await this.executor.all<HistoryRow>(`
        WITH RECURSIVE matching_roots(invoice_identity_id, activity_id) AS (
          SELECT result.invoice_identity_id, activity.id
          FROM follow_up_invoice_results result
          JOIN follow_up_activities activity ON activity.id = result.activity_id
          JOIN invoice_identities identity ON identity.id = result.invoice_identity_id
          WHERE identity.fcnoinv IN (${placeholders})
            AND activity.supersedes_activity_id IS NULL
            AND activity.business_date = ?
        ), lineage(invoice_identity_id, activity_id, path) AS (
          SELECT invoice_identity_id, activity_id, '|' || activity_id || '|'
          FROM matching_roots
          UNION ALL
          SELECT lineage.invoice_identity_id, correction.id,
                 lineage.path || correction.id || '|'
          FROM lineage
          JOIN follow_up_activities correction
            ON correction.supersedes_activity_id = lineage.activity_id
          JOIN follow_up_invoice_results correction_result
            ON correction_result.activity_id = correction.id
           AND correction_result.invoice_identity_id = lineage.invoice_identity_id
          WHERE instr(lineage.path, '|' || correction.id || '|') = 0
        )
        SELECT result.id AS result_id,
               activity.id AS activity_id,
               activity.supersedes_activity_id,
               identity.fcnoinv,
               identity.fckdcust AS identity_customer_id,
               customer.fckdcust AS activity_customer_id,
               activity.performed_by_user_id,
               activity.activity_at,
               activity.created_at,
               activity.business_date,
               result.outcome,
               activity.note AS activity_note,
               result.note AS result_note,
               result.promise_date,
               result.next_follow_up_date
        FROM lineage
        JOIN follow_up_invoice_results result
          ON result.activity_id = lineage.activity_id
         AND result.invoice_identity_id = lineage.invoice_identity_id
        JOIN follow_up_activities activity ON activity.id = lineage.activity_id
        JOIN invoice_identities identity ON identity.id = result.invoice_identity_id
        JOIN ar_customers customer ON customer.id = activity.customer_id
        ORDER BY identity.fcnoinv, activity.activity_at, activity.created_at,
                 activity.id, result.id
      `, [...chunk, businessDate]);
      for (const row of rows) {
        const parsed = parseRow(row);
        if (parsed === null) return failure("Persisted same-date follow-up history contains invalid canonical data.");
        records.push(parsed);
      }
    }
    return Object.freeze({ ok: true, value: Object.freeze(records) });
  }
}
