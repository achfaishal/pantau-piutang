import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const BREAKPOINT = "--> statement-breakpoint";

export const LEGACY_TABLES = [
  "app_meta",
  "customer_contacts",
  "customers",
  "import_batches",
  "invoices",
];

export const V2_TABLES = [
  "active_snapshot_state",
  "ar_customers",
  "audit_events",
  "auth_sessions",
  "collection_contact_versions",
  "erp_snapshots",
  "follow_up_activities",
  "follow_up_invoice_results",
  "import_attempts",
  "import_candidate_staging",
  "import_candidate_invoice_rows",
  "import_candidate_reconciliation_rows",
  "invoice_identities",
  "reconciliation_results",
  "snapshot_invoices",
  "users",
];

export function migrationFiles() {
  const directory = resolve("drizzle");
  return readdirSync(directory)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort()
    .map((name) => resolve(directory, name));
}

export function applyMigrations(database, files = migrationFiles()) {
  database.exec("PRAGMA foreign_keys = ON");
  for (const file of files) {
    const statements = readFileSync(file, "utf8")
      .split(BREAKPOINT)
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) database.exec(statement);
  }
}

export function insertUser(database, id = "user-1") {
  database.prepare(`
    INSERT INTO users (id, display_name, role, is_active)
    VALUES (?, 'Synthetic User', 'AR_SUPERVISOR', 1)
  `).run(id);
  return id;
}

export function insertCustomer(database, id = "customer-1", fckdcust = "0007") {
  database.prepare(`
    INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
    VALUES (?, ?, 'Synthetic Customer', 1)
  `).run(id, fckdcust);
  return { id, fckdcust };
}

export function insertAttempt(
  database,
  {
    id,
    userId = "user-1",
    snapshotDate = "2026-09-17",
    status = "PREPARED",
    fingerprint = "fingerprint-snapshot-1",
    classification = "FIRST_SNAPSHOT",
    expectedActiveStateExists = 0,
    expectedActiveSnapshotId = null,
    expectedActiveRevision = 0,
  },
) {
  const hasPreparationMetadata = database
    .prepare("PRAGMA table_info(import_attempts)")
    .all()
    .some((column) => column.name === "content_fingerprint_version");
  if (!hasPreparationMetadata) {
    database.prepare(`
      INSERT INTO import_attempts
        (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
      VALUES (?, ?, ?, ?, 'synthetic.xlsx')
    `).run(id, snapshotDate, userId, status);
    return id;
  }
  database.prepare(`
    INSERT INTO import_attempts
      (id, snapshot_date, uploaded_by_user_id, status, source_file_name,
       content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm,
       snapshot_classification, expected_active_state_exists,
       expected_active_snapshot_id, expected_active_revision,
       export_range_confirmation_required)
    VALUES (?, ?, ?, ?, 'synthetic.xlsx', ?, 'v1', 'SHA-256', ?, ?, ?, ?, 0)
  `).run(
    id,
    snapshotDate,
    userId,
    status,
    fingerprint,
    classification,
    expectedActiveStateExists,
    expectedActiveSnapshotId,
    expectedActiveRevision,
  );
  return id;
}

export function insertSnapshot(
  database,
  {
    id,
    attemptId,
    userId = "user-1",
    snapshotDate = "2026-09-17",
    version = 1,
    status = "PREPARED",
    fingerprint = `fingerprint-${id}`,
    predecessorId = null,
    revisedFromId = null,
  },
) {
  const acceptedAt = status === "ACCEPTED" ? "2026-09-17T01:00:00.000Z" : null;
  const activatedAt = status === "ACCEPTED" ? "2026-09-17T01:00:00.000Z" : null;
  database.prepare(`
    INSERT INTO erp_snapshots
      (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
       predecessor_snapshot_id, revised_from_snapshot_id, created_by_user_id,
       accepted_at, activated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    attemptId,
    snapshotDate,
    version,
    status,
    fingerprint,
    predecessorId,
    revisedFromId,
    userId,
    acceptedAt,
    activatedAt,
  );
  return id;
}

export function insertInvoiceIdentity(
  database,
  { id, fcnoinv, fckdcust = "0007" },
) {
  database.prepare(`
    INSERT INTO invoice_identities (id, fcnoinv, fckdcust)
    VALUES (?, ?, ?)
  `).run(id, fcnoinv, fckdcust);
  return id;
}

export function insertSnapshotInvoice(
  database,
  {
    id,
    snapshotId,
    invoiceIdentityId,
    fcnoinv,
    fckdcust = "0007",
    amount = "0",
    sourceRow = 1,
  },
) {
  database.prepare(`
    INSERT INTO snapshot_invoices
      (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust,
       fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row)
    VALUES (?, ?, ?, ?, ?, '2026-09-01', '2026-09-30', ?, '0', '0', '0', '0', ?, ?)
  `).run(
    id,
    snapshotId,
    invoiceIdentityId,
    fcnoinv,
    fckdcust,
    amount,
    amount,
    sourceRow,
  );
  return id;
}
