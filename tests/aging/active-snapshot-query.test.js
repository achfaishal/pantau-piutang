import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACTIVE_AGING_ERROR_CODES,
  SqlActiveSnapshotReadRepository,
  createGetActiveAgingState,
} from "../../src/aging/index.js";
import { applyMigrations } from "../persistence/migration-test-utils.js";

function createExecutor(database, statements) {
  return {
    async first(sql, parameters) {
      statements.push(sql);
      return database.prepare(sql).get(...parameters);
    },
    async all(sql, parameters) {
      statements.push(sql);
      return database.prepare(sql).all(...parameters);
    },
  };
}

function normalizedRows(rows) {
  return rows.map((row, index) => ({
    invoiceId: row.invoiceId ?? `INV-${index + 1}`,
    customerId: row.customerId ?? "0007-A",
    customerName: row.customerName ?? "Synthetic Customer",
    invoiceDate: row.invoiceDate ?? "2026-09-01",
    dueDate: row.dueDate ?? "2026-09-10",
    outstanding: row.outstanding ?? "100",
  }));
}

function insertPrepared(database, options) {
  const rows = normalizedRows(options.rows ?? []);
  database.prepare(`
    INSERT INTO import_attempts
      (id, snapshot_date, uploaded_by_user_id, status, source_file_name,
       content_fingerprint, content_fingerprint_version, content_fingerprint_algorithm,
       snapshot_classification, expected_active_state_exists,
       expected_active_snapshot_id, expected_active_revision,
       export_range_confirmation_required)
    VALUES (?, ?, 'user-1', 'PREPARED', 'synthetic.xlsx', ?, 'v1', 'SHA-256', ?, ?, ?, ?, 0)
  `).run(
    options.attemptId,
    options.snapshotDate,
    `fingerprint-${options.snapshotId}`,
    options.classification,
    options.expectedStateExists ? 1 : 0,
    options.expectedSnapshotId ?? null,
    options.expectedRevision,
  );
  database.prepare(`
    INSERT INTO erp_snapshots
      (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
       predecessor_snapshot_id, created_by_user_id)
    VALUES (?, ?, ?, ?, 'PREPARED', ?, ?, 'user-1')
  `).run(
    options.snapshotId,
    options.attemptId,
    options.snapshotDate,
    options.version,
    `fingerprint-${options.snapshotId}`,
    options.expectedSnapshotId ?? null,
  );

  for (const [index, row] of rows.entries()) {
    const customerKey = `customer:${row.customerId}`;
    const invoiceKey = `invoice:${row.invoiceId}`;
    database.prepare(`
      INSERT OR IGNORE INTO ar_customers (id, fckdcust, display_name, is_active)
      VALUES (?, ?, ?, 1)
    `).run(customerKey, row.customerId, row.customerName);
    database.prepare(`
      INSERT OR IGNORE INTO invoice_identities (id, fcnoinv, fckdcust)
      VALUES (?, ?, ?)
    `).run(invoiceKey, row.invoiceId, row.customerId);
    database.prepare(`
      INSERT INTO snapshot_invoices
        (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust,
         customer_display_name, fdtgl, fdjt, fnthrg, fnongkir, fnpisau,
         fndp, fntbyr, fnsaldo, source_row)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '0', '0', '0', '0', ?, ?)
    `).run(
      `${options.snapshotId}:row:${index + 1}`,
      options.snapshotId,
      invoiceKey,
      row.invoiceId,
      row.customerId,
      row.customerName,
      row.invoiceDate,
      row.dueDate,
      row.outstanding,
      row.outstanding,
      index + 1,
    );
  }
}

function acceptPrepared(database, options) {
  database.prepare(`
    UPDATE erp_snapshots
    SET status = 'ACCEPTED',
        accepted_at = '2026-09-30T03:00:00.000Z',
        activated_at = '2026-09-30T03:00:00.000Z'
    WHERE id = ?
  `).run(options.snapshotId);
  if (options.expectedStateExists) {
    database.prepare(`
      UPDATE active_snapshot_state
      SET active_snapshot_id = ?, revision = revision + 1,
          updated_by_user_id = 'user-1', updated_at = CURRENT_TIMESTAMP
      WHERE state_key = 'PRIMARY'
    `).run(options.snapshotId);
  } else {
    database.prepare(`
      INSERT INTO active_snapshot_state
        (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', ?, 1, 'user-1')
    `).run(options.snapshotId);
  }
  database.prepare("UPDATE import_attempts SET status = 'ACCEPTED' WHERE id = ?")
    .run(options.attemptId);
}

function addSnapshot(database, overrides = {}) {
  const active = database.prepare(`
    SELECT active_snapshot_id, revision FROM active_snapshot_state WHERE state_key = 'PRIMARY'
  `).get();
  const options = {
    attemptId: overrides.attemptId ?? "attempt-1",
    snapshotId: overrides.snapshotId ?? "snapshot-1",
    snapshotDate: overrides.snapshotDate ?? "2026-09-17",
    version: overrides.version ?? 1,
    classification: active === undefined ? "FIRST_SNAPSHOT" : "NEWER_SNAPSHOT",
    expectedStateExists: active !== undefined,
    expectedSnapshotId: active?.active_snapshot_id ?? null,
    expectedRevision: active?.revision ?? 0,
    rows: overrides.rows ?? [],
  };
  insertPrepared(database, options);
  if (overrides.accepted !== false) acceptPrepared(database, options);
  return options;
}

