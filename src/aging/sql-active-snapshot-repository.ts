import { parseDateOnly } from "../domain/shared/date-only.js";
import { parseExactDecimal } from "../domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../domain/shared/identifiers.js";
import {
  ACTIVE_AGING_ERROR_CODES,
  type ActiveSnapshotInvoice,
  type ActiveSnapshotLoadResult,
  type ActiveSnapshotReadRepository,
} from "./types.js";

export type ReadSqlValue = string | number | null;

export interface ActiveSnapshotSqlExecutor {
  first<T>(sql: string, parameters: readonly ReadSqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, parameters: readonly ReadSqlValue[]): Promise<readonly T[]>;
}

type ActiveHeaderRow = Readonly<{
  active_snapshot_id: string | null;
  revision: number;
  snapshot_id: string | null;
  snapshot_date: string | null;
  snapshot_version: number | null;
  snapshot_status: string | null;
}>;

type InvoiceRow = Readonly<{
  fcnoinv: string;
  fckdcust: string;
  customer_display_name: string | null;
  fdtgl: string;
  fdjt: string;
  fnsaldo: string;
}>;

function error(
  code: (typeof ACTIVE_AGING_ERROR_CODES)[keyof typeof ACTIVE_AGING_ERROR_CODES],
  message: string,
): ActiveSnapshotLoadResult {
  return Object.freeze({ state: "ERROR", error: Object.freeze({ code, message }) });
}

function parseInvoice(row: InvoiceRow): ActiveSnapshotInvoice | null {
  const invoiceId = createInvoiceId(row.fcnoinv);
  const customerId = createCustomerId(row.fckdcust);
  const invoiceDate = parseDateOnly(row.fdtgl);
  const dueDate = parseDateOnly(row.fdjt);
  const outstanding = parseExactDecimal(row.fnsaldo);
  if (!invoiceId.ok || !customerId.ok || !invoiceDate.ok || !dueDate.ok || !outstanding.ok) {
    return null;
  }
  if (row.customer_display_name !== null && typeof row.customer_display_name !== "string") {
    return null;
  }
  return Object.freeze({
    invoiceId: invoiceId.value,
    customerId: customerId.value,
    ...(row.customer_display_name === null
      ? {}
      : { customerDisplayName: row.customer_display_name }),
    invoiceDate: invoiceDate.value,
    dueDate: dueDate.value,
    outstanding: outstanding.value,
  });
}

export class SqlActiveSnapshotReadRepository implements ActiveSnapshotReadRepository {
  constructor(private readonly executor: ActiveSnapshotSqlExecutor) {}

  async loadActiveAcceptedSnapshot(): Promise<ActiveSnapshotLoadResult> {
    const header = await this.executor.first<ActiveHeaderRow>(`
      SELECT state.active_snapshot_id, state.revision,
             snapshot.id AS snapshot_id,
             snapshot.snapshot_date,
             snapshot.version AS snapshot_version,
             snapshot.status AS snapshot_status
      FROM active_snapshot_state state
      LEFT JOIN erp_snapshots snapshot ON snapshot.id = state.active_snapshot_id
      WHERE state.state_key = 'PRIMARY'
    `, []);
    if (header === undefined || header.active_snapshot_id === null) {
      return Object.freeze({ state: "NO_ACTIVE_SNAPSHOT" });
    }
    if (header.snapshot_id === null) {
      return error(
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_NOT_FOUND,
        "Active snapshot pointer references a missing snapshot.",
      );
    }
    if (header.snapshot_status !== "ACCEPTED") {
      return error(
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_NOT_ACCEPTED,
        "Active snapshot pointer does not reference an ACCEPTED snapshot.",
      );
    }
    const snapshotDate = parseDateOnly(header.snapshot_date);
    if (
      !snapshotDate.ok ||
      !Number.isSafeInteger(header.snapshot_version) ||
      (header.snapshot_version as number) <= 0 ||
      !Number.isSafeInteger(header.revision) ||
      header.revision <= 0
    ) {
      return error(
        ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_DATA_INVALID,
        "Active snapshot metadata is invalid.",
      );
    }

    const persistedInvoices = await this.executor.all<InvoiceRow>(`
      SELECT fcnoinv, fckdcust, customer_display_name, fdtgl, fdjt, fnsaldo
      FROM snapshot_invoices
      WHERE snapshot_id = ?
      ORDER BY fcnoinv
    `, [header.snapshot_id]);
    const invoices: ActiveSnapshotInvoice[] = [];
    for (const persisted of persistedInvoices) {
      const invoice = parseInvoice(persisted);
      if (invoice === null) {
        return error(
          ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_DATA_INVALID,
          "Active snapshot contains a non-canonical invoice value.",
        );
      }
      invoices.push(invoice);
    }

    return Object.freeze({ state: "ACTIVE", value: Object.freeze({
      snapshotId: header.snapshot_id,
      snapshotDate: snapshotDate.value,
      snapshotVersion: header.snapshot_version as number,
      activeRevision: header.revision,
      invoices: Object.freeze(invoices),
    }) });
  }
}

