import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { authSuccess } from "../../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../../src/auth/authenticated-user-context.js";
import { ROLES } from "../../../src/domain/authorization/policy.js";
import {
  REQUIRED_ERP_COLUMNS,
  createImportCandidate,
  fingerprintValidatedCandidate,
} from "../../../src/domain/import/index.js";
import {
  IMPORT_ACTIVATION_ERROR_CODES,
  SqlImportActivationRepository,
  SqlImportPreparationRepository,
  createConfirmAndActivatePreparedImport,
  createPrepareErpImport,
} from "../../../src/import/application/index.js";
import { createWebCryptoSha256Hasher } from "../../../src/import/web-crypto-sha256.js";
import { applyMigrations } from "../../persistence/migration-test-utils.js";

const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];
const FIXED_TIME = "2026-09-30T03:00:00.000Z";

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

function scalar(database, sql, ...parameters) {
  return database.prepare(sql).get(...parameters).count;
}

let database;
let hooks;
let prepare;
let activate;
let preparationRepository;
let actor;
let sequence;

function authenticated(role = ROLES.AR_SUPERVISOR, userId = "user-1") {
  return authSuccess(createAuthenticatedUserContext({
    userId,
    role,
    externalProvider: "oidc",
    externalSubject: `subject-${userId}`,
  }));
}

function preparationRequest(bytes, overrides = {}) {
  const snapshotDate = overrides.snapshotDate ?? "2026-09-17";
  return {
    authentication: authSuccess(actor),
    filename: "synthetic.xlsx",
    workbookBytes: bytes,
    snapshotDate,
    declaredExportRange: {
      startDate: "2025-05-01",
      endDate: snapshotDate,
      verified: true,
    },
    ...overrides,
  };
}

function activationRequest(preview, overrides = {}) {
  return {
    authentication: authSuccess(actor),
    importAttemptId: preview.importAttemptId,
    preparedSnapshotId: preview.preparedSnapshotId,
    revisedSnapshotConfirmed: false,
    exportRangeConfirmed: false,
    ...overrides,
  };
}

async function prepared(rows = [row()], overrides = {}) {
  const result = await prepare(preparationRequest(workbook(rows), overrides));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

async function acceptedFirst(rows = [row()]) {
  const preview = await prepared(rows);
  const result = await activate(activationRequest(preview));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return { preview, activation: result.value };
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  database.prepare(`
    INSERT INTO users
      (id, auth_provider, auth_subject, display_name, role, is_active)
    VALUES ('user-1', 'oidc', 'subject-user-1', 'Synthetic User', 'AR_SUPERVISOR', 1)
  `).run();
  actor = createAuthenticatedUserContext({
    userId: "user-1",
    role: ROLES.AR_SUPERVISOR,
    externalProvider: "oidc",
    externalSubject: "subject-user-1",
  });
  hooks = {};
  sequence = 0;
  const executor = createExecutor(database, hooks);
  preparationRepository = new SqlImportPreparationRepository(executor);
  prepare = createPrepareErpImport({
    repository: preparationRepository,
    idGenerator: () => `generated-${++sequence}`,
  });
  activate = createConfirmAndActivatePreparedImport({
    repository: new SqlImportActivationRepository(executor),
    clock: { now: () => new Date(FIXED_TIME) },
  });
});

afterEach(() => database.close());

