import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { SqlActiveSnapshotReadRepository, createGetActiveAgingState } from "../../src/aging/index.js";
import { authSuccess } from "../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import { SqlCollectionContactRepository, createReplaceCollectionContact } from "../../src/contact/index.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { FOLLOW_UP_OUTCOMES } from "../../src/domain/follow-up/outcomes.js";
import { REQUIRED_ERP_COLUMNS } from "../../src/domain/import/index.js";
import {
  SqlFollowUpWriteRepository,
  createCorrectFollowUp,
  createRecordFollowUp,
} from "../../src/follow-up/index.js";
import {
  IMPORT_ACTIVATION_ERROR_CODES,
  SqlImportActivationRepository,
  SqlImportPreparationRepository,
  createConfirmAndActivatePreparedImport,
  createPrepareErpImport,
} from "../../src/import/application/index.js";
import { createD1BatchExecutor } from "../../src/persistence/d1-batch-executor.js";
import { applyMigrations } from "./migration-test-utils.js";

const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];
const FIXED_TIME = "2026-10-01T02:00:00.000Z";

function workbook(overrides = [{}]) {
  const base = {
    fcnoinv: "000/INV-D1",
    fckdcust: "0007-D1",
    fdtgl: "01-Sep-26",
    fdjt: "30-Sep-26",
    fnthrg: 1234567890.12,
    fnongkir: 0.1,
    fnpisau: 0.01,
    fndp: 0,
    fntbyr: 0,
    fnsaldo: 1234567890.23,
    fcnmcust: "Synthetic Customer",
  };
  const book = XLSX.utils.book_new();
  const rows = overrides.map((row) => {
    const values = { ...base, ...row };
    return HEADERS.map((header) => values[header]);
  });
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([HEADERS, ...rows]), "ERP");
  return XLSX.write(book, { type: "array", bookType: "xlsx" });
}

