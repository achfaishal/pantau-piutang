import { DatabaseSync } from "node:sqlite";
import { beforeEach, afterEach, describe, expect, it } from "vitest";

import { authSuccess } from "../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import { buildActiveAgingState } from "../../src/aging/index.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { deriveFollowUpSchedule } from "../../src/domain/follow-up/scheduling.js";
import { parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../../src/domain/shared/identifiers.js";
import {
  FOLLOW_UP_OUTCOMES,
  SqlFollowUpHistoryReadRepository,
  SqlFollowUpWriteRepository,
  createCorrectFollowUp,
  createGetFollowUpQueue,
  createRecordFollowUp,
} from "../../src/follow-up/index.js";
import {
  applyMigrations,
  insertAttempt,
  insertCustomer,
  insertInvoiceIdentity,
  insertSnapshot,
  insertSnapshotInvoice,
} from "../persistence/migration-test-utils.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}
const date = (value) => valueOf(parseDateOnly(value));
const amount = (value) => valueOf(parseExactDecimal(value));

function createExecutor(database, hooks = {}) {
  const plain = {
    async first(sql, parameters) { return database.prepare(sql).get(...parameters); },
    async all(sql, parameters) {
      hooks.beforeAll?.(sql, parameters);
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
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = await work(plain);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function scalar(database, table) {
  return database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count;
}

function activeState(invoiceIds = ["INV-A", "INV-B"], options = {}) {
  return valueOf(buildActiveAgingState(Object.freeze({
    snapshotId: "snapshot-1",
    snapshotDate: date("2026-10-02"),
    snapshotVersion: 1,
    activeRevision: 1,
    invoices: Object.freeze(invoiceIds.map((invoiceId, index) => Object.freeze({
      invoiceId: valueOf(createInvoiceId(invoiceId)),
      customerId: valueOf(createCustomerId("CUST-A")),
      invoiceDate: date("2026-09-01"),
      dueDate: date(index === 0 ? "2026-09-15" : "2026-09-20"),
      outstanding: amount(options.outstanding ?? "100"),
    }))),
  }), date(options.freshnessDate ?? "2026-10-02")));
}

describe("pure follow-up scheduling", () => {
  it("derives locked schedules and validates outcome-specific fields", () => {
    const derive = (businessDate, input) => deriveFollowUpSchedule({ ...input, businessDate: date(businessDate) });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE })).toMatchObject({ ok: true, value: { nextFollowUpDate: "2026-10-03" } });
    expect(derive("2026-10-03", { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE })).toMatchObject({ ok: true, value: { nextFollowUpDate: "2026-10-05" } });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.NO_CLEAR_RESPONSE })).toMatchObject({ ok: true, value: { nextFollowUpDate: "2026-10-03" } });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY, promiseDate: "2026-10-10" })).toMatchObject({ ok: true, value: { promiseDate: "2026-10-10", nextFollowUpDate: "2026-10-10" } });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY })).toMatchObject({ ok: false });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID })).toMatchObject({ ok: true, value: { nextFollowUpDate: null } });
    expect(derive("2026-10-02", { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID, nextCheckDate: "2026-10-08" })).toMatchObject({ ok: true, value: { nextFollowUpDate: "2026-10-08" } });
    for (const outcome of [FOLLOW_UP_OUTCOMES.DISPUTE_ISSUE, FOLLOW_UP_OUTCOMES.OTHER]) {
      expect(derive("2026-10-02", { outcome, note: "   ", continuedActionRequired: false })).toMatchObject({ ok: false });
      expect(derive("2026-10-02", { outcome, note: "Needs review", continuedActionRequired: true })).toMatchObject({ ok: false });
      expect(derive("2026-10-02", { outcome, note: "Needs review", continuedActionRequired: true, nextFollowUpDate: "2026-10-06" })).toMatchObject({ ok: true });
    }
  });
});

