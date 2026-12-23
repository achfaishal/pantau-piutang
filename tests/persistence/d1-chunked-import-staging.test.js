import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { authSuccess } from "../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { REQUIRED_ERP_COLUMNS } from "../../src/domain/import/index.js";
import {
  D1ChunkedImportPreparationRepository,
  SqlImportActivationRepository,
  createConfirmAndActivatePreparedImport,
  createPrepareErpImport,
} from "../../src/import/application/index.js";
import { createD1BatchExecutor } from "../../src/persistence/d1-batch-executor.js";
import { applyMigrations } from "./migration-test-utils.js";

const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];

function workbook(rowCount) {
  const rows = Array.from({ length: rowCount }, (_, index) => [
    `INV-${String(index + 1).padStart(6, "0")}`,
    `CUST-${String((index % 50) + 1).padStart(3, "0")}`,
    "01-Sep-26",
    "30-Sep-26",
    100.12,
    0.1,
    0.01,
    0,
    0,
    100.23,
    `Synthetic Customer ${(index % 50) + 1}`,
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([HEADERS, ...rows]), "ERP");
  return XLSX.write(book, { type: "array", bookType: "xlsx" });
}

class SqliteD1Statement {
  constructor(owner, sql, parameters = []) {
    this.owner = owner;
    this.sql = sql;
    this.parameters = parameters;
  }
  bind(...parameters) {
    return new SqliteD1Statement(this.owner, this.sql, parameters);
  }
  async first() {
    this.owner.directQueries += 1;
    return this.owner.database.prepare(this.sql).get(...this.parameters) ?? null;
  }
  async all() {
    this.owner.directQueries += 1;
    return { success: true, results: this.owner.database.prepare(this.sql).all(...this.parameters) };
  }
  async run() {
    this.owner.directQueries += 1;
    return this.runInBatch();
  }
  async runInBatch() {
    const result = this.owner.database.prepare(this.sql).run(...this.parameters);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1Database {
  constructor(database) {
    this.database = database;
    this.batchCalls = 0;
    this.batchStatementCount = 0;
    this.batchSizes = [];
    this.directQueries = 0;
    this.failBatchCall = null;
    this.failStatementIndex = 0;
  }
  withSession(constraint) {
    expect(constraint).toBe("first-primary");
    return this;
  }
  prepare(sql) {
    return new SqliteD1Statement(this, sql);
  }
  async batch(statements) {
    this.batchCalls += 1;
    this.batchStatementCount += statements.length;
    this.batchSizes.push(statements.length);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (let index = 0; index < statements.length; index += 1) {
        if (this.batchCalls === this.failBatchCall && index === this.failStatementIndex) {
          throw new Error("synthetic deterministic D1 batch failure");
        }
        results.push(await statements[index].runInBatch());
      }
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

describe("chunked D1 import staging", () => {
  let database;
  let d1;
  let actor;
  let sequence;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.prepare(`
      INSERT INTO users (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES ('chunk-user', 'oidc', 'chunk-subject', 'Synthetic User', 'AR_SUPERVISOR', 1)
    `).run();
    d1 = new SqliteD1Database(database);
    actor = createAuthenticatedUserContext({
      userId: "chunk-user",
      role: ROLES.AR_SUPERVISOR,
      externalProvider: "oidc",
      externalSubject: "chunk-subject",
    });
    sequence = 0;
  });

  afterEach(() => database.close());

  async function prepare(rowCount, options = {}) {
    const repository = new D1ChunkedImportPreparationRepository(d1, options);
    return createPrepareErpImport({
      repository,
      idGenerator: () => `chunk-id-${++sequence}`,
    })({
      authentication: authSuccess(actor),
      filename: "synthetic-canonical.xlsx",
      workbookBytes: workbook(rowCount),
      snapshotDate: "2026-09-30",
      declaredExportRange: {
        startDate: "2025-05-01",
        endDate: "2026-09-30",
        verified: true,
      },
    });
  }

  it("stages the canonical 683-row shape in bounded queries and reuses guarded activation", async () => {
    let metrics;
    const result = await prepare(683, { onComplete(value) { metrics = value; } });

    expect(result.ok).toBe(true);
    expect(metrics).toEqual({
      candidateRows: 683,
      candidateRowStatements: 114,
      reconciliationRows: 0,
      reconciliationStatements: 0,
      batchCalls: 7,
      totalWriteStatements: 123,
      largestBoundParameterCount: 96,
    });
    expect(d1.directQueries).toBe(14);
    expect(d1.batchStatementCount).toBe(123);
    expect(d1.directQueries + d1.batchStatementCount).toBe(137);
    expect(Math.max(...d1.batchSizes)).toBe(25);
    expect(database.prepare("SELECT status FROM import_candidate_staging").get()).toEqual({ status: "FINALIZED" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT COUNT(*) AS count FROM snapshot_invoices").get()).toEqual({ count: 683 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM active_snapshot_state").get()).toEqual({ count: 0 });

    const activated = await createConfirmAndActivatePreparedImport({
      repository: new SqlImportActivationRepository(createD1BatchExecutor(d1)),
      clock: { now: () => new Date("2026-10-01T02:00:00.000Z") },
    })({
      authentication: authSuccess(actor),
      importAttemptId: result.value.importAttemptId,
      preparedSnapshotId: result.value.preparedSnapshotId,
      revisedSnapshotConfirmed: false,
      exportRangeConfirmed: false,
    });
    expect(activated.ok).toBe(true);
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "ACCEPTED" });
  });

  it("keeps a deterministic middle-chunk failure inert and permanently non-PREPARED", async () => {
    d1.failBatchCall = 3;
    d1.failStatementIndex = 0;
    const result = await prepare(683);

    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "FAILED" });
    expect(database.prepare("SELECT status FROM import_candidate_staging").get()).toEqual({ status: "FAILED" });
    expect(database.prepare("SELECT COUNT(*) AS count FROM import_candidate_invoice_rows").get().count).toBeGreaterThan(0);
    expect(database.prepare("SELECT COUNT(*) AS count FROM erp_snapshots").get()).toEqual({ count: 0 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM active_snapshot_state").get()).toEqual({ count: 0 });
  });

  it("rolls back every authoritative write when finalization fails", async () => {
    d1.failBatchCall = 3;
    d1.failStatementIndex = 6;
    const result = await prepare(13);

    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "FAILED" });
    expect(database.prepare("SELECT status FROM import_candidate_staging").get()).toEqual({ status: "FAILED" });
    expect(database.prepare("SELECT COUNT(*) AS count FROM erp_snapshots").get()).toEqual({ count: 0 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM snapshot_invoices").get()).toEqual({ count: 0 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM active_snapshot_state").get()).toEqual({ count: 0 });
  });

  it("rejects late rows after staging finalization", async () => {
    const result = await prepare(1);
    expect(result.ok).toBe(true);
    expect(() => database.prepare(`
      INSERT INTO snapshot_invoices
        (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust, fdtgl, fdjt,
         fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row)
      SELECT 'late-row', snapshot_id, invoice_identity_id, fcnoinv, fckdcust, fdtgl, fdjt,
             fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, 999
      FROM snapshot_invoices LIMIT 1
    `).run()).toThrow(/finalized staged financial rows cannot be extended/);
  });
});