class SqliteD1Statement {
  constructor(database, sql) {
    this.database = database;
    this.sql = sql;
    this.parameters = [];
  }
  bind(...parameters) {
    const bound = new SqliteD1Statement(this.database, this.sql);
    bound.parameters = parameters;
    return bound;
  }
  async first() {
    return this.database.prepare(this.sql).get(...this.parameters) ?? null;
  }
  async all() {
    return { success: true, results: this.database.prepare(this.sql).all(...this.parameters) };
  }
  async run() {
    const result = this.database.prepare(this.sql).run(...this.parameters);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1Database {
  constructor(database) {
    this.database = database;
    this.batchCalls = 0;
    this.batchSizes = [];
    this.failAt = null;
    this.holdBatches = false;
    this.waiting = [];
    this.tail = Promise.resolve();
  }
  prepare(sql) {
    return new SqliteD1Statement(this.database, sql);
  }
  releaseBatches() {
    this.holdBatches = false;
    for (const release of this.waiting.splice(0)) release();
  }
  async batch(statements) {
    this.batchCalls += 1;
    this.batchSizes.push(statements.length);
    if (this.holdBatches) await new Promise((resolve) => this.waiting.push(resolve));
    const execute = async () => {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (let index = 0; index < statements.length; index += 1) {
          if (this.failAt === index) throw new Error("synthetic middle-of-batch failure");
          results.push(await statements[index].run());
        }
        this.database.exec("COMMIT");
        return results;
      } catch (error) {
        this.database.exec("ROLLBACK");
        throw error;
      }
    };
    const result = this.tail.then(execute);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

function count(database, table) {
  return database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count;
}

describe("D1 batch write adapter atomicity proof", () => {
  let database;
  let d1;
  let sql;
  let actor;
  let sequence;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.prepare(`
      INSERT INTO users
        (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES ('user-d1-batch', 'oidc', 'subject-d1-batch', 'Synthetic User', 'AR_SUPERVISOR', 1)
    `).run();
    d1 = new SqliteD1Database(database);
    sql = createD1BatchExecutor(d1);
    actor = createAuthenticatedUserContext({
      userId: "user-d1-batch",
      role: ROLES.AR_SUPERVISOR,
      externalProvider: "oidc",
      externalSubject: "subject-d1-batch",
    });
    sequence = 0;
  });

  afterEach(() => database.close());

  async function prepareCandidate(bytes = workbook(), snapshotDate = "2026-09-30") {
    const prepare = createPrepareErpImport({
      repository: new SqlImportPreparationRepository(sql),
      idGenerator: () => `d1-generated-${++sequence}`,
    });
    const result = await prepare({
      authentication: authSuccess(actor),
      filename: "synthetic.xlsx",
      workbookBytes: bytes,
      snapshotDate,
      declaredExportRange: {
        startDate: "2025-05-01",
        endDate: snapshotDate,
        verified: true,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  }

  function activation(preview) {
    return createConfirmAndActivatePreparedImport({
      repository: new SqlImportActivationRepository(sql),
      clock: { now: () => new Date(FIXED_TIME) },
    })({
      authentication: authSuccess(actor),
      importAttemptId: preview.importAttemptId,
      preparedSnapshotId: preview.preparedSnapshotId,
      revisedSnapshotConfirmed: false,
      exportRangeConfirmed: false,
    });
  }

  async function acceptedCandidate() {
    const preview = await prepareCandidate();
    const activated = await activation(preview);
    expect(activated.ok).toBe(true);
    return preview;
  }

  it("prepares and activates through one D1 batch per transaction with exact text money", async () => {
    const preview = await prepareCandidate(workbook([
      {},
      { fcnoinv: "000/INV-D1-B", fnthrg: 10, fnongkir: 0, fnpisau: 0, fnsaldo: 10 },
    ]));
    expect(d1.batchCalls).toBe(1);
    expect(database.prepare("SELECT fnsaldo, typeof(fnsaldo) AS kind FROM snapshot_invoices ORDER BY fcnoinv LIMIT 1").get())
      .toEqual({ fnsaldo: "1234567890.23", kind: "text" });

    const result = await activation(preview);
    expect(result.ok).toBe(true);
    expect(d1.batchCalls).toBe(2);
    expect(database.prepare(`
      SELECT s.status AS snapshot_status, a.status AS attempt_status,
             active.active_snapshot_id, active.revision
      FROM erp_snapshots s
      JOIN import_attempts a ON a.id = s.import_attempt_id
      JOIN active_snapshot_state active ON active.active_snapshot_id = s.id
    `).get()).toEqual({
      snapshot_status: "ACCEPTED",
      attempt_status: "ACCEPTED",
      active_snapshot_id: preview.preparedSnapshotId,
      revision: 1,
    });
    expect(count(database, "audit_events")).toBe(1);
  });

  it.each([
    [0, "candidate transition"],
    [1, "pointer mutation"],
    [2, "attempt finalization"],
    [3, "audit append"],
  ])("rolls back every activation write when %s fails (%s)", async (failAt) => {
    const preview = await prepareCandidate();
    d1.failAt = failAt;
    const result = await activation(preview);

    expect(result).toMatchObject({
      ok: false,
      error: { code: IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_PERSISTENCE_FAILED },
    });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "PREPARED" });
    expect(count(database, "active_snapshot_state")).toBe(0);
    expect(count(database, "audit_events")).toBe(0);
  });

  it("allows exactly one concurrent activation winner and rolls the stale batch back", async () => {
    const previewA = await prepareCandidate();
    const previewB = await prepareCandidate(workbook([{
      fcnoinv: "000/INV-D1-RACE",
      fnthrg: 20,
      fnongkir: 0,
      fnpisau: 0,
      fnsaldo: 20,
    }]), "2026-10-01");
    expect(previewA.expectedActiveRevision).toBe(0);
    expect(previewB.expectedActiveRevision).toBe(0);
    d1.holdBatches = true;
    const first = activation(previewA);
    const second = activation(previewB);
    while (d1.waiting.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    d1.releaseBatches();
    const results = await Promise.all([first, second]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({
      error: { code: IMPORT_ACTIVATION_ERROR_CODES.ACTIVATION_CONFLICT },
    });
    expect(count(database, "active_snapshot_state")).toBe(1);
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 1 });
    expect(count(database, "audit_events")).toBe(1);
    expect(database.prepare("SELECT status, count(*) AS count FROM erp_snapshots GROUP BY status ORDER BY status").all())
      .toEqual([{ status: "ACCEPTED", count: 1 }, { status: "PREPARED", count: 1 }]);
    expect(database.prepare("SELECT status, count(*) AS count FROM import_attempts GROUP BY status ORDER BY status").all())
      .toEqual([{ status: "ACCEPTED", count: 1 }, { status: "PREPARED", count: 1 }]);
  });

  it("commits follow-up activity, result, and audit in one batch and rejects a correction branch race", async () => {
    await acceptedCandidate();
    const active = createGetActiveAgingState(new SqlActiveSnapshotReadRepository(sql));
    const repository = new SqlFollowUpWriteRepository(sql);
    const ids = () => `follow-d1-${++sequence}`;
    const options = {
      repository,
      getActiveAgingState: active,
      idGenerator: ids,
      auditClock: { now: () => new Date(FIXED_TIME) },
    };
    const record = createRecordFollowUp(options);
    const correct = createCorrectFollowUp(options);
    const recorded = await record({
      authentication: authSuccess(actor),
      invoiceIds: ["000/INV-D1"],
      businessDate: "2026-10-01",
      occurredAt: FIXED_TIME,
      defaultResult: { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE },
    });
    expect(recorded).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    if (!recorded.ok || recorded.value.status !== "RECORDED") throw new Error("record failed");
    expect(d1.batchSizes.at(-1)).toBe(3);

    const correctionInput = {
      authentication: authSuccess(actor),
      targetActivityId: recorded.value.activityId,
      invoiceId: "000/INV-D1",
      businessDate: "2026-10-01",
      occurredAt: "2026-10-01T03:00:00.000Z",
      reason: "Synthetic correction",
      correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID },
    };
    d1.holdBatches = true;
    const first = correct(correctionInput);
    const second = correct(correctionInput);
    while (d1.waiting.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    d1.releaseBatches();
    const results = await Promise.all([first, second]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    expect(count(database, "follow_up_activities")).toBe(2);
    expect(count(database, "follow_up_invoice_results")).toBe(2);
    expect(database.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type LIKE 'FOLLOW_UP_%'").get().count)
      .toBe(2);
  });

  it("rolls back follow-up recording and correction when a dependent write or audit fails", async () => {
    await acceptedCandidate();
    const active = createGetActiveAgingState(new SqlActiveSnapshotReadRepository(sql));
    const options = {
      repository: new SqlFollowUpWriteRepository(sql),
      getActiveAgingState: active,
      idGenerator: () => `follow-failure-${++sequence}`,
      auditClock: { now: () => new Date(FIXED_TIME) },
    };
    const record = createRecordFollowUp(options);
    const correct = createCorrectFollowUp(options);
    const recordInput = {
      authentication: authSuccess(actor),
      invoiceIds: ["000/INV-D1"],
      businessDate: "2026-10-01",
      occurredAt: FIXED_TIME,
      defaultResult: { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE },
    };

    d1.failAt = 1;
    expect(await record(recordInput)).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([count(database, "follow_up_activities"), count(database, "follow_up_invoice_results")])
      .toEqual([0, 0]);

    d1.failAt = null;
    const recorded = await record(recordInput);
    expect(recorded).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    if (!recorded.ok || recorded.value.status !== "RECORDED") throw new Error("record failed");
    d1.failAt = 2;
    const corrected = await correct({
      authentication: authSuccess(actor),
      targetActivityId: recorded.value.activityId,
      invoiceId: "000/INV-D1",
      businessDate: "2026-10-01",
      occurredAt: "2026-10-01T03:00:00.000Z",
      reason: "Synthetic correction",
      correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID },
    });
    expect(corrected).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([count(database, "follow_up_activities"), count(database, "follow_up_invoice_results")])
      .toEqual([1, 1]);
    expect(database.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type LIKE 'FOLLOW_UP_%'").get().count)
      .toBe(1);
  });

  it("commits contact replacement and audit in one batch and preserves one winner under concurrency", async () => {
    await acceptedCandidate();
    const repository = new SqlCollectionContactRepository(sql);
    const replace = createReplaceCollectionContact({
      repository,
      idGenerator: () => `contact-d1-${++sequence}`,
      clock: { now: () => new Date(`2026-10-01T0${sequence}:00:00.000Z`) },
    });
    const input = (phone) => ({
      authentication: authSuccess(actor),
      customerId: "0007-D1",
      picName: "Synthetic PIC",
      rawPhone: phone,
      changeReason: "Synthetic test",
    });
    const initial = await replace(input("081234567890"));
    expect(initial.ok).toBe(true);
    expect(d1.batchSizes.at(-1)).toBe(2);

    d1.holdBatches = true;
    const first = replace(input("081234567891"));
    const second = replace(input("081234567892"));
    while (d1.waiting.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    d1.releaseBatches();
    const results = await Promise.all([first, second]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({ error: { code: "STALE_CONTACT_CONTEXT" } });
    expect(database.prepare("SELECT count(*) AS count FROM collection_contact_versions WHERE is_active = 1").get().count)
      .toBe(1);
    expect(database.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type = 'COLLECTION_CONTACT_CHANGED'").get().count)
      .toBe(2);
  });

  it.each([[1, "new contact insert"], [2, "contact audit"]])(
    "keeps the old contact active when %s fails (%s)",
    async (failAt) => {
      await acceptedCandidate();
      const replace = createReplaceCollectionContact({
        repository: new SqlCollectionContactRepository(sql),
        idGenerator: () => `contact-failure-${++sequence}`,
        clock: { now: () => new Date(`2026-10-01T0${sequence}:00:00.000Z`) },
      });
      const input = (phone) => ({
        authentication: authSuccess(actor),
        customerId: "0007-D1",
        rawPhone: phone,
        changeReason: "Synthetic test",
      });
      const initial = await replace(input("081234567890"));
      expect(initial.ok).toBe(true);
      if (!initial.ok) throw new Error("initial contact failed");

      d1.failAt = failAt;
      expect(await replace(input("081234567891")))
        .toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
      expect(database.prepare(`
        SELECT id, is_active, valid_to FROM collection_contact_versions ORDER BY version
      `).all()).toEqual([{ id: initial.value.contact.id, is_active: 1, valid_to: null }]);
      expect(database.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type = 'COLLECTION_CONTACT_CHANGED'").get().count)
        .toBe(1);
    },
  );

  it("rejects an oversized preparation plan before any candidate batch can partially commit", async () => {
    const limited = createD1BatchExecutor(d1, { maxStatements: 3 });
    const prepare = createPrepareErpImport({
      repository: new SqlImportPreparationRepository(limited),
      idGenerator: () => `limited-${++sequence}`,
    });
    const result = await prepare({
      authentication: authSuccess(actor),
      filename: "synthetic.xlsx",
      workbookBytes: workbook(),
      snapshotDate: "2026-09-30",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-30", verified: true },
    });

    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(count(database, "erp_snapshots")).toBe(0);
    expect(count(database, "snapshot_invoices")).toBe(0);
    expect(database.prepare("SELECT status FROM import_attempts").all()).toEqual([{ status: "FAILED" }]);
    expect(count(database, "active_snapshot_state")).toBe(0);
  });
});