describe("follow-up recording and correction workflow", () => {
  let database;
  let actor;
  let source;
  let sequence;
  let hooks;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.prepare(`INSERT INTO users (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES ('user-1', 'oidc', 'subject-1', 'Synthetic User', 'AR_ADMIN', 1)`).run();
    insertCustomer(database, "customer-1", "CUST-A");
    insertAttempt(database, { id: "attempt-1", status: "PREPARED", snapshotDate: "2026-10-02" });
    insertSnapshot(database, { id: "snapshot-1", attemptId: "attempt-1", status: "PREPARED", snapshotDate: "2026-10-02" });
    for (const [index, invoiceId] of ["INV-A", "INV-B", "INV-C"].entries()) {
      insertInvoiceIdentity(database, { id: `identity-${index}`, fcnoinv: invoiceId, fckdcust: "CUST-A" });
      insertSnapshotInvoice(database, { id: `snapshot-invoice-${index}`, snapshotId: "snapshot-1", invoiceIdentityId: `identity-${index}`, fcnoinv: invoiceId, fckdcust: "CUST-A", amount: "100", sourceRow: index + 1 });
    }
    database.prepare(`UPDATE erp_snapshots SET status = 'ACCEPTED', accepted_at = '2026-10-02T01:00:00.000Z', activated_at = '2026-10-02T01:00:00.000Z' WHERE id = 'snapshot-1'`).run();
    database.prepare(`UPDATE import_attempts SET status = 'ACCEPTED' WHERE id = 'attempt-1'`).run();
    database.prepare(`INSERT INTO active_snapshot_state (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-1', 1, 'user-1')`).run();
    actor = createAuthenticatedUserContext({ userId: "user-1", role: ROLES.AR_ADMIN, externalProvider: "oidc", externalSubject: "subject-1" });
    source = activeState();
    sequence = 0;
    hooks = {};
  });
  afterEach(() => database.close());

  function workflows() {
    const executor = createExecutor(database, hooks);
    const options = {
      repository: new SqlFollowUpWriteRepository(executor),
      getActiveAgingState: async () => ({ ok: true, value: source }),
      idGenerator: () => `generated-${++sequence}`,
      auditClock: { now: () => new Date("2026-10-02T08:00:00.000Z") },
      auditCryptoApi: { randomUUID: () => `audit-${++sequence}` },
    };
    return { record: createRecordFollowUp(options), correct: createCorrectFollowUp(options), executor };
  }

  function recordInput(overrides = {}) {
    return { authentication: authSuccess(actor), invoiceIds: ["INV-A"], businessDate: "2026-10-02", occurredAt: "2026-10-01T23:59:59.000Z", defaultResult: { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE }, ...overrides };
  }

  it("records one activity with same-result default and per-invoice override atomically", async () => {
    const beforeBalance = database.prepare("SELECT fnsaldo FROM snapshot_invoices WHERE fcnoinv = 'INV-A'").get().fnsaldo;
    const result = await workflows().record(recordInput({
      invoiceIds: ["INV-A", "INV-B"],
      perInvoiceResults: [{ invoiceId: "INV-B", outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY, promiseDate: "2026-10-10" }],
    }));
    expect(result.ok).toBe(true);
    expect(scalar(database, "follow_up_activities")).toBe(1);
    expect(scalar(database, "follow_up_invoice_results")).toBe(2);
    expect(scalar(database, "audit_events")).toBe(1);
    expect(database.prepare("SELECT business_date, activity_at FROM follow_up_activities").get()).toEqual({
      business_date: "2026-10-02",
      activity_at: "2026-10-01T23:59:59.000Z",
    });
    expect(database.prepare("SELECT outcome, next_follow_up_date FROM follow_up_invoice_results ORDER BY invoice_identity_id").all()).toEqual([
      { outcome: "NO_RESPONSE", next_follow_up_date: "2026-10-03" },
      { outcome: "PROMISE_TO_PAY", next_follow_up_date: "2026-10-10" },
    ]);
    expect(database.prepare("SELECT fnsaldo FROM snapshot_invoices WHERE fcnoinv = 'INV-A'").get().fnsaldo).toBe(beforeBalance);
  });

  it("requires trusted authorization and current financial context", async () => {
    const unauthenticated = await workflows().record(recordInput({ authentication: null }));
    source = activeState(["INV-B"]);
    const missing = await workflows().record(recordInput());
    expect(unauthenticated).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(missing).toMatchObject({ ok: false, error: { code: "INVOICE_NOT_CURRENT" } });
    expect(scalar(database, "follow_up_activities")).toBe(0);
  });

  it("rolls back multi-invoice recording when one result insert fails", async () => {
    let resultInsert = 0;
    hooks.beforeRun = (sql) => { if (/INSERT INTO follow_up_invoice_results/.test(sql) && ++resultInsert === 2) throw new Error("forced"); };
    const result = await workflows().record(recordInput({ invoiceIds: ["INV-A", "INV-B"] }));
    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([0, 0, 0]);
  });

  it("rolls back recording when audit append fails", async () => {
    hooks.beforeRun = (sql) => { if (/INSERT INTO audit_events/.test(sql)) throw new Error("forced"); };
    const result = await workflows().record(recordInput());
    expect(result).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([0, 0, 0]);
  });

  it("returns an exact same-Business-Date warning without mutation and allows explicit append-only proceed", async () => {
    const workflow = workflows();
    const first = await workflow.record(recordInput());
    expect(first).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    const before = [scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")];
    const reads = [];
    hooks.beforeAll = (sql, parameters) => reads.push({ sql, parameters });

    const warned = await workflow.record(recordInput({ occurredAt: "2026-10-02T12:00:00.000Z" }));
    expect(warned).toMatchObject({
      ok: true,
      value: {
        status: "RECENT_FOLLOW_UP_WARNING",
        businessDate: "2026-10-02",
        warnedInvoiceIds: ["INV-A"],
        warnings: [{
          code: "RECENT_FOLLOW_UP_WARNING",
          invoiceId: "INV-A",
          effectiveOutcome: "NO_RESPONSE",
          correctionApplied: false,
        }],
      },
    });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual(before);
    const recentRead = reads.find(({ sql }) => /WITH RECURSIVE matching_roots/.test(sql));
    expect(recentRead.parameters).toEqual(["INV-A", "2026-10-02"]);
    expect(recentRead.sql).toMatch(/identity\.fcnoinv IN \(\?\)/);
    expect(recentRead.sql).toMatch(/activity\.business_date = \?/);

    const confirmed = await workflow.record(recordInput({
      occurredAt: "2026-10-02T12:00:00.000Z",
      proceedAfterRecentWarning: true,
    }));
    expect(confirmed).toMatchObject({ ok: true, value: { status: "RECORDED", warnings: [{ invoiceId: "INV-A" }] } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([2, 2, 2]);
    expect(database.prepare("SELECT business_date FROM follow_up_activities ORDER BY id").all()).toEqual([
      { business_date: "2026-10-02" },
      { business_date: "2026-10-02" },
    ]);
  });

  it("does not use an elapsed-hour window or legacy NULL as same-date evidence", async () => {
    const workflow = workflows();
    const first = await workflow.record(recordInput({
      businessDate: "2026-10-01",
      occurredAt: "2026-10-01T23:50:00.000Z",
    }));
    expect(first).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    database.prepare(`
      INSERT INTO follow_up_activities
        (id, performed_by_user_id, customer_id, activity_at, business_date)
      VALUES ('legacy-null', 'user-1', 'customer-1', '2026-10-02T00:00:00.000Z', NULL)
    `).run();
    database.prepare(`
      INSERT INTO follow_up_invoice_results
        (id, activity_id, invoice_identity_id, outcome, next_follow_up_date)
      VALUES ('legacy-result', 'legacy-null', 'identity-0', 'NO_RESPONSE', '2026-10-03')
    `).run();

    const second = await workflow.record(recordInput({
      businessDate: "2026-10-02",
      occurredAt: "2026-10-02T00:10:00.000Z",
    }));
    expect(second).toMatchObject({ ok: true, value: { status: "RECORDED", warnings: [] } });
    expect(scalar(database, "follow_up_activities")).toBe(3);
  });

  it("uses the corrected effective result as warning context without counting correction as communication", async () => {
    const workflow = workflows();
    const recorded = await workflow.record(recordInput());
    const corrected = await workflow.correct({
      authentication: authSuccess(actor),
      targetActivityId: recorded.value.activityId,
      invoiceId: "INV-A",
      businessDate: "2026-10-03",
      occurredAt: "2026-10-03T09:00:00.000Z",
      reason: "Customer clarified payment",
      correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID },
    });
    expect(corrected).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    const warned = await workflow.record(recordInput({ occurredAt: "2026-10-04T01:00:00.000Z" }));
    expect(warned).toMatchObject({
      ok: true,
      value: {
        status: "RECENT_FOLLOW_UP_WARNING",
        warnings: [{
          previousCommunicationActivityId: recorded.value.activityId,
          effectiveActivityId: corrected.value.activityId,
          effectiveOutcome: "CLAIMED_PAID",
          correctionApplied: true,
        }],
      },
    });
    expect(database.prepare("SELECT business_date FROM follow_up_activities WHERE id = ?").get(corrected.value.activityId)).toEqual({ business_date: "2026-10-02" });
  });

  it("keeps legacy correction Business Date NULL", async () => {
    database.prepare(`
      INSERT INTO follow_up_activities
        (id, performed_by_user_id, customer_id, activity_at, business_date)
      VALUES ('legacy-root', 'user-1', 'customer-1', '2026-09-30T08:00:00.000Z', NULL)
    `).run();
    database.prepare(`
      INSERT INTO follow_up_invoice_results
        (id, activity_id, invoice_identity_id, snapshot_invoice_id, outcome, next_follow_up_date)
      VALUES ('legacy-root-result', 'legacy-root', 'identity-0', 'snapshot-invoice-0', 'NO_RESPONSE', '2026-10-01')
    `).run();
    const corrected = await workflows().correct({
      authentication: authSuccess(actor),
      targetActivityId: "legacy-root",
      invoiceId: "INV-A",
      businessDate: "2026-10-03",
      occurredAt: "2026-10-03T09:00:00.000Z",
      reason: "Legacy correction",
      correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID },
    });
    expect(corrected).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    expect(database.prepare("SELECT business_date FROM follow_up_activities WHERE id = ?").get(corrected.value.activityId)).toEqual({ business_date: null });
  });

  it("returns all warned invoices and persists none until a mixed multi-invoice request is confirmed", async () => {
    source = activeState(["INV-A", "INV-B", "INV-C"]);
    const workflow = workflows();
    await workflow.record(recordInput({ invoiceIds: ["INV-A"] }));
    await workflow.record(recordInput({ invoiceIds: ["INV-C"] }));
    const before = [scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")];
    const warned = await workflow.record(recordInput({ invoiceIds: ["INV-A", "INV-B", "INV-C"] }));
    expect(warned).toMatchObject({ ok: true, value: { status: "RECENT_FOLLOW_UP_WARNING", warnedInvoiceIds: ["INV-A", "INV-C"] } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual(before);
    const confirmed = await workflow.record(recordInput({
      invoiceIds: ["INV-A", "INV-B", "INV-C"],
      proceedAfterRecentWarning: true,
    }));
    expect(confirmed).toMatchObject({ ok: true, value: { status: "RECORDED" } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([3, 5, 3]);
  });

  it("rolls back a confirmed same-date write when audit append fails and preserves the prior activity", async () => {
    const workflow = workflows();
    await workflow.record(recordInput());
    hooks.beforeRun = (sql) => { if (/INSERT INTO audit_events/.test(sql)) throw new Error("forced"); };
    const failed = await workflow.record(recordInput({ proceedAfterRecentWarning: true }));
    expect(failed).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([1, 1, 1]);
  });

  it("fails closed when correction lineage contains conflicting Business Dates", async () => {
    const workflow = workflows();
    const recorded = await workflow.record(recordInput());
    const corrected = await workflow.correct({
      authentication: authSuccess(actor), targetActivityId: recorded.value.activityId,
      invoiceId: "INV-A", businessDate: "2026-10-03", occurredAt: "2026-10-03T09:00:00.000Z",
      reason: "First correction", correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID },
    });
    database.prepare("UPDATE follow_up_activities SET business_date = '2026-10-04' WHERE id = ?").run(corrected.value.activityId);
    const rejected = await workflow.correct({
      authentication: authSuccess(actor), targetActivityId: corrected.value.activityId,
      invoiceId: "INV-A", businessDate: "2026-10-05", occurredAt: "2026-10-05T09:00:00.000Z",
      reason: "Second correction", correctedResult: { outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE },
    });
    expect(rejected).toMatchObject({ ok: false, error: { code: "OPERATIONAL_INTEGRITY_ERROR" } });
  });

  it("changes effective queue state through a non-destructive correction", async () => {
    const first = workflows();
    const recorded = await first.record(recordInput());
    expect(recorded.ok).toBe(true);
    const targetActivityId = recorded.value.activityId;
    const corrected = await first.correct({ authentication: authSuccess(actor), targetActivityId, invoiceId: "INV-A", businessDate: "2026-10-02", occurredAt: "2026-10-02T09:00:00.000Z", reason: "Customer clarified payment", correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID } });
    expect(corrected.ok).toBe(true);
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([2, 2, 2]);
    const historyRepository = new SqlFollowUpHistoryReadRepository(first.executor);
    const getQueue = createGetFollowUpQueue({ getActiveAgingState: async () => ({ ok: true, value: source }), historyRepository });
    const queue = await getQueue({ currentBusinessDate: "2026-10-02" });
    expect(queue.ok).toBe(true);
    expect(queue.value.queue.map((row) => row.invoiceId)).toEqual(["INV-B"]);
    expect(queue.value.needsVerificationQueue.map((row) => row.invoiceId)).toEqual(["INV-A"]);
    expect(database.prepare("SELECT supersedes_activity_id, note FROM follow_up_activities WHERE id = ?").get(corrected.value.activityId)).toEqual({ supersedes_activity_id: targetActivityId, note: "Customer clarified payment" });
  });

  it("rolls back correction when its audit append fails", async () => {
    const workflow = workflows();
    const recorded = await workflow.record(recordInput());
    hooks.beforeRun = (sql) => { if (/INSERT INTO audit_events/.test(sql)) throw new Error("forced"); };
    const corrected = await workflow.correct({ authentication: authSuccess(actor), targetActivityId: recorded.value.activityId, invoiceId: "INV-A", businessDate: "2026-10-02", occurredAt: "2026-10-02T09:00:00.000Z", reason: "Correction", correctedResult: { outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID } });
    expect(corrected).toMatchObject({ ok: false, error: { code: "PERSISTENCE_FAILED" } });
    expect([scalar(database, "follow_up_activities"), scalar(database, "follow_up_invoice_results"), scalar(database, "audit_events")]).toEqual([1, 1, 1]);
  });

  it("preserves PTP A while correction makes PTP B effective", async () => {
    const workflow = workflows();
    const recorded = await workflow.record(recordInput({ defaultResult: { outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY, promiseDate: "2026-10-05" } }));
    const corrected = await workflow.correct({ authentication: authSuccess(actor), targetActivityId: recorded.value.activityId, invoiceId: "INV-A", businessDate: "2026-10-02", occurredAt: "2026-10-02T09:00:00.000Z", reason: "Correct promise date", correctedResult: { outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY, promiseDate: "2026-10-08" } });
    expect(corrected.ok).toBe(true);
    expect(database.prepare("SELECT promise_date FROM follow_up_invoice_results ORDER BY promise_date").all()).toEqual([{ promise_date: "2026-10-05" }, { promise_date: "2026-10-08" }]);
  });
});
