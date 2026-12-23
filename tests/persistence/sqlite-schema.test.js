import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { SqlFollowUpHistoryReadRepository } from "../../src/follow-up/index.js";
import {
  LEGACY_TABLES,
  V2_TABLES,
  applyMigrations,
  insertAttempt,
  insertCustomer,
  insertInvoiceIdentity,
  insertSnapshot,
  insertSnapshotInvoice,
  insertUser,
  migrationFiles,
} from "./migration-test-utils.js";

let database;

function prepareBase() {
  insertUser(database);
  insertCustomer(database);
}

function createPreparedSnapshot({
  snapshotId = "snapshot-1",
  attemptId = "attempt-1",
  version = 1,
  fingerprint = `fingerprint-${snapshotId}`,
  snapshotDate = "2026-09-17",
} = {}) {
  insertAttempt(database, { id: attemptId, snapshotDate, fingerprint });
  insertSnapshot(database, {
    id: snapshotId,
    attemptId,
    version,
    fingerprint,
    snapshotDate,
  });
  return snapshotId;
}

function acceptSnapshot(snapshotId) {
  database.prepare(`
    UPDATE erp_snapshots
    SET status = 'ACCEPTED',
        accepted_at = '2026-09-17T01:00:00.000Z',
        activated_at = '2026-09-17T01:00:00.000Z'
    WHERE id = ?
  `).run(snapshotId);
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
});

afterEach(() => {
  database.close();
});