describe("prepared import confirmation and activation", () => {
  it("atomically accepts and activates the first snapshot at revision one", async () => {
    const preview = await prepared([
      row({ fcnoinv: "000/INV-A", fnthrg: 0.1, fnsaldo: 0.1 }),
      row({ fcnoinv: "000/INV-B", fnthrg: 1234567890.12, fnsaldo: 1234567890.12 }),
    ]);
    const result = await activate(activationRequest(preview));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      classification: "FIRST_SNAPSHOT",
      snapshotStatus: "ACCEPTED",
      attemptStatus: "ACCEPTED",
      activeSnapshotId: preview.preparedSnapshotId,
      activeRevision: 1,
      fingerprintVerified: true,
    });
    expect(database.prepare("SELECT status, accepted_at, activated_at FROM erp_snapshots").get())
      .toEqual({ status: "ACCEPTED", accepted_at: FIXED_TIME, activated_at: FIXED_TIME });
    expect(database.prepare("SELECT active_snapshot_id, revision, updated_by_user_id FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: preview.preparedSnapshotId, revision: 1, updated_by_user_id: "user-1" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "ACCEPTED" });
    expect(database.prepare("SELECT event_type FROM audit_events").all())
      .toEqual([{ event_type: "IMPORT_ACCEPTED" }]);

    const baseline = await preparationRepository.loadBaseline();
    const candidate = createImportCandidate({
      snapshotDate: baseline.acceptedSnapshot.snapshotDate,
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: baseline.acceptedSnapshot.rows,
    });
    expect(candidate.ok).toBe(true);
    if (candidate.ok) {
      const fingerprint = await fingerprintValidatedCandidate(
        candidate.value,
        createWebCryptoSha256Hasher(),
      );
      expect(fingerprint.ok).toBe(true);
      if (fingerprint.ok) expect(fingerprint.value).toEqual(result.value.fingerprint);
    }
  });

  it("requires durable export-range acknowledgement before activation", async () => {
    const preview = await prepared([row()], { declaredExportRange: undefined });
    const missing = await activate(activationRequest(preview));

    expect(missing).toMatchObject({
      ok: false,
      error: { code: IMPORT_ACTIVATION_ERROR_CODES.EXPORT_RANGE_CONFIRMATION_REQUIRED },
    });
    expect(database.prepare("SELECT status, export_range_confirmed_at FROM import_attempts").get())
      .toEqual({ status: "PREPARED", export_range_confirmed_at: null });

    const confirmed = await activate(activationRequest(preview, { exportRangeConfirmed: true }));
    expect(confirmed.ok).toBe(true);
    expect(database.prepare(`
      SELECT status, export_range_confirmed_at, export_range_confirmed_by_user_id
      FROM import_attempts
    `).get()).toEqual({
      status: "ACCEPTED",
      export_range_confirmed_at: FIXED_TIME,
      export_range_confirmed_by_user_id: "user-1",
    });
  });

  it("activates a newer snapshot, preserves prior history, reconciliation, contacts, and follow-up", async () => {
    const first = await acceptedFirst([row({ fnthrg: 100, fnsaldo: 100 })]);
    const customer = database.prepare("SELECT id FROM ar_customers WHERE fckdcust = '0007-A'").get();
    const identity = database.prepare("SELECT id FROM invoice_identities WHERE fcnoinv = '00/INV-001'").get();
    const oldInvoice = database.prepare("SELECT id FROM snapshot_invoices WHERE snapshot_id = ?").get(first.activation.snapshotId);
    database.prepare(`
      INSERT INTO collection_contact_versions
        (id, customer_id, version, phone_e164, is_active, created_by_user_id)
      VALUES ('contact-1', ?, 1, '+62000000000', 1, 'user-1')
    `).run(customer.id);
    database.prepare(`
      INSERT INTO follow_up_activities
        (id, performed_by_user_id, customer_id, activity_at, snapshot_id, contact_version_id)
      VALUES ('follow-up-1', 'user-1', ?, '2026-09-17T02:00:00.000Z', ?, 'contact-1')
    `).run(customer.id, first.activation.snapshotId);
    database.prepare(`
      INSERT INTO follow_up_invoice_results
        (id, activity_id, invoice_identity_id, snapshot_invoice_id, outcome)
      VALUES ('result-1', 'follow-up-1', ?, ?, 'NO_RESPONSE')
    `).run(identity.id, oldInvoice.id);

    const next = await prepared([row({ fnthrg: 80, fnsaldo: 80 })], {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    });
    const findingCount = scalar(database, "SELECT count(*) AS count FROM reconciliation_results WHERE to_snapshot_id = ?", next.preparedSnapshotId);
    const activated = await activate(activationRequest(next));

    expect(activated.ok).toBe(true);
    if (!activated.ok) return;
    expect(activated.value).toMatchObject({ classification: "NEWER_SNAPSHOT", activeRevision: 2 });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(first.activation.snapshotId))
      .toEqual({ status: "ACCEPTED" });
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: next.preparedSnapshotId, revision: 2 });
    expect(scalar(database, "SELECT count(*) AS count FROM reconciliation_results WHERE to_snapshot_id = ?", next.preparedSnapshotId))
      .toBe(findingCount);
    expect(scalar(database, "SELECT count(*) AS count FROM collection_contact_versions")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM follow_up_activities")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM follow_up_invoice_results")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM users")).toBe(1);
    expect(scalar(database, "SELECT count(*) AS count FROM auth_sessions")).toBe(0);
  });

  it.each([
    [ROLES.AR_ADMIN, "admin-user"],
    [ROLES.AR_SUPERVISOR, "supervisor-user"],
  ])("authorizes revised confirmation centrally for %s", async (role, userId) => {
    await acceptedFirst();
    database.prepare(`
      INSERT INTO users (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES (?, 'oidc', ?, 'Confirming User', ?, 1)
    `).run(userId, `subject-${userId}`, role);
    const revised = await prepared([row({ fnthrg: 90, fnsaldo: 90 })]);
    const confirmationAuth = authenticated(role, userId);

    const missing = await activate(activationRequest(revised, {
      authentication: confirmationAuth,
      revisedSnapshotConfirmed: false,
    }));
    expect(missing).toMatchObject({ ok: false, error: { code: "REVISED_CONFIRMATION_REQUIRED" } });

    const accepted = await activate(activationRequest(revised, {
      authentication: confirmationAuth,
      revisedSnapshotConfirmed: true,
    }));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.value).toMatchObject({
      classification: "REVISED_SAME_DATE",
      version: 2,
      activeRevision: 2,
      revisedSnapshotConfirmed: true,
    });
    expect(database.prepare("SELECT event_type FROM audit_events ORDER BY rowid").all())
      .toEqual([
        { event_type: "IMPORT_ACCEPTED" },
        { event_type: "REVISED_SNAPSHOT_CONFIRMED" },
        { event_type: "IMPORT_ACCEPTED" },
      ]);
    expect(database.prepare("SELECT status FROM erp_snapshots ORDER BY version").all())
      .toEqual([{ status: "ACCEPTED" }, { status: "ACCEPTED" }]);
  });

  it("rejects a forged authentication context before loading or mutating", async () => {
    const preview = await prepared();
    const forged = { ...actor };
    const result = await activate(activationRequest(preview, { authentication: authSuccess(forged) }));

    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(scalar(database, "SELECT count(*) AS count FROM active_snapshot_state")).toBe(0);
  });

  it("prevents durable prepared financial rows from being mutated before activation", async () => {
    const preview = await prepared();
    expect(() => database.prepare(`
      UPDATE snapshot_invoices SET fnthrg = '99', fnsaldo = '99'
      WHERE snapshot_id = ?
    `).run(preview.preparedSnapshotId)).toThrow(/immutable/i);

    const result = await activate(activationRequest(preview));
    expect(result.ok).toBe(true);
    expect(database.prepare("SELECT fnthrg, fnsaldo FROM snapshot_invoices").get())
      .toEqual({ fnthrg: "100", fnsaldo: "100" });
  });

  it("allows exactly one of two candidates prepared against the same baseline", async () => {
    await acceptedFirst();
    const candidateA = await prepared([row({ fcnoinv: "INV-A", fnthrg: 40, fnsaldo: 40 })], {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    });
    const candidateB = await prepared([row({ fcnoinv: "INV-B", fnthrg: 30, fnsaldo: 30 })], {
      snapshotDate: "2026-09-19",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-19", verified: true },
    });

    const winner = await activate(activationRequest(candidateA));
    const stale = await activate(activationRequest(candidateB));

    expect(winner.ok).toBe(true);
    expect(stale).toMatchObject({ ok: false, error: { code: "STALE_IMPORT_BASELINE" } });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(candidateB.preparedSnapshotId))
      .toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts WHERE id = ?").get(candidateB.importAttemptId))
      .toEqual({ status: "PREPARED" });
  });

  it("protects the first-snapshot race when two candidates were prepared with no active row", async () => {
    const candidateA = await prepared([row({ fcnoinv: "FIRST-A" })]);
    const candidateB = await prepared([row({ fcnoinv: "FIRST-B" })], {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    });

    const winner = await activate(activationRequest(candidateA));
    const stale = await activate(activationRequest(candidateB));

    expect(winner.ok).toBe(true);
    expect(stale).toMatchObject({ ok: false, error: { code: "STALE_IMPORT_BASELINE" } });
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: candidateA.preparedSnapshotId, revision: 1 });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(candidateB.preparedSnapshotId))
      .toEqual({ status: "PREPARED" });
  });

  it("is replay-safe for the same prepared candidate", async () => {
    const preview = await prepared();
    const first = await activate(activationRequest(preview));
    const replay = await activate(activationRequest(preview));

    expect(first.ok).toBe(true);
    expect(replay).toMatchObject({ ok: false, error: { code: "PREPARED_IMPORT_ALREADY_FINALIZED" } });
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 1 });
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(1);
  });

  it("allows exactly one winner for two simultaneous confirmations of the same candidate", async () => {
    const preview = await prepared();
    const request = activationRequest(preview);

    const results = await Promise.all([activate(request), activate(request)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 1 });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "ACCEPTED" });
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(1);
  });

  it("never turns an idempotent NO_OP attempt into another accepted snapshot", async () => {
    const first = await acceptedFirst();
    const noOp = await prepare(preparationRequest(workbook([row()])));
    expect(noOp.ok).toBe(true);
    if (!noOp.ok) return;
    expect(noOp.value.candidateStatus).toBe("IDEMPOTENT_NO_OP");

    const result = await activate({
      authentication: authSuccess(actor),
      importAttemptId: noOp.value.importAttemptId,
      preparedSnapshotId: "nonexistent-prepared-snapshot",
      revisedSnapshotConfirmed: false,
      exportRangeConfirmed: false,
    });
    expect(result).toMatchObject({ ok: false, error: { code: "PREPARED_IMPORT_NOT_FOUND" } });
    expect(database.prepare("SELECT active_snapshot_id, revision FROM active_snapshot_state").get())
      .toEqual({ active_snapshot_id: first.activation.snapshotId, revision: 1 });
    expect(scalar(database, "SELECT count(*) AS count FROM erp_snapshots")).toBe(1);
  });

  it("prevents prepared reconciliation evidence from being deleted", async () => {
    await acceptedFirst();
    const next = await prepared([row({ fnthrg: 80, fnsaldo: 80 })], {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    });
    expect(scalar(database, "SELECT count(*) AS count FROM reconciliation_results WHERE to_snapshot_id = ?", next.preparedSnapshotId))
      .toBeGreaterThan(0);
    expect(() => database.prepare("DELETE FROM reconciliation_results WHERE to_snapshot_id = ?")
      .run(next.preparedSnapshotId)).toThrow(/cannot be deleted/i);

    const result = await activate(activationRequest(next));
    expect(result.ok).toBe(true);
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(next.preparedSnapshotId))
      .toEqual({ status: "ACCEPTED" });
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 2 });
  });
});

