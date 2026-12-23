import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { authSuccess } from "../../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../../src/auth/authenticated-user-context.js";
import { ROLES } from "../../../src/domain/authorization/policy.js";
import { REQUIRED_ERP_COLUMNS } from "../../../src/domain/import/index.js";
import {
  IMPORT_PREPARATION_ERROR_CODES,
  SqlImportPreparationRepository,
  createPrepareErpImport,
} from "../../../src/import/application/index.js";
import { applyMigrations } from "../../persistence/migration-test-utils.js";

const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];

function row(overrides = {}) {
  const values = {
    fcnoinv: "00/INV-001",
    fckdcust: "0007-A",
    fdtgl: "01-Sep-26",
    fdjt: "30-Sep-26",
    fnthrg: 100,
    fnongkir: 0,
    fnpisau: 0,
    fndp: 0,
    fntbyr: 0,
    fnsaldo: 100,
    fcnmcust: "Synthetic Customer",
    ...overrides,
  };
  return HEADERS.map((header) => values[header]);
}

function workbook(rows) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([HEADERS, ...rows]), "ERP");
  return XLSX.write(book, { type: "array", bookType: "xlsx" });
}

function scalar(database, sql) {
  return database.prepare(sql).get().count;
}

function createExecutor(database, hooks) {
  const plain = {
    async first(sql, parameters) {
      return database.prepare(sql).get(...parameters);
    },
    async all(sql, parameters) {
      return database.prepare(sql).all(...parameters);
    },
    async run(sql, parameters) {
      hooks.beforeRun?.(sql, parameters);
      const result = database.prepare(sql).run(...parameters);
      return { changes: Number(result.changes) };
    },
  };
  return {
    ...plain,
    async transaction(work) {
      hooks.beforeTransaction?.();
      database.exec("BEGIN IMMEDIATE");
      try {
        const value = await work(plain);
        database.exec("COMMIT");
        return value;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

let database;
let hooks;
let prepare;
let sequence;
let actor;

function request(bytes, overrides = {}) {
  return {
    authentication: authSuccess(actor),
    filename: "synthetic.xlsx",
    workbookBytes: bytes,
    snapshotDate: "2026-09-17",
    declaredExportRange: {
      startDate: "2025-05-01",
      endDate: "2026-09-17",
      verified: true,
    },
    ...overrides,
  };
}

function acceptAndActivate(preview) {
  database.prepare(`
    UPDATE erp_snapshots
    SET status = 'ACCEPTED', accepted_at = '2026-09-17T01:00:00.000Z',
        activated_at = '2026-09-17T01:00:00.000Z'
    WHERE id = ?
  `).run(preview.preparedSnapshotId);
  database.prepare(`
    INSERT INTO active_snapshot_state
      (state_key, active_snapshot_id, revision, updated_by_user_id)
    VALUES ('PRIMARY', ?, 1, 'user-1')
  `).run(preview.preparedSnapshotId);
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  database.prepare(`
    INSERT INTO users
      (id, auth_provider, auth_subject, display_name, role, is_active)
    VALUES ('user-1', 'oidc', 'subject-1', 'Synthetic User', 'AR_SUPERVISOR', 1)
  `).run();
  actor = createAuthenticatedUserContext({
    userId: "user-1",
    role: ROLES.AR_SUPERVISOR,
    externalProvider: "oidc",
    externalSubject: "subject-1",
  });
  hooks = {};
  sequence = 0;
  const repository = new SqlImportPreparationRepository(createExecutor(database, hooks));
  prepare = createPrepareErpImport({
    repository,
    idGenerator: () => `generated-${++sequence}`,
  });
});

afterEach(() => database.close());

describe("ERP import preparation authorization and rejection", () => {
  it("requires a genuine authenticated context before parsing or persistence", async () => {
    const forged = { ...actor };
    const result = await prepare(request(new Uint8Array([1, 2, 3, 4]), {
      authentication: authSuccess(forged),
    }));

    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(scalar(database, "SELECT count(*) AS count FROM import_attempts")).toBe(0);
  });

  it("persists rejected validation and IMPORT_REJECTED audit atomically without financial rows", async () => {
    const bytes = workbook([row({ fnthrg: -1, fnsaldo: -1 })]);
    const result = await prepare(request(bytes));

    expect(result).toMatchObject({
      ok: false,
      error: { code: IMPORT_PREPARATION_ERROR_CODES.IMPORT_VALIDATION_REJECTED },
    });
    expect(database.prepare("SELECT status, failure_code, failure_details_json FROM import_attempts").get())
      .toMatchObject({ status: "REJECTED", failure_code: "IMPORT_VALIDATION_REJECTED" });
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM snapshot_invoices")).toBe(0);
    expect(database.prepare("SELECT event_type, actor_user_id, entity_type FROM audit_events").get())
      .toEqual({ event_type: "IMPORT_REJECTED", actor_user_id: "user-1", entity_type: "IMPORT_ATTEMPT" });
  });

  it("persists a malformed XLSX rejection without storing workbook bytes", async () => {
    const result = await prepare(request(new Uint8Array([1, 2, 3, 4])));

    expect(result).toMatchObject({
      ok: false,
      error: { code: IMPORT_PREPARATION_ERROR_CODES.XLSX_INGESTION_FAILED },
    });
    const attempt = database.prepare(`
      SELECT status, failure_code, failure_details_json
      FROM import_attempts
    `).get();
    expect(attempt).toMatchObject({ status: "REJECTED", failure_code: "XLSX_INGESTION_FAILED" });
    expect(attempt.failure_details_json).not.toContain("workbookBytes");
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(1);
  });

  it("rolls back rejected attempt when its audit append fails", async () => {
    hooks.beforeRun = (sql) => {
      if (sql.includes("INSERT INTO audit_events")) throw new Error("forced audit failure");
    };
    const result = await prepare(request(new Uint8Array([1, 2, 3, 4])));

    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(scalar(database, "SELECT count(*) AS count FROM import_attempts")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(0);
  });
});

describe("ERP import prepared candidate lifecycle", () => {
  it("persists a first snapshot exactly as PREPARED and leaves active/operational state untouched", async () => {
    const bytes = workbook([
      row({ fcnoinv: "000/INV-A", fnsaldo: 0, fnthrg: 0 }),
      row({ fcnoinv: "000/INV-B", fnsaldo: 0.1, fnthrg: 0.1 }),
      row({ fcnoinv: "000/INV-C", fnsaldo: 0.01, fnthrg: 0.01 }),
      row({ fcnoinv: "000/INV-D", fnsaldo: 1234567890.12, fnthrg: 1234567890.12 }),
    ]);
    const result = await prepare(request(bytes));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      classification: "FIRST_SNAPSHOT",
      candidateStatus: "PREPARED",
      preparedVersion: 1,
      expectedActiveStateExists: false,
      expectedActiveSnapshotId: null,
      expectedActiveRevision: 0,
      exportRangeConfirmationRequired: false,
      persistedFingerprintVerified: true,
    });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT fnsaldo FROM snapshot_invoices ORDER BY fcnoinv").all())
      .toEqual([{ fnsaldo: "0" }, { fnsaldo: "0.1" }, { fnsaldo: "0.01" }, { fnsaldo: "1234567890.12" }]);
    expect(database.prepare("SELECT fcnoinv, fckdcust, fdtgl, fdjt FROM snapshot_invoices ORDER BY fcnoinv LIMIT 1").get())
      .toEqual({ fcnoinv: "000/INV-A", fckdcust: "0007-A", fdtgl: "2026-09-01", fdjt: "2026-09-30" });
    expect(scalar(database, "SELECT count(*) AS count FROM active_snapshot_state")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM collection_contact_versions")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM follow_up_activities")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM follow_up_invoice_results")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM users")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM auth_sessions")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(0);
  });

  it("records an identical same-date candidate as NO_OP without a new snapshot", async () => {
    const bytes = workbook([row()]);
    const first = await prepare(request(bytes));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    acceptAndActivate(first.value);

    const second = await prepare(request(bytes));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value).toMatchObject({
      classification: "IDEMPOTENT_SAME_DATE",
      candidateStatus: "IDEMPOTENT_NO_OP",
      preparedSnapshotId: null,
      preparedVersion: null,
      expectedActiveSnapshotId: first.value.preparedSnapshotId,
      expectedActiveRevision: 1,
    });
    expect(database.prepare("SELECT status FROM import_attempts ORDER BY received_at, id").all().map((entry) => entry.status).sort())
      .toEqual(["NO_OP", "PREPARED"]);
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM snapshot_invoices")).toBe(1);
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: first.value.preparedSnapshotId, revision: 1 });
  });

  it("persists a newer candidate and all six reconciliation finding types without switching active state", async () => {
    const baselineBytes = workbook([
      row({ fcnoinv: "INV-A", fdtgl: "01-Sep-26", fdjt: "10-Sep-26", fnthrg: 100, fnsaldo: 100 }),
      row({ fcnoinv: "INV-B", fnthrg: 0, fnsaldo: 0 }),
      row({ fcnoinv: "INV-C", fnthrg: 50, fnsaldo: 50 }),
    ]);
    const first = await prepare(request(baselineBytes));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    acceptAndActivate(first.value);

    const nextBytes = workbook([
      row({ fcnoinv: "INV-A", fdtgl: "02-Sep-26", fdjt: "11-Sep-26", fnthrg: 0, fnsaldo: 0 }),
      row({ fcnoinv: "INV-B", fnthrg: 10, fnsaldo: 10 }),
    ]);
    const next = await prepare(request(nextBytes, {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    }));

    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.value.classification).toBe("NEWER_SNAPSHOT");
    expect(next.value.reconciliationSummary.findingCount).toBe(7);
    expect(new Set(next.value.reconciliationFindings.map((finding) => finding.type)))
      .toEqual(new Set([
        "FINANCIAL_CHANGED", "INVOICE_DATE_CHANGED", "DUE_DATE_CHANGED",
        "NO_LONGER_OUTSTANDING", "OUTSTANDING_REOPENED", "MISSING_FROM_IMPORT",
      ]));
    expect(new Set(database.prepare("SELECT finding_type FROM reconciliation_results").all().map((row) => row.finding_type)))
      .toEqual(new Set([
        "FINANCIAL_CHANGED", "INVOICE_DATE_CHANGED", "DUE_DATE_CHANGED",
        "NO_LONGER_OUTSTANDING", "OUTSTANDING_REOPENED", "MISSING_FROM_IMPORT",
      ]));
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: first.value.preparedSnapshotId, revision: 1 });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(next.value.preparedSnapshotId))
      .toEqual({ status: "PREPARED" });
  });

  it("persists same-date changed content as a revised PREPARED version requiring confirmation", async () => {
    const first = await prepare(request(workbook([row()])));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    acceptAndActivate(first.value);

    const revised = await prepare(request(workbook([row({ fnthrg: 80, fnsaldo: 80 })]), {
      declaredExportRange: undefined,
    }));
    expect(revised.ok).toBe(true);
    if (!revised.ok) return;
    expect(revised.value).toMatchObject({
      classification: "REVISED_SAME_DATE",
      candidateStatus: "PREPARED",
      preparedVersion: 2,
      revisedSnapshotConfirmationRequired: true,
      exportRangeConfirmationRequired: true,
    });
    expect(database.prepare("SELECT status, revised_from_snapshot_id FROM erp_snapshots WHERE id = ?").get(revised.value.preparedSnapshotId))
      .toEqual({ status: "PREPARED", revised_from_snapshot_id: first.value.preparedSnapshotId });
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: first.value.preparedSnapshotId, revision: 1 });
  });

  it("rolls back every candidate row and finding when a row insert fails", async () => {
    let rowInsertCount = 0;
    hooks.beforeRun = (sql) => {
      if (sql.includes("INSERT INTO snapshot_invoices") && ++rowInsertCount === 2) {
        throw new Error("forced row persistence failure");
      }
    };
    const result = await prepare(request(workbook([
      row({ fcnoinv: "INV-1" }),
      row({ fcnoinv: "INV-2" }),
    ])));

    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM snapshot_invoices")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM reconciliation_results")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM ar_customers")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM invoice_identities")).toBe(0);
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "FAILED" });
  });

  it("detects a baseline revision change immediately before persistence", async () => {
    const first = await prepare(request(workbook([row()])));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    acceptAndActivate(first.value);
    hooks.beforeTransaction = () => {
      database.prepare("UPDATE active_snapshot_state SET revision = revision + 1 WHERE state_key = 'PRIMARY'").run();
      hooks.beforeTransaction = undefined;
    };

    const stale = await prepare(request(workbook([row({ fnthrg: 90, fnsaldo: 90 })])));
    expect(stale).toMatchObject({ ok: false, error: { code: "STALE_IMPORT_BASELINE" } });
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM import_attempts")).toBe(1);
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 2 });
  });

  it("fails closed if a corrupted active pointer references a PREPARED snapshot", async () => {
    const first = await prepare(request(workbook([row()])));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    database.exec("DROP TRIGGER active_snapshot_state_accepted_insert");
    database.prepare(`
      INSERT INTO active_snapshot_state
        (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', ?, 1, 'user-1')
    `).run(first.value.preparedSnapshotId);

    const result = await prepare(request(workbook([row({ fcnoinv: "INV-OTHER" })])));
    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect(scalar(database, "SELECT count(*) AS count FROM import_attempts")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(1);
  });
});