describe("persistence v2 additive schema", () => {
  it("applies all migrations and preserves every legacy table", () => {
    const names = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name);

    for (const table of [...LEGACY_TABLES, ...V2_TABLES]) expect(names).toContain(table);
  });

  it("adds durable import-preparation metadata without rebuilding v2 tables", () => {
    const columns = database.prepare("PRAGMA table_info(import_attempts)").all().map((row) => row.name);

    expect(columns).toEqual(expect.arrayContaining([
      "content_fingerprint_version",
      "content_fingerprint_algorithm",
      "snapshot_classification",
      "expected_active_state_exists",
      "declared_export_range_start",
      "declared_export_range_end",
      "export_range_confirmation_required",
      "export_range_confirmed_at",
      "export_range_confirmed_by_user_id",
      "failure_details_json",
    ]));
  });

  it("preserves pre-migration follow-up history with an unknown Business Date", async () => {
    const migrationDatabase = new DatabaseSync(":memory:");
    try {
      const files = migrationFiles();
      applyMigrations(migrationDatabase, files.slice(0, -1));
      insertUser(migrationDatabase);
      insertCustomer(migrationDatabase, "customer-1", "CUST-A");
      insertInvoiceIdentity(migrationDatabase, { id: "identity-legacy", fcnoinv: "INV-LEGACY", fckdcust: "CUST-A" });
      migrationDatabase.prepare(`
        INSERT INTO follow_up_activities
          (id, performed_by_user_id, customer_id, activity_at)
        VALUES ('activity-legacy', 'user-1', 'customer-1', '2026-09-30T08:00:00.000Z')
      `).run();
      migrationDatabase.prepare(`
        INSERT INTO follow_up_invoice_results
          (id, activity_id, invoice_identity_id, outcome, next_follow_up_date)
        VALUES ('result-legacy', 'activity-legacy', 'identity-legacy', 'NO_RESPONSE', '2026-10-01')
      `).run();

      applyMigrations(migrationDatabase, files.slice(-1));

      expect(migrationDatabase.prepare(`
        SELECT id, activity_at, business_date FROM follow_up_activities
      `).get()).toEqual({
        id: "activity-legacy",
        activity_at: "2026-09-30T08:00:00.000Z",
        business_date: null,
      });
      const repository = new SqlFollowUpHistoryReadRepository({
        async all(sql, parameters) { return migrationDatabase.prepare(sql).all(...parameters); },
      });
      const loaded = await repository.loadForInvoiceIds(["INV-LEGACY"]);
      expect(loaded).toMatchObject({ ok: true, value: [{ businessDate: null }] });
      expect(migrationDatabase.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      migrationDatabase.close();
    }
  });

  it("adds a nullable non-unique Business Date column and the bounded lookup index", () => {
    const column = database.prepare("PRAGMA table_info(follow_up_activities)").all()
      .find((item) => item.name === "business_date");
    const index = database.prepare("PRAGMA index_list(follow_up_activities)").all()
      .find((item) => item.name === "follow_up_activities_business_date_root_idx");
    expect(column).toMatchObject({ type: "TEXT", notnull: 0 });
    expect(index).toMatchObject({ unique: 0 });
    expect(database.prepare("PRAGMA index_info(follow_up_activities_business_date_root_idx)").all()
      .map((item) => item.name)).toEqual(["business_date", "supersedes_activity_id"]);
  });

  it("round-trips leading-zero customer and punctuated invoice identifiers", () => {
    prepareBase();
    insertInvoiceIdentity(database, { id: "invoice-identity-1", fcnoinv: "00/INV-001" });

    const customer = database.prepare("SELECT fckdcust, typeof(fckdcust) AS storage_type FROM ar_customers").get();
    const invoice = database.prepare("SELECT fcnoinv, typeof(fcnoinv) AS storage_type FROM invoice_identities").get();

    expect(customer).toEqual({ fckdcust: "0007", storage_type: "text" });
    expect(invoice).toEqual({ fcnoinv: "00/INV-001", storage_type: "text" });
  });

  it.each(["0", "-1", "0.1", "0.01", "1234567890.12"])(
    "round-trips exact monetary text %s",
    (amount) => {
      prepareBase();
      createPreparedSnapshot();
      insertInvoiceIdentity(database, { id: "invoice-identity-1", fcnoinv: "INV-001" });
      insertSnapshotInvoice(database, {
        id: "snapshot-invoice-1",
        snapshotId: "snapshot-1",
        invoiceIdentityId: "invoice-identity-1",
        fcnoinv: "INV-001",
        amount,
      });

      const stored = database.prepare("SELECT fnsaldo, typeof(fnsaldo) AS storage_type FROM snapshot_invoices").get();
      const parsed = parseExactDecimal(stored.fnsaldo);

      expect(stored).toEqual({ fnsaldo: amount, storage_type: "text" });
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.value.toString()).toBe(amount);
    },
  );

  it("allows revised same-date versions but rejects duplicate date/version", () => {
    prepareBase();
    createPreparedSnapshot({ snapshotId: "snapshot-v1", attemptId: "attempt-v1", version: 1 });
    createPreparedSnapshot({ snapshotId: "snapshot-v2", attemptId: "attempt-v2", version: 2 });

    insertAttempt(database, { id: "attempt-duplicate" });
    expect(() =>
      insertSnapshot(database, {
        id: "snapshot-duplicate",
        attemptId: "attempt-duplicate",
        version: 2,
      }),
    ).toThrow();
  });

  it("allows prepared retries but prevents duplicate accepted content for one date", () => {
    prepareBase();
    createPreparedSnapshot({
      snapshotId: "snapshot-accepted",
      attemptId: "attempt-accepted",
      version: 1,
      fingerprint: "same-content",
    });
    acceptSnapshot("snapshot-accepted");
    createPreparedSnapshot({
      snapshotId: "snapshot-prepared-retry",
      attemptId: "attempt-prepared-retry",
      version: 2,
      fingerprint: "same-content",
    });
    createPreparedSnapshot({
      snapshotId: "snapshot-conflicting-accepted",
      attemptId: "attempt-conflicting-accepted",
      version: 3,
      fingerprint: "same-content",
    });

    expect(() => acceptSnapshot("snapshot-conflicting-accepted")).toThrow();
    expect(
      database.prepare("SELECT status FROM erp_snapshots WHERE id = 'snapshot-prepared-retry'").get(),
    ).toEqual({ status: "PREPARED" });
  });

  it("enforces unique invoice identity within a snapshot", () => {
    prepareBase();
    createPreparedSnapshot();
    insertInvoiceIdentity(database, { id: "invoice-identity-1", fcnoinv: "INV-001" });
    insertSnapshotInvoice(database, {
      id: "snapshot-invoice-1",
      snapshotId: "snapshot-1",
      invoiceIdentityId: "invoice-identity-1",
      fcnoinv: "INV-001",
    });

    expect(() =>
      insertSnapshotInvoice(database, {
        id: "snapshot-invoice-duplicate",
        snapshotId: "snapshot-1",
        invoiceIdentityId: "invoice-identity-1",
        fcnoinv: "INV-001",
        sourceRow: 2,
      }),
    ).toThrow();
  });

  it("allows contact history but only one active contact per customer", () => {
    prepareBase();
    const insertContact = database.prepare(`
      INSERT INTO collection_contact_versions
        (id, customer_id, version, phone_e164, is_active, valid_to)
      VALUES (?, 'customer-1', ?, ?, ?, ?)
    `);
    insertContact.run("contact-v1", 1, "6280000000001", 1, null);

    expect(() => insertContact.run("contact-v2-active", 2, "6280000000002", 1, null)).toThrow();
    insertContact.run("contact-v2-history", 2, "6280000000002", 0, "2026-09-17T02:00:00.000Z");
    database.prepare(`
      UPDATE collection_contact_versions
      SET is_active = 0, valid_to = '2026-09-17T03:00:00.000Z'
      WHERE id = 'contact-v1'
    `).run();
    insertContact.run("contact-v3", 3, "6280000000003", 1, null);

    const counts = database.prepare(`
      SELECT COUNT(*) AS history_count, SUM(is_active) AS active_count
      FROM collection_contact_versions WHERE customer_id = 'customer-1'
    `).get();
    expect(counts).toEqual({ history_count: 3, active_count: 1 });
  });

  it("enforces singleton active state and optimistic CAS semantics", () => {
    prepareBase();
    insertAttempt(database, { id: "attempt-1" });
    insertSnapshot(database, { id: "snapshot-1", attemptId: "attempt-1", status: "ACCEPTED" });
    insertAttempt(database, { id: "attempt-2", snapshotDate: "2026-09-18" });
    insertSnapshot(database, {
      id: "snapshot-2",
      attemptId: "attempt-2",
      snapshotDate: "2026-09-18",
      status: "ACCEPTED",
    });
    database.prepare(`
      INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-1', 1, 'user-1')
    `).run();

    expect(() =>
      database.prepare("INSERT INTO active_snapshot_state (state_key, revision) VALUES ('SECONDARY', 0)").run(),
    ).toThrow();

    const winner = database.prepare(`
      UPDATE active_snapshot_state
      SET active_snapshot_id = 'snapshot-2', revision = revision + 1
      WHERE state_key = 'PRIMARY' AND active_snapshot_id = 'snapshot-1' AND revision = 1
    `).run();
    const stale = database.prepare(`
      UPDATE active_snapshot_state
      SET active_snapshot_id = 'snapshot-1', revision = revision + 1
      WHERE state_key = 'PRIMARY' AND active_snapshot_id = 'snapshot-1' AND revision = 1
    `).run();

    expect(winner.changes).toBe(1);
    expect(stale.changes).toBe(0);
  });

  it("only points to accepted snapshots and keeps revisions monotonic", () => {
    prepareBase();
    createPreparedSnapshot();
    insertAttempt(database, { id: "attempt-accepted", snapshotDate: "2026-09-18" });
    insertSnapshot(database, {
      id: "snapshot-accepted",
      attemptId: "attempt-accepted",
      snapshotDate: "2026-09-18",
      status: "ACCEPTED",
    });

    expect(() =>
      database.prepare(`
        INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
        VALUES ('PRIMARY', 'snapshot-1', 1, 'user-1')
      `).run(),
    ).toThrow();

    database.prepare(`
      INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-accepted', 1, 'user-1')
    `).run();

    expect(() =>
      database.prepare("UPDATE active_snapshot_state SET revision = 1 WHERE state_key = 'PRIMARY'").run(),
    ).toThrow();
    expect(() =>
      database.prepare("UPDATE active_snapshot_state SET revision = 3 WHERE state_key = 'PRIMARY'").run(),
    ).toThrow();
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 1 });
  });

  it("protects accepted financial history and critical parents from deletion", () => {
    prepareBase();
    createPreparedSnapshot();
    insertInvoiceIdentity(database, { id: "invoice-identity-1", fcnoinv: "INV-001" });
    insertSnapshotInvoice(database, {
      id: "snapshot-invoice-1",
      snapshotId: "snapshot-1",
      invoiceIdentityId: "invoice-identity-1",
      fcnoinv: "INV-001",
    });
    acceptSnapshot("snapshot-1");

    expect(() => database.prepare("DELETE FROM ar_customers WHERE id = 'customer-1'").run()).toThrow();
    expect(() => database.prepare("DELETE FROM users WHERE id = 'user-1'").run()).toThrow();
    expect(() => database.prepare("DELETE FROM erp_snapshots WHERE id = 'snapshot-1'").run()).toThrow();
    expect(() => database.prepare("UPDATE snapshot_invoices SET fnsaldo = '1' WHERE id = 'snapshot-invoice-1'").run()).toThrow();
    expect(() => database.prepare("DELETE FROM snapshot_invoices WHERE id = 'snapshot-invoice-1'").run()).toThrow();
  });

  it("allows all six reconciliation findings but rejects duplicate identical findings", () => {
    prepareBase();
    insertAttempt(database, { id: "attempt-from", snapshotDate: "2026-09-16" });
    insertSnapshot(database, {
      id: "snapshot-from",
      attemptId: "attempt-from",
      snapshotDate: "2026-09-16",
      status: "ACCEPTED",
    });
    createPreparedSnapshot({ snapshotId: "snapshot-to", attemptId: "attempt-to" });
    insertInvoiceIdentity(database, { id: "invoice-identity-1", fcnoinv: "INV-001" });
    const insertFinding = database.prepare(`
      INSERT INTO reconciliation_results
        (id, from_snapshot_id, to_snapshot_id, invoice_identity_id, finding_type)
      VALUES (?, 'snapshot-from', 'snapshot-to', 'invoice-identity-1', ?)
    `);
    insertFinding.run("finding-1", "FINANCIAL_CHANGED");
    insertFinding.run("finding-2", "INVOICE_DATE_CHANGED");
    insertFinding.run("finding-3", "DUE_DATE_CHANGED");
    insertFinding.run("finding-4", "NO_LONGER_OUTSTANDING");
    insertFinding.run("finding-5", "OUTSTANDING_REOPENED");
    insertFinding.run("finding-6", "MISSING_FROM_IMPORT");

    expect(() => insertFinding.run("finding-duplicate", "FINANCIAL_CHANGED")).toThrow();
    expect(() => insertFinding.run("finding-unknown", "CUSTOMER_CHANGED")).toThrow();
    expect(database.prepare("SELECT COUNT(*) AS count FROM reconciliation_results").get()).toEqual({ count: 6 });
  });

  it("preserves existing reconciliation rows while migration 0003 expands the type constraint", () => {
    const migrationDatabase = new DatabaseSync(":memory:");
    try {
      const files = migrationFiles();
      applyMigrations(migrationDatabase, files.slice(0, 3));
      insertUser(migrationDatabase);
      insertCustomer(migrationDatabase);
      insertAttempt(migrationDatabase, { id: "attempt-from", snapshotDate: "2026-09-16" });
      insertSnapshot(migrationDatabase, {
        id: "snapshot-from",
        attemptId: "attempt-from",
        snapshotDate: "2026-09-16",
        status: "ACCEPTED",
      });
      insertAttempt(migrationDatabase, { id: "attempt-to" });
      insertSnapshot(migrationDatabase, {
        id: "snapshot-to",
        attemptId: "attempt-to",
      });
      insertInvoiceIdentity(migrationDatabase, {
        id: "invoice-identity-1",
        fcnoinv: "INV-001",
      });
      migrationDatabase.prepare(`
        INSERT INTO reconciliation_results
          (id, from_snapshot_id, to_snapshot_id, invoice_identity_id, finding_type)
        VALUES ('finding-before-migration', 'snapshot-from', 'snapshot-to',
                'invoice-identity-1', 'FINANCIAL_CHANGED')
      `).run();

      applyMigrations(migrationDatabase, files.slice(3));

      expect(migrationDatabase.prepare(`
        SELECT id, finding_type FROM reconciliation_results
        WHERE id = 'finding-before-migration'
      `).get()).toEqual({
        id: "finding-before-migration",
        finding_type: "FINANCIAL_CHANGED",
      });
      migrationDatabase.prepare(`
        INSERT INTO reconciliation_results
          (id, from_snapshot_id, to_snapshot_id, invoice_identity_id, finding_type)
        VALUES ('finding-after-migration', 'snapshot-from', 'snapshot-to',
                'invoice-identity-1', 'INVOICE_DATE_CHANGED')
      `).run();
      expect(migrationDatabase.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      migrationDatabase.close();
    }
  });

  it("rolls back pointer and acceptance changes after a forced transaction failure", () => {
    prepareBase();
    insertAttempt(database, { id: "attempt-active", snapshotDate: "2026-09-16" });
    insertSnapshot(database, {
      id: "snapshot-active",
      attemptId: "attempt-active",
      snapshotDate: "2026-09-16",
      status: "ACCEPTED",
    });
    createPreparedSnapshot({ snapshotId: "snapshot-candidate", attemptId: "attempt-candidate" });
    database.prepare(`
      INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-active', 1, 'user-1')
    `).run();

    database.exec("BEGIN");
    try {
      acceptSnapshot("snapshot-candidate");
      database.prepare(`
        UPDATE active_snapshot_state
        SET active_snapshot_id = 'snapshot-candidate', revision = revision + 1
        WHERE state_key = 'PRIMARY' AND active_snapshot_id = 'snapshot-active' AND revision = 1
      `).run();
      database.prepare("INSERT INTO active_snapshot_state (state_key, revision) VALUES ('SECONDARY', 0)").run();
      database.exec("COMMIT");
      throw new Error("Expected the forced singleton failure");
    } catch {
      database.exec("ROLLBACK");
    }

    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = 'snapshot-candidate'").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get()).toEqual({
      active_snapshot_id: "snapshot-active",
      revision: 1,
    });
  });

  it("keeps audit events append-only", () => {
    prepareBase();
    database.prepare(`
      INSERT INTO audit_events
        (id, event_type, actor_user_id, actor_role, outcome, correlation_id)
      VALUES ('audit-1', 'CONTACT_EDITED', 'user-1', 'AR_SUPERVISOR', 'SUCCESS', 'correlation-1')
    `).run();

    expect(() => database.prepare("UPDATE audit_events SET outcome = 'CHANGED' WHERE id = 'audit-1'").run()).toThrow();
    expect(() => database.prepare("DELETE FROM audit_events WHERE id = 'audit-1'").run()).toThrow();
  });
});
