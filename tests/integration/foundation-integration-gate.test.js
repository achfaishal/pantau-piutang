import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AUDIT_ENTITY_TYPES,
  AUDIT_ERROR_CODES,
  AUDIT_EVENT_TYPES,
  SqlAuditRepository,
  createAuditService,
} from "../../src/audit/index.js";
import {
  AUTH_ERROR_CODES,
  SqlAuthRepository,
  createAuthenticationService,
} from "../../src/auth/index.js";
import {
  AUTHORIZATION_ERROR_CODES,
  requireCapability,
} from "../../src/authorization/index.js";
import {
  CAPABILITIES,
  ROLES,
} from "../../src/domain/authorization/policy.js";
import { parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import {
  createCustomerId,
  createInvoiceId,
} from "../../src/domain/shared/identifiers.js";
import {
  LEGACY_TABLES,
  V2_TABLES,
  applyMigrations,
  insertAttempt,
  insertCustomer,
  insertInvoiceIdentity,
  insertSnapshot,
  insertSnapshotInvoice,
  migrationFiles,
} from "../persistence/migration-test-utils.js";

const BASE_TIME = "2026-09-26T08:00:00.000Z";
const PROVIDER = "synthetic-gate-oidc";

let database;
let authenticationService;
let auditRepository;
let auditService;

function authExecutor() {
  return {
    async first(sql, parameters) {
      return database.prepare(sql).get(...parameters) ?? null;
    },
    async run(sql, parameters) {
      const result = database.prepare(sql).run(...parameters);
      return { changes: Number(result.changes) };
    },
  };
}

function auditExecutor() {
  return {
    async all(sql, parameters) {
      return database.prepare(sql).all(...parameters);
    },
    async run(sql, parameters) {
      const result = database.prepare(sql).run(...parameters);
      return { changes: Number(result.changes) };
    },
  };
}

function insertInternalUser({
  id,
  subject,
  role,
  active = 1,
}) {
  database.prepare(`
    INSERT INTO users
      (id, auth_provider, auth_subject, display_name, role, is_active)
    VALUES (?, ?, ?, 'Synthetic Gate User', ?, ?)
  `).run(id, PROVIDER, subject, role, active);
}

function providerFor(subject) {
  return {
    providerId: PROVIDER,
    async verify() {
      return { provider: PROVIDER, subject };
    },
  };
}

async function authenticateThroughOpaqueSession(subject) {
  const started = await authenticationService.startSessionFromExternalCredential(
    providerFor(subject),
    { clientRole: ROLES.AR_SUPERVISOR },
  );
  expect(started.ok).toBe(true);
  const authenticated = await authenticationService.authenticateSession(
    started.value.session.rawToken,
  );
  expect(authenticated.ok).toBe(true);
  return authenticated;
}

function prepareAcceptedSnapshotPair() {
  insertAttempt(database, {
    id: "attempt-current",
    userId: "user-supervisor-gate",
    snapshotDate: "2026-09-25",
  });
  insertSnapshot(database, {
    id: "snapshot-current",
    attemptId: "attempt-current",
    userId: "user-supervisor-gate",
    snapshotDate: "2026-09-25",
    version: 1,
    status: "ACCEPTED",
  });
  insertAttempt(database, {
    id: "attempt-next",
    userId: "user-supervisor-gate",
    snapshotDate: "2026-09-26",
  });
  insertSnapshot(database, {
    id: "snapshot-next",
    attemptId: "attempt-next",
    userId: "user-supervisor-gate",
    snapshotDate: "2026-09-26",
    version: 1,
    status: "ACCEPTED",
  });
  database.prepare(`
    INSERT INTO active_snapshot_state
      (state_key, active_snapshot_id, revision, updated_by_user_id)
    VALUES ('PRIMARY', 'snapshot-current', 1, 'user-supervisor-gate')
  `).run();
}

async function syntheticActivationWithAudit({ actor, eventId }) {
  const transactionAuditService = createAuditService({
    repository: auditRepository,
    clock: { now: () => new Date(BASE_TIME) },
    cryptoApi: { randomUUID: () => eventId },
  });

  database.exec("BEGIN");
  try {
    const activation = database.prepare(`
      UPDATE active_snapshot_state
      SET active_snapshot_id = 'snapshot-next',
          revision = revision + 1,
          updated_by_user_id = 'user-supervisor-gate'
      WHERE state_key = 'PRIMARY'
        AND active_snapshot_id = 'snapshot-current'
        AND revision = 1
    `).run();
    if (activation.changes !== 1) throw new Error("Synthetic activation lost CAS.");

    const audit = await transactionAuditService.recordAuditEvent({
      actor,
      eventType: AUDIT_EVENT_TYPES.REVISED_SNAPSHOT_CONFIRMED,
      entityType: AUDIT_ENTITY_TYPES.ERP_SNAPSHOT,
      entityId: "snapshot-next",
      correlationId: "gate-activation",
      context: {
        previousSnapshotId: "snapshot-current",
        activatedSnapshotId: "snapshot-next",
      },
    });
    if (!audit.ok) throw new Error(audit.error.code);

    database.exec("COMMIT");
    return { ok: true, auditId: audit.value.id };
  } catch (error) {
    database.exec("ROLLBACK");
    return { ok: false, error };
  }
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  authenticationService = createAuthenticationService({
    repository: new SqlAuthRepository(authExecutor()),
    clock: { now: () => new Date(BASE_TIME) },
  });
  auditRepository = new SqlAuditRepository(auditExecutor());
  auditService = createAuditService({
    repository: auditRepository,
    clock: { now: () => new Date(BASE_TIME) },
  });
  insertInternalUser({
    id: "user-admin-gate",
    subject: "subject-admin-gate",
    role: ROLES.AR_ADMIN,
  });
  insertInternalUser({
    id: "user-supervisor-gate",
    subject: "subject-supervisor-gate",
    role: ROLES.AR_SUPERVISOR,
  });
});