let database;
let statements;
let getActiveAgingState;

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  database.prepare(`
    INSERT INTO users (id, display_name, role, is_active)
    VALUES ('user-1', 'Synthetic User', 'AR_SUPERVISOR', 1)
  `).run();
  statements = [];
  getActiveAgingState = createGetActiveAgingState(
    new SqlActiveSnapshotReadRepository(createExecutor(database, statements)),
  );
});

afterEach(() => database.close());

describe("active accepted snapshot read model", () => {
  it("returns a valid empty state when no active snapshot exists", async () => {
    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-17" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      status: "NO_ACTIVE_SNAPSHOT",
      snapshot: null,
      freshness: null,
      outstanding: [],
      overdueDefault: [],
    });
    expect(result.value.summary.totalOutstanding.toString()).toBe("0");
    expect(statements).toHaveLength(1);
  });

  it("resolves only the active ACCEPTED snapshot and ignores a newer PREPARED snapshot", async () => {
    addSnapshot(database, {
      attemptId: "attempt-a",
      snapshotId: "snapshot-a",
      rows: [{ invoiceId: "000/INV-A", outstanding: "100.25" }],
    });
    addSnapshot(database, {
      attemptId: "attempt-b",
      snapshotId: "snapshot-b",
      snapshotDate: "2026-09-18",
      rows: [{ invoiceId: "INV-B", outstanding: "999" }],
      accepted: false,
    });
    const before = database.prepare("SELECT status FROM erp_snapshots ORDER BY id").all();

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-18" });

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== "ACTIVE_SNAPSHOT") return;
    expect(result.value.snapshot).toEqual({
      snapshotId: "snapshot-a",
      snapshotDate: "2026-09-17",
      snapshotVersion: 1,
      activeRevision: 1,
    });
    expect(result.value.outstanding.map((row) => row.invoiceId)).toEqual(["000/INV-A"]);
    expect(result.value.outstanding[0].customerId).toBe("0007-A");
    expect(result.value.outstanding[0].outstanding.toString()).toBe("100.25");
    expect(statements).toHaveLength(2);
    expect(statements.every((sql) => /^\s*SELECT/.test(sql))).toBe(true);
    expect(database.prepare("SELECT status FROM erp_snapshots ORDER BY id").all()).toEqual(before);
  });

  it("fails closed when the active pointer targets a PREPARED snapshot", async () => {
    const prepared = addSnapshot(database, {
      snapshotId: "snapshot-prepared",
      accepted: false,
      rows: [{ invoiceId: "INV-P" }],
    });
    database.exec("DROP TRIGGER active_snapshot_state_accepted_insert");
    database.prepare(`
      INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', ?, 1, 'user-1')
    `).run(prepared.snapshotId);

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-17" });

    expect(result).toMatchObject({
      ok: false,
      error: { code: ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_NOT_ACCEPTED },
    });
    expect(statements).toHaveLength(1);
  });

  it("includes positive outstanding and excludes zero without numeric coercion", async () => {
    addSnapshot(database, { rows: [
      { invoiceId: "INV-POSITIVE", outstanding: "1234567890.12" },
      { invoiceId: "INV-ZERO", outstanding: "0" },
    ] });

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-17" });

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== "ACTIVE_SNAPSHOT") return;
    expect(result.value.outstanding.map((row) => row.invoiceId)).toEqual(["INV-POSITIVE"]);
    expect(result.value.summary.totalOutstanding.toString()).toBe("1234567890.12");
  });

  it("does not pull a missing invoice from a previous accepted snapshot", async () => {
    addSnapshot(database, {
      attemptId: "attempt-old",
      snapshotId: "snapshot-old",
      rows: [{ invoiceId: "INV-OLD", outstanding: "10" }],
    });
    addSnapshot(database, {
      attemptId: "attempt-current",
      snapshotId: "snapshot-current",
      snapshotDate: "2026-09-18",
      rows: [{ invoiceId: "INV-CURRENT", outstanding: "20" }],
    });

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-18" });

    expect(result.ok).toBe(true);
    if (!result.ok || result.value.status !== "ACTIVE_SNAPSHOT") return;
    expect(result.value.snapshot.snapshotId).toBe("snapshot-current");
    expect(result.value.outstanding.map((row) => row.invoiceId)).toEqual(["INV-CURRENT"]);
  });

  it.each([
    ["future Invoice Date", { invoiceDate: "2026-09-18", dueDate: "2026-09-20", outstanding: "1" }],
    ["Due Date before Invoice Date", { invoiceDate: "2026-09-10", dueDate: "2026-09-09", outstanding: "1" }],
    ["negative balance", { invoiceDate: "2026-09-01", dueDate: "2026-09-10", outstanding: "-1" }],
  ])("fails closed for synthetic accepted corruption: %s", async (_label, row) => {
    addSnapshot(database, { rows: [{ invoiceId: "INV-CORRUPT", ...row }] });

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-17" });

    expect(result).toMatchObject({
      ok: false,
      error: { code: ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR },
    });
  });

  it("fails closed when current business date precedes the active Snapshot Date", async () => {
    addSnapshot(database, { rows: [{ invoiceId: "INV-1" }] });

    const result = await getActiveAgingState({ currentBusinessDate: "2026-09-16" });

    expect(result).toMatchObject({
      ok: false,
      error: { code: ACTIVE_AGING_ERROR_CODES.CURRENT_DATE_BEFORE_SNAPSHOT_DATE },
    });
  });
});