describe("atomic activation rollback", () => {
  it("rolls back accepted status when existing-baseline CAS matches zero rows", async () => {
    await acceptedFirst();
    const next = await prepared([row({ fnthrg: 60, fnsaldo: 60 })], {
      snapshotDate: "2026-09-18",
      declaredExportRange: { startDate: "2025-05-01", endDate: "2026-09-18", verified: true },
    });
    hooks.beforeRun = (sql) => {
      if (sql.includes("UPDATE active_snapshot_state") && sql.includes("SET active_snapshot_id")) {
        database.prepare(`
          UPDATE active_snapshot_state
          SET revision = revision + 1
          WHERE state_key = 'PRIMARY'
        `).run();
        hooks.beforeRun = undefined;
      }
    };

    const result = await activate(activationRequest(next));

    expect(result).toMatchObject({ ok: false, error: { code: "ACTIVATION_CONFLICT" } });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(next.preparedSnapshotId))
      .toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts WHERE id = ?").get(next.importAttemptId))
      .toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: 1 });
  });

  it("rolls back snapshot acceptance when pointer mutation fails", async () => {
    const preview = await prepared();
    hooks.beforeRun = (sql) => {
      if (sql.includes("INSERT INTO active_snapshot_state")) throw new Error("forced pointer failure");
    };
    const result = await activate(activationRequest(preview));

    expect(result).toMatchObject({ ok: false, error: { code: "ACTIVATION_PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "PREPARED" });
    expect(scalar(database, "SELECT count(*) AS count FROM active_snapshot_state")).toBe(0);
  });

  it("rolls back pointer and snapshot when attempt finalization fails", async () => {
    const preview = await prepared();
    hooks.beforeRun = (sql) => {
      if (sql.includes("UPDATE import_attempts") && sql.includes("SET status = 'ACCEPTED'")) {
        throw new Error("forced attempt finalization failure");
      }
    };
    const result = await activate(activationRequest(preview));

    expect(result).toMatchObject({ ok: false, error: { code: "ACTIVATION_PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "PREPARED" });
    expect(scalar(database, "SELECT count(*) AS count FROM active_snapshot_state")).toBe(0);
  });

  it("rolls back all activation state when IMPORT_ACCEPTED audit fails", async () => {
    const preview = await prepared();
    hooks.beforeRun = (sql, parameters) => {
      if (sql.includes("INSERT INTO audit_events") && parameters[1] === "IMPORT_ACCEPTED") {
        throw new Error("forced accepted audit failure");
      }
    };
    const result = await activate(activationRequest(preview));

    expect(result).toMatchObject({ ok: false, error: { code: "ACTIVATION_PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM erp_snapshots").get()).toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts").get()).toEqual({ status: "PREPARED" });
    expect(scalar(database, "SELECT count(*) AS count FROM active_snapshot_state")).toBe(0);
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(0);
  });

  it("rolls back a revised activation when revised-confirmation audit fails", async () => {
    await acceptedFirst();
    const revised = await prepared([row({ fnthrg: 70, fnsaldo: 70 })]);
    const beforeRevision = database.prepare("SELECT revision FROM active_snapshot_state").get().revision;
    const beforeAuditCount = scalar(database, "SELECT count(*) AS count FROM audit_events");
    hooks.beforeRun = (sql, parameters) => {
      if (sql.includes("INSERT INTO audit_events") && parameters[1] === "REVISED_SNAPSHOT_CONFIRMED") {
        throw new Error("forced revised audit failure");
      }
    };
    const result = await activate(activationRequest(revised, { revisedSnapshotConfirmed: true }));

    expect(result).toMatchObject({ ok: false, error: { code: "ACTIVATION_PERSISTENCE_FAILED" } });
    expect(database.prepare("SELECT status FROM erp_snapshots WHERE id = ?").get(revised.preparedSnapshotId))
      .toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT status FROM import_attempts WHERE id = ?").get(revised.importAttemptId))
      .toEqual({ status: "PREPARED" });
    expect(database.prepare("SELECT revision FROM active_snapshot_state").get()).toEqual({ revision: beforeRevision });
    expect(scalar(database, "SELECT count(*) AS count FROM audit_events")).toBe(beforeAuditCount);
  });
});