afterEach(() => {
  database.close();
});

describe("foundation migration bootstrap gate", () => {
  it("applies the ordered additive chain to an empty database and preserves legacy plus v2 tables", () => {
    const files = migrationFiles();
    expect(files.map((file) => basename(file))).toEqual([
      "0000_tidy_stark_industries.sql",
      "0001_persistence_v2.sql",
      "0002_auth_sessions.sql",
      "0003_reconciliation_invoice_date.sql",
      "0004_import_preparation_metadata.sql",
      "0005_snapshot_activation_evidence.sql",
      "0006_follow_up_business_date.sql",
      "0007_d1_atomic_write_guards.sql",
      "0008_chunked_import_staging.sql",
    ]);
    for (const file of files.slice(0, 3)) {
      expect(readFileSync(file, "utf8")).not.toMatch(/\b(?:DROP|TRUNCATE)\b/i);
    }
    const reconciliationMigration = readFileSync(files[3], "utf8");
    expect(reconciliationMigration.match(/\bDROP\s+TABLE\b/gi)).toHaveLength(1);
    expect(reconciliationMigration).toMatch(/DROP TABLE `reconciliation_results`/);
    expect(reconciliationMigration).not.toMatch(/\bTRUNCATE\b/i);

    const names = database.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `).all().map((row) => row.name);
    for (const table of [...LEGACY_TABLES, ...V2_TABLES]) {
      expect(names).toContain(table);
    }
    expect(() => database.prepare(`
      INSERT INTO users (id, display_name, role, is_active)
      VALUES ('invalid-role', 'Invalid Role', 'UNAPPROVED_ROLE', 1)
    `).run()).toThrow();
  });
});

describe("authentication, authorization, and audit composition gate", () => {
  it("uses opaque sessions and persisted roles for the required AUTH-01 allow/deny decisions", async () => {
    const admin = await authenticateThroughOpaqueSession("subject-admin-gate");
    const supervisor = await authenticateThroughOpaqueSession("subject-supervisor-gate");

    expect(requireCapability(admin, CAPABILITIES.ERP_UPLOAD).ok).toBe(true);
    expect(requireCapability(admin, CAPABILITIES.CONTACT_EDIT).ok).toBe(false);
    expect(requireCapability(supervisor, CAPABILITIES.CONTACT_EDIT).ok).toBe(true);
    expect(requireCapability(admin, CAPABILITIES.USER_ROLE_MANAGE).ok).toBe(false);
    expect(requireCapability(supervisor, CAPABILITIES.USER_ROLE_MANAGE).ok).toBe(true);
  });

  it("fails closed for missing/inactive sessions, forged contexts, and unknown capabilities", async () => {
    const missing = await authenticationService.authenticateSession(null);
    expect(missing.ok).toBe(false);
    expect(missing.error.code).toBe(AUTH_ERROR_CODES.MISSING_SESSION);
    expect(requireCapability(missing, CAPABILITIES.ERP_UPLOAD).error.code)
      .toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);

    const started = await authenticationService.startSessionFromExternalCredential(
      providerFor("subject-admin-gate"),
      "verified-credential",
    );
    expect(started.ok).toBe(true);
    database.prepare("UPDATE users SET is_active = 0 WHERE id = 'user-admin-gate'").run();
    const inactive = await authenticationService.authenticateSession(started.value.session.rawToken);
    expect(inactive.ok).toBe(false);
    expect(inactive.error.code).toBe(AUTH_ERROR_CODES.USER_INACTIVE);

    const forgedAuthentication = {
      ok: true,
      value: {
        userId: "user-supervisor-gate",
        role: ROLES.AR_SUPERVISOR,
        externalProvider: PROVIDER,
        externalSubject: "subject-supervisor-gate",
      },
    };
    expect(requireCapability(forgedAuthentication, CAPABILITIES.CONTACT_EDIT).error.code)
      .toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);
    const forgedAudit = await auditService.recordAuditEvent({
      actor: forgedAuthentication.value,
      eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
    });
    expect(forgedAudit.ok).toBe(false);
    expect(forgedAudit.error.code).toBe(AUDIT_ERROR_CODES.INVALID_ACTOR);

    const supervisor = await authenticateThroughOpaqueSession("subject-supervisor-gate");
    expect(requireCapability(supervisor, "UNKNOWN_CAPABILITY").error.code)
      .toBe(AUTHORIZATION_ERROR_CODES.FORBIDDEN);
  });

  it("composes authenticate → authorize → business audit for both approved roles", async () => {
    const admin = await authenticateThroughOpaqueSession("subject-admin-gate");
    const supervisor = await authenticateThroughOpaqueSession("subject-supervisor-gate");
    const cases = [
      {
        authentication: admin,
        capability: CAPABILITIES.ERP_UPLOAD,
        eventType: AUDIT_EVENT_TYPES.IMPORT_ACCEPTED,
        expectedUserId: "user-admin-gate",
      },
      {
        authentication: supervisor,
        capability: CAPABILITIES.CONTACT_EDIT,
        eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
        expectedUserId: "user-supervisor-gate",
      },
    ];

    for (const entry of cases) {
      const authorization = requireCapability(entry.authentication, entry.capability);
      expect(authorization.ok).toBe(true);
      const audit = await auditService.recordAuditEvent({
        actor: entry.authentication.value,
        actorUserId: "client-forged-user",
        actorRole: ROLES.AR_SUPERVISOR,
        eventType: entry.eventType,
      });
      expect(audit.ok).toBe(true);
      expect(audit.value.actorUserId).toBe(entry.expectedUserId);
    }

    expect(database.prepare(`
      SELECT actor_user_id, actor_role FROM audit_events ORDER BY actor_user_id
    `).all()).toEqual([
      { actor_user_id: "user-admin-gate", actor_role: ROLES.AR_ADMIN },
      { actor_user_id: "user-supervisor-gate", actor_role: ROLES.AR_SUPERVISOR },
    ]);
  });
});

describe("canonical domain-to-persistence integrity gate", () => {
  it("round-trips all representative DateOnly fields without timezone conversion", () => {
    const rawDates = {
      snapshotDate: "2026-09-26",
      invoiceDate: "2026-09-01",
      dueDate: "2026-10-15",
      promiseDate: "2026-10-20",
      nextFollowUpDate: "2026-10-20",
    };
    const dates = Object.fromEntries(Object.entries(rawDates).map(([key, raw]) => {
      const parsed = parseDateOnly(raw);
      expect(parsed.ok).toBe(true);
      return [key, parsed.value];
    }));

    insertCustomer(database, "customer-date-gate", "CUST-DATE");
    insertAttempt(database, {
      id: "attempt-date-gate",
      userId: "user-admin-gate",
      snapshotDate: dates.snapshotDate,
    });
    insertSnapshot(database, {
      id: "snapshot-date-gate",
      attemptId: "attempt-date-gate",
      userId: "user-admin-gate",
      snapshotDate: dates.snapshotDate,
    });
    insertInvoiceIdentity(database, {
      id: "invoice-date-gate",
      fcnoinv: "INV-DATE-GATE",
      fckdcust: "CUST-DATE",
    });
    database.prepare(`
      INSERT INTO snapshot_invoices
        (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust,
         fdtgl, fdjt, fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row)
      VALUES
        ('snapshot-invoice-date-gate', 'snapshot-date-gate', 'invoice-date-gate',
         'INV-DATE-GATE', 'CUST-DATE', ?, ?, '1', '0', '0', '0', '0', '1', 1)
    `).run(dates.invoiceDate, dates.dueDate);
    database.prepare(`
      INSERT INTO follow_up_activities
        (id, performed_by_user_id, customer_id, activity_at, snapshot_id)
      VALUES
        ('follow-up-date-gate', 'user-admin-gate', 'customer-date-gate', ?, 'snapshot-date-gate')
    `).run(BASE_TIME);
    database.prepare(`
      INSERT INTO follow_up_invoice_results
        (id, activity_id, invoice_identity_id, snapshot_invoice_id, outcome,
         promise_date, next_follow_up_date)
      VALUES
        ('follow-up-result-date-gate', 'follow-up-date-gate', 'invoice-date-gate',
         'snapshot-invoice-date-gate', 'PROMISE_TO_PAY', ?, ?)
    `).run(dates.promiseDate, dates.nextFollowUpDate);

    const stored = database.prepare(`
      SELECT attempts.snapshot_date AS snapshotDate,
             invoices.fdtgl AS invoiceDate,
             invoices.fdjt AS dueDate,
             results.promise_date AS promiseDate,
             results.next_follow_up_date AS nextFollowUpDate
      FROM import_attempts attempts
      JOIN erp_snapshots snapshots ON snapshots.import_attempt_id = attempts.id
      JOIN snapshot_invoices invoices ON invoices.snapshot_id = snapshots.id
      JOIN follow_up_invoice_results results ON results.snapshot_invoice_id = invoices.id
      WHERE attempts.id = 'attempt-date-gate'
    `).get();
    expect(stored).toEqual(rawDates);
    for (const value of Object.values(stored)) {
      const reparsed = parseDateOnly(value);
      expect(reparsed.ok).toBe(true);
      expect(reparsed.value).toBe(value);
    }
  });

  it("round-trips ExactDecimal values through canonical SQLite TEXT", () => {
    const rawAmounts = ["0", "0.1", "0.01", "1234567890.12", "-1"];
    insertCustomer(database, "customer-money-gate", "CUST-MONEY");
    insertAttempt(database, {
      id: "attempt-money-gate",
      userId: "user-admin-gate",
    });
    insertSnapshot(database, {
      id: "snapshot-money-gate",
      attemptId: "attempt-money-gate",
      userId: "user-admin-gate",
    });

    rawAmounts.forEach((raw, index) => {
      const amount = parseExactDecimal(raw);
      expect(amount.ok).toBe(true);
      const fcnoinv = `INV-MONEY-${index}`;
      insertInvoiceIdentity(database, {
        id: `invoice-money-${index}`,
        fcnoinv,
        fckdcust: "CUST-MONEY",
      });
      insertSnapshotInvoice(database, {
        id: `snapshot-invoice-money-${index}`,
        snapshotId: "snapshot-money-gate",
        invoiceIdentityId: `invoice-money-${index}`,
        fcnoinv,
        fckdcust: "CUST-MONEY",
        amount: amount.value.toString(),
        sourceRow: index + 1,
      });
    });

    const stored = database.prepare(`
      SELECT fnsaldo, typeof(fnsaldo) AS storage_type
      FROM snapshot_invoices
      WHERE snapshot_id = 'snapshot-money-gate'
      ORDER BY source_row
    `).all();
    expect(stored).toEqual(rawAmounts.map((fnsaldo) => ({
      fnsaldo,
      storage_type: "text",
    })));
    stored.forEach((row, index) => {
      const amount = parseExactDecimal(row.fnsaldo);
      expect(amount.ok).toBe(true);
      expect(amount.value.toString()).toBe(rawAmounts[index]);
    });
  });

  it("preserves leading zeroes, punctuation, and case for customer and invoice identity", () => {
    const customerId = createCustomerId("00-Cust/a");
    const invoiceId = createInvoiceId("00/Inv-A.01");
    expect(customerId.ok).toBe(true);
    expect(invoiceId.ok).toBe(true);

    insertCustomer(database, "customer-identity-gate", customerId.value);
    insertInvoiceIdentity(database, {
      id: "invoice-identity-gate",
      fcnoinv: invoiceId.value,
      fckdcust: customerId.value,
    });

    expect(database.prepare(`
      SELECT customers.fckdcust,
             typeof(customers.fckdcust) AS customer_storage,
             invoices.fcnoinv,
             typeof(invoices.fcnoinv) AS invoice_storage
      FROM ar_customers customers
      JOIN invoice_identities invoices ON invoices.fckdcust = customers.fckdcust
      WHERE customers.id = 'customer-identity-gate'
    `).get()).toEqual({
      fckdcust: "00-Cust/a",
      customer_storage: "text",
      fcnoinv: "00/Inv-A.01",
      invoice_storage: "text",
    });
  });
});

describe("atomic business-state mutation plus audit gate", () => {
  it("commits the synthetic snapshot pointer mutation and audit together, then rejects stale CAS", async () => {
    prepareAcceptedSnapshotPair();
    const supervisor = await authenticateThroughOpaqueSession("subject-supervisor-gate");

    const result = await syntheticActivationWithAudit({
      actor: supervisor.value,
      eventId: "audit-activation-success",
    });
    expect(result.ok).toBe(true);
    expect(database.prepare(`
      SELECT active_snapshot_id, revision FROM active_snapshot_state
    `).get()).toEqual({ active_snapshot_id: "snapshot-next", revision: 2 });
    expect(database.prepare(`
      SELECT id, actor_user_id, event_type, entity_id FROM audit_events
      WHERE id = 'audit-activation-success'
    `).get()).toEqual({
      id: "audit-activation-success",
      actor_user_id: "user-supervisor-gate",
      event_type: AUDIT_EVENT_TYPES.REVISED_SNAPSHOT_CONFIRMED,
      entity_id: "snapshot-next",
    });

    const stale = database.prepare(`
      UPDATE active_snapshot_state
      SET active_snapshot_id = 'snapshot-current', revision = revision + 1
      WHERE state_key = 'PRIMARY'
        AND active_snapshot_id = 'snapshot-current'
        AND revision = 1
    `).run();
    expect(stale.changes).toBe(0);
  });

  it("rolls back the synthetic state mutation when the audit append is forced to fail", async () => {
    prepareAcceptedSnapshotPair();
    const supervisor = await authenticateThroughOpaqueSession("subject-supervisor-gate");
    database.prepare(`
      INSERT INTO audit_events
        (id, event_type, actor_user_id, actor_role, occurred_at, outcome, correlation_id)
      VALUES
        ('audit-forced-collision', 'IMPORT_ACCEPTED', 'user-supervisor-gate',
         'AR_SUPERVISOR', ?, 'RECORDED', 'existing-audit')
    `).run(BASE_TIME);

    const result = await syntheticActivationWithAudit({
      actor: supervisor.value,
      eventId: "audit-forced-collision",
    });
    expect(result.ok).toBe(false);
    expect(result.error.message).toBe(AUDIT_ERROR_CODES.WRITE_FAILED);
    expect(database.prepare(`
      SELECT active_snapshot_id, revision FROM active_snapshot_state
    `).get()).toEqual({ active_snapshot_id: "snapshot-current", revision: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM audit_events").get())
      .toEqual({ count: 1 });
  });
});
