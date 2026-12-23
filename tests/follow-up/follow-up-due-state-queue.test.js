import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

import {
  buildActiveAgingState,
  emptyAgingSummary,
} from "../../src/aging/index.js";
import {
  FOLLOW_UP_DUE_REASONS,
  FOLLOW_UP_OPERATIONAL_FLAGS,
  FOLLOW_UP_OPERATIONAL_STATES,
  FOLLOW_UP_OUTCOMES,
  FOLLOW_UP_QUEUE_ERROR_CODES,
  FOLLOW_UP_VERIFICATION_REASONS,
  SqlFollowUpHistoryReadRepository,
  createGetFollowUpQueue,
  resolveEffectiveFollowUpHistory,
} from "../../src/follow-up/index.js";
import { addCalendarDays, parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../../src/domain/shared/identifiers.js";
import {
  applyMigrations,
  insertCustomer,
  insertInvoiceIdentity,
  insertUser,
} from "../persistence/migration-test-utils.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function date(value) {
  return valueOf(parseDateOnly(value));
}

function amount(value) {
  return valueOf(parseExactDecimal(value));
}

function activeAging(rows, options = {}) {
  const snapshotDate = date(options.snapshotDate ?? "2026-09-17");
  const invoices = rows.map((row, index) => Object.freeze({
    invoiceId: valueOf(createInvoiceId(row.invoiceId ?? `INV-${String(index + 1).padStart(4, "0")}`)),
    customerId: valueOf(createCustomerId(row.customerId ?? "CUST-A")),
    invoiceDate: date(row.invoiceDate ?? "2026-01-01"),
    dueDate: row.dueDate === undefined
      ? valueOf(addCalendarDays(snapshotDate, -(row.agingDays ?? 1)))
      : date(row.dueDate),
    outstanding: amount(row.outstanding ?? "1"),
  }));
  return valueOf(buildActiveAgingState(Object.freeze({
    snapshotId: options.snapshotId ?? "snapshot-active",
    snapshotDate,
    snapshotVersion: options.snapshotVersion ?? 2,
    activeRevision: options.activeRevision ?? 7,
    invoices: Object.freeze(invoices),
  }), date(options.freshnessDate ?? options.snapshotDate ?? "2026-09-17")));
}

function history(overrides = {}) {
  const activityId = overrides.activityId ?? "activity-1";
  return Object.freeze({
    resultId: overrides.resultId ?? `result-${activityId}`,
    activityId,
    supersedesActivityId: overrides.supersedesActivityId ?? null,
    invoiceId: valueOf(createInvoiceId(overrides.invoiceId ?? "INV-0001")),
    customerId: valueOf(createCustomerId(overrides.customerId ?? "CUST-A")),
    performedByUserId: overrides.performedByUserId ?? "user-1",
    activityAt: overrides.activityAt ?? "2026-09-15T08:00:00.000Z",
    createdAt: overrides.createdAt ?? "2026-09-15T08:01:00.000Z",
    businessDate: overrides.businessDate === undefined
      ? null
      : overrides.businessDate === null ? null : date(overrides.businessDate),
    outcome: overrides.outcome ?? FOLLOW_UP_OUTCOMES.NO_RESPONSE,
    activityNote: overrides.activityNote ?? null,
    note: overrides.note ?? null,
    promiseDate: overrides.promiseDate === undefined
      ? null
      : overrides.promiseDate === null ? null : date(overrides.promiseDate),
    nextFollowUpDate: overrides.nextFollowUpDate === undefined
      ? date("2026-09-17")
      : overrides.nextFollowUpDate === null ? null : date(overrides.nextFollowUpDate),
  });
}

function harness(rows, records = [], options = {}) {
  const source = activeAging(rows, options);
  const calls = [];
  const getActiveAgingState = async () => Object.freeze({ ok: true, value: source });
  const historyRepository = {
    async loadForInvoiceIds(invoiceIds) {
      calls.push([...invoiceIds]);
      const requested = new Set(invoiceIds);
      return Object.freeze({
        ok: true,
        value: Object.freeze(records.filter((record) => requested.has(record.invoiceId))),
      });
    },
  };
  return {
    source,
    calls,
    getQueue: createGetFollowUpQueue({ getActiveAgingState, historyRepository }),
  };
}

async function queueValue(rows, records = [], options = {}) {
  const setup = harness(rows, records, options);
  const result = await setup.getQueue({ currentBusinessDate: options.currentBusinessDate ?? "2026-09-17" });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return { ...setup, state: result.value };
}

describe("follow-up due-state and queue engine", () => {
  it("makes a never-followed current overdue invoice immediately due", async () => {
    const { state, calls } = await queueValue([{ invoiceId: "INV-NEVER", agingDays: 12 }]);

    expect(state.status).toBe("ACTIVE_SNAPSHOT");
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]).toMatchObject({
      invoiceId: "INV-NEVER",
      dueForFollowUp: true,
      dueReason: FOLLOW_UP_DUE_REASONS.NEVER_FOLLOWED_UP,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.NEVER_FOLLOWED_UP,
      lastFollowUpAt: null,
    });
    expect(calls).toEqual([["INV-NEVER"]]);
  });

  it("distinguishes future, today, and late persisted Next Follow-Up without shifting dates", async () => {
    const records = [
      history({ invoiceId: "INV-FUTURE", activityId: "a-future", nextFollowUpDate: "2026-09-18" }),
      history({ invoiceId: "INV-TODAY", activityId: "a-today", nextFollowUpDate: "2026-09-17" }),
      history({ invoiceId: "INV-LATE", activityId: "a-late", nextFollowUpDate: "2026-09-10" }),
    ];
    const { state } = await queueValue([
      { invoiceId: "INV-FUTURE", agingDays: 10 },
      { invoiceId: "INV-TODAY", agingDays: 10 },
      { invoiceId: "INV-LATE", agingDays: 10 },
    ], records);

    expect(state.queue.map((row) => [row.invoiceId, row.dueReason, row.lateFollowUp])).toEqual([
      ["INV-LATE", FOLLOW_UP_DUE_REASONS.NEXT_FOLLOW_UP_OVERDUE, true],
      ["INV-TODAY", FOLLOW_UP_DUE_REASONS.NEXT_FOLLOW_UP_TODAY, false],
    ]);
    expect(state.queue[0].nextFollowUpDate).toBe("2026-09-10");
    expect(state.notCurrentlyDue).toMatchObject([{
      invoiceId: "INV-FUTURE",
      dueForFollowUp: false,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.SCHEDULED_FUTURE,
      nextFollowUpDate: "2026-09-18",
    }]);
  });

  it("excludes financial Due Today, Not Yet Due, zero balance, and missing historical invoices", async () => {
    const missingHistory = history({
      invoiceId: "INV-MISSING",
      activityId: "a-missing",
      outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      nextFollowUpDate: null,
    });
    const zeroHistory = history({
      invoiceId: "INV-ZERO",
      activityId: "a-zero",
      outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      nextFollowUpDate: null,
    });
    const records = [missingHistory, zeroHistory];
    const { state, calls } = await queueValue([
      { invoiceId: "INV-OVERDUE", agingDays: 1, outstanding: "10" },
      { invoiceId: "INV-DUE-TODAY", agingDays: 0, outstanding: "10" },
      { invoiceId: "INV-FUTURE", agingDays: -1, outstanding: "10" },
      { invoiceId: "INV-ZERO", agingDays: 10, outstanding: "0" },
    ], records);

    expect(state.evaluatedOverdueInvoiceCount).toBe(1);
    expect(state.queue.map((row) => row.invoiceId)).toEqual(["INV-OVERDUE"]);
    expect(state.needsVerificationQueue).toEqual([]);
    expect(state.verificationNotCurrentlyDue).toEqual([]);
    expect(calls).toEqual([["INV-OVERDUE"]]);
    expect(records).toEqual([missingHistory, zeroHistory]);
  });

  it("derives PTP today, passed-outstanding, and future states deterministically", async () => {
    const ptp = (invoiceId, promiseDate, activityId) => history({
      invoiceId,
      activityId,
      outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY,
      promiseDate,
      nextFollowUpDate: promiseDate,
    });
    const { state } = await queueValue([
      { invoiceId: "INV-PTP-TODAY", agingDays: 30 },
      { invoiceId: "INV-PTP-PASSED", agingDays: 30 },
      { invoiceId: "INV-PTP-FUTURE", agingDays: 30 },
    ], [
      ptp("INV-PTP-TODAY", "2026-09-17", "a-ptp-today"),
      ptp("INV-PTP-PASSED", "2026-09-16", "a-ptp-passed"),
      ptp("INV-PTP-FUTURE", "2026-09-18", "a-ptp-future"),
    ]);

    const byId = new Map([...state.queue, ...state.notCurrentlyDue].map((row) => [row.invoiceId, row]));
    expect(byId.get("INV-PTP-TODAY")).toMatchObject({
      dueReason: FOLLOW_UP_DUE_REASONS.PTP_DUE_TODAY,
      lateFollowUp: false,
      operationalFlags: [FOLLOW_UP_OPERATIONAL_FLAGS.JANJI_BAYAR_HARI_INI],
    });
    expect(byId.get("INV-PTP-PASSED")).toMatchObject({
      dueReason: FOLLOW_UP_DUE_REASONS.PTP_DATE_PASSED_OUTSTANDING,
      lateFollowUp: true,
      operationalFlags: [FOLLOW_UP_OPERATIONAL_FLAGS.PTP_DATE_PASSED_OUTSTANDING],
    });
    expect(byId.get("INV-PTP-FUTURE")).toMatchObject({
      dueForFollowUp: false,
      operationalState: FOLLOW_UP_OPERATIONAL_STATES.SCHEDULED_FUTURE,
    });
  });

  it("separates CLAIMED_PAID verification timing from customer follow-up", async () => {
    const rows = [
      { invoiceId: "INV-CLAIM-LATE", agingDays: 5, outstanding: "100" },
      { invoiceId: "INV-CLAIM-TODAY", agingDays: 30, outstanding: "200" },
      { invoiceId: "INV-CLAIM-NO-DATE", agingDays: 40, outstanding: "300" },
      { invoiceId: "INV-CLAIM-FUTURE", agingDays: 50, outstanding: "400" },
    ];
    const records = [
      history({
        invoiceId: "INV-CLAIM-LATE",
        activityId: "a-claim-late",
        outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
        nextFollowUpDate: "2026-09-15",
      }),
      history({
        invoiceId: "INV-CLAIM-TODAY",
        activityId: "a-claim-today",
        outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
        nextFollowUpDate: "2026-09-17",
      }),
      history({
        invoiceId: "INV-CLAIM-NO-DATE",
        activityId: "a-claim-no-date",
        outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
        nextFollowUpDate: null,
      }),
      history({
        invoiceId: "INV-CLAIM-FUTURE",
        activityId: "a-claim-future",
        outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
        nextFollowUpDate: "2026-09-20",
      }),
    ];
    const { state } = await queueValue(rows, records);
    const repeated = await queueValue(rows, records);

    expect(state.queue).toEqual([]);
    expect(state).not.toHaveProperty("unresolved");
    expect(state).not.toHaveProperty("operationalFindings");
    expect(state.notCurrentlyDue).toHaveLength(4);
    expect(state.needsVerificationQueue.map((row) => row.invoiceId)).toEqual([
      "INV-CLAIM-LATE",
      "INV-CLAIM-TODAY",
      "INV-CLAIM-NO-DATE",
    ]);
    expect(repeated.state.needsVerificationQueue).toEqual(state.needsVerificationQueue);
    const byId = new Map([
      ...state.needsVerificationQueue,
      ...state.verificationNotCurrentlyDue,
    ].map((row) => [row.invoiceId, row]));
    expect(byId.get("INV-CLAIM-NO-DATE")).toMatchObject({
      outstanding: amount("300"),
      dueForFollowUp: false,
      needsVerification: true,
      verificationDue: true,
      verificationLate: false,
      nextCheckDate: null,
      nextFollowUpDate: null,
      verificationReason: FOLLOW_UP_VERIFICATION_REASONS.CLAIMED_PAID_NEEDS_VERIFICATION,
      operationalFlags: [FOLLOW_UP_OPERATIONAL_FLAGS.NEEDS_VERIFICATION],
    });
    expect(byId.get("INV-CLAIM-TODAY")).toMatchObject({
      dueForFollowUp: false,
      verificationDue: true,
      verificationLate: false,
      nextCheckDate: "2026-09-17",
    });
    expect(byId.get("INV-CLAIM-LATE")).toMatchObject({
      dueForFollowUp: false,
      verificationDue: true,
      verificationLate: true,
      nextCheckDate: "2026-09-15",
    });
    expect(byId.get("INV-CLAIM-FUTURE")).toMatchObject({
      dueForFollowUp: false,
      verificationDue: false,
      verificationLate: false,
      nextCheckDate: "2026-09-20",
    });
  });

  it("resolves corrections per invoice while preserving original history and accountability fields", async () => {
    const original = history({
      invoiceId: "INV-CORRECTED",
      activityId: "a-original",
      outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE,
      nextFollowUpDate: "2026-09-16",
    });
    const corrected = history({
      invoiceId: "INV-CORRECTED",
      activityId: "a-correction",
      supersedesActivityId: "a-original",
      performedByUserId: "supervisor-1",
      activityAt: "2026-09-16T09:00:00.000Z",
      createdAt: "2026-09-16T09:01:00.000Z",
      activityNote: "Correction reason",
      outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY,
      promiseDate: "2026-09-20",
      nextFollowUpDate: "2026-09-20",
    });
    const records = [original, corrected];

    const effective = resolveEffectiveFollowUpHistory(records);
    expect(effective.ok).toBe(true);
    if (!effective.ok) return;
    expect(effective.value).toMatchObject({
      activityId: "a-correction",
      rootActivityId: "a-original",
      correctionApplied: true,
      correctionDepth: 1,
      performedByUserId: "supervisor-1",
      createdAt: "2026-09-16T09:01:00.000Z",
      activityNote: "Correction reason",
    });
    const { state } = await queueValue([{ invoiceId: "INV-CORRECTED", agingDays: 20 }], records);
    expect(state.notCurrentlyDue[0]).toMatchObject({
      invoiceId: "INV-CORRECTED",
      latestResult: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY,
      correctionApplied: true,
      nextFollowUpDate: "2026-09-20",
    });
    expect(records).toEqual([original, corrected]);
  });

  it("applies verification only when the effective corrected result is CLAIMED_PAID", async () => {
    const awayOriginal = history({
      invoiceId: "INV-AWAY",
      activityId: "away-original",
      outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      nextFollowUpDate: null,
    });
    const awayCorrection = history({
      invoiceId: "INV-AWAY",
      activityId: "away-correction",
      supersedesActivityId: "away-original",
      activityAt: "2026-09-16T08:00:00.000Z",
      outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE,
      nextFollowUpDate: "2026-09-17",
    });
    const intoOriginal = history({
      invoiceId: "INV-INTO",
      activityId: "into-original",
      outcome: FOLLOW_UP_OUTCOMES.NO_RESPONSE,
      nextFollowUpDate: "2026-09-17",
    });
    const intoCorrection = history({
      invoiceId: "INV-INTO",
      activityId: "into-correction",
      supersedesActivityId: "into-original",
      activityAt: "2026-09-16T09:00:00.000Z",
      outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      nextFollowUpDate: null,
    });
    const { state } = await queueValue([
      { invoiceId: "INV-AWAY", agingDays: 20 },
      { invoiceId: "INV-INTO", agingDays: 20 },
    ], [awayOriginal, awayCorrection, intoOriginal, intoCorrection]);

    expect(state.queue).toMatchObject([{
      invoiceId: "INV-AWAY",
      latestResult: FOLLOW_UP_OUTCOMES.NO_RESPONSE,
      needsVerification: false,
    }]);
    expect(state.needsVerificationQueue).toMatchObject([{
      invoiceId: "INV-INTO",
      latestResult: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      correctionApplied: true,
      dueForFollowUp: false,
    }]);
  });

  it("evaluates multi-invoice activity results independently and preserves history across reimport/reopen", async () => {
    const activityAt = "2026-09-15T08:00:00.000Z";
    const records = [
      history({ invoiceId: "INV-A", activityId: "activity-shared", resultId: "result-a", activityAt, outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID, nextFollowUpDate: null }),
      history({ invoiceId: "INV-B", activityId: "activity-shared", resultId: "result-b", activityAt, nextFollowUpDate: "2026-09-17" }),
    ];
    const { state } = await queueValue([
      { invoiceId: "INV-A", agingDays: 5 },
      { invoiceId: "INV-B", agingDays: 5 },
    ], records, { snapshotId: "newer-snapshot", snapshotVersion: 3 });

    expect(state.queue.map((row) => row.invoiceId)).toEqual(["INV-B"]);
    expect(state.needsVerificationQueue.map((row) => row.invoiceId)).toEqual(["INV-A"]);
    expect(state.notCurrentlyDue.map((row) => row.invoiceId)).toEqual(["INV-A"]);
    expect(state.snapshot).toMatchObject({ snapshotId: "newer-snapshot", snapshotVersion: 3 });

    const reopened = await queueValue(
      [{ invoiceId: "INV-B", agingDays: 25 }],
      records,
      { snapshotId: "reopened-snapshot", snapshotVersion: 4, currentBusinessDate: "2026-09-21" },
    );
    expect(reopened.state.queue[0]).toMatchObject({
      invoiceId: "INV-B",
      nextFollowUpDate: "2026-09-17",
      lateFollowUp: true,
    });
  });

  it("propagates stale financial metadata, preserves Snapshot Date aging, and uses the operational date", async () => {
    const { source, state } = await queueValue([
      { invoiceId: "INV-STALE", agingDays: 10 },
    ], [history({
      invoiceId: "INV-STALE",
      activityId: "a-stale",
      outcome: FOLLOW_UP_OUTCOMES.CLAIMED_PAID,
      nextFollowUpDate: "2026-09-19",
    })], {
      snapshotDate: "2026-09-10",
      freshnessDate: "2026-09-20",
      currentBusinessDate: "2026-09-20",
    });

    expect(source.freshness.status).toBe("STALE");
    expect(state.needsVerificationQueue[0]).toMatchObject({
      agingDays: 10,
      nextCheckDate: "2026-09-19",
      verificationLate: true,
      dueForFollowUp: false,
    });
    expect(state.needsVerificationQueue[0].financialFreshness).toBe(source.freshness);
  });

  it("sorts late oldest-first, then due-today, then never-followed with exact invoice tie-break", async () => {
    const records = [
      history({ invoiceId: "INV-LATE-B", activityId: "a-late-b", nextFollowUpDate: "2026-09-15" }),
      history({ invoiceId: "INV-LATE-A", activityId: "a-late-a", nextFollowUpDate: "2026-09-14" }),
      history({ invoiceId: "INV-TODAY", activityId: "a-today-order", nextFollowUpDate: "2026-09-17" }),
    ];
    const rows = [
      { invoiceId: "INV-NEVER-B", agingDays: 50 },
      { invoiceId: "INV-NEVER-A", agingDays: 50 },
      { invoiceId: "INV-LATE-B", agingDays: 100 },
      { invoiceId: "INV-LATE-A", agingDays: 1 },
      { invoiceId: "INV-TODAY", agingDays: 200 },
    ];
    const first = await queueValue(rows, records);
    const second = await queueValue(rows, records);

    expect(first.state.queue.map((row) => row.invoiceId)).toEqual([
      "INV-LATE-A",
      "INV-LATE-B",
      "INV-TODAY",
      "INV-NEVER-A",
      "INV-NEVER-B",
    ]);
    expect(second.state.queue).toEqual(first.state.queue);
  });

  it("distinguishes no active snapshot from an active zero-outstanding snapshot", async () => {
    const noActive = createGetFollowUpQueue({
      getActiveAgingState: async () => Object.freeze({ ok: true, value: Object.freeze({
        status: "NO_ACTIVE_SNAPSHOT",
        snapshot: null,
        freshness: null,
        outstanding: Object.freeze([]),
        overdueDefault: Object.freeze([]),
        summary: emptyAgingSummary(),
      }) }),
      historyRepository: { loadForInvoiceIds: async () => { throw new Error("must not read history"); } },
    });
    const noActiveResult = await noActive({ currentBusinessDate: "2026-09-17" });
    expect(noActiveResult).toMatchObject({ ok: true, value: { status: "NO_ACTIVE_SNAPSHOT", queue: [] } });

    const activeZero = await queueValue([{ invoiceId: "INV-ZERO", agingDays: 10, outstanding: "0" }]);
    expect(activeZero.state).toMatchObject({
      status: "ACTIVE_SNAPSHOT",
      evaluatedOverdueInvoiceCount: 0,
      queue: [],
    });
    expect(activeZero.state.snapshot.snapshotId).toBe("snapshot-active");
  });

  it("fails closed for impossible PTP and ambiguous correction history", async () => {
    const invalidPtp = harness([{ invoiceId: "INV-PTP", agingDays: 10 }], [history({
      invoiceId: "INV-PTP",
      activityId: "a-invalid-ptp",
      outcome: FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY,
      promiseDate: "2026-09-20",
      nextFollowUpDate: "2026-09-21",
    })]);
    const invalidPtpResult = await invalidPtp.getQueue({ currentBusinessDate: "2026-09-17" });
    expect(invalidPtpResult).toMatchObject({
      ok: false,
      error: { code: FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR },
    });

    const original = history({ invoiceId: "INV-C", activityId: "a-original" });
    const branchA = history({ invoiceId: "INV-C", activityId: "a-branch-a", supersedesActivityId: "a-original" });
    const branchB = history({ invoiceId: "INV-C", activityId: "a-branch-b", supersedesActivityId: "a-original" });
    expect(resolveEffectiveFollowUpHistory([original, branchA, branchB])).toMatchObject({
      ok: false,
      error: { code: FOLLOW_UP_QUEUE_ERROR_CODES.FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR },
    });
  });

  it("handles hundreds of invoices without cross-invoice contamination or N+1 history reads", async () => {
    const rows = Array.from({ length: 450 }, (_, index) => ({
      invoiceId: `INV-LARGE-${String(index).padStart(4, "0")}`,
      customerId: `CUST-${String(index % 9).padStart(2, "0")}`,
      agingDays: (index % 120) + 1,
    }));
    const records = rows.filter((_, index) => index % 2 === 0).map((row, index) => history({
      invoiceId: row.invoiceId,
      customerId: row.customerId,
      activityId: `a-large-${index}`,
      nextFollowUpDate: index % 3 === 0 ? "2026-09-18" : "2026-09-16",
    }));
    const { state, calls } = await queueValue(rows, records);

    expect(state.evaluatedOverdueInvoiceCount).toBe(450);
    expect(state.queue.length + state.notCurrentlyDue.length).toBe(450);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(450);
    expect(new Set([...state.queue, ...state.notCurrentlyDue].map((row) => row.invoiceId)).size).toBe(450);
  });
});

describe("SQL follow-up history repository", () => {
  it("loads a bounded invoice set in chunks without writes or contact joins", async () => {
    const database = new DatabaseSync(":memory:");
    try {
      applyMigrations(database);
      insertUser(database);
      insertCustomer(database, "customer-1", "CUST-A");
      for (let index = 0; index < 401; index += 1) {
        const invoice = `INV-SQL-${String(index).padStart(4, "0")}`;
        insertInvoiceIdentity(database, { id: `identity-${index}`, fcnoinv: invoice, fckdcust: "CUST-A" });
        database.prepare(`
          INSERT INTO follow_up_activities
            (id, performed_by_user_id, customer_id, activity_at, note, created_at)
          VALUES (?, 'user-1', 'customer-1', ?, NULL, ?)
        `).run(`activity-${index}`, `2026-09-15T08:${String(index % 60).padStart(2, "0")}:00.000Z`, `2026-09-15T09:${String(index % 60).padStart(2, "0")}:00.000Z`);
        database.prepare(`
          INSERT INTO follow_up_invoice_results
            (id, activity_id, invoice_identity_id, outcome, next_follow_up_date)
          VALUES (?, ?, ?, 'NO_RESPONSE', '2026-09-17')
        `).run(`result-${index}`, `activity-${index}`, `identity-${index}`);
      }

      const statements = [];
      const executor = {
        async all(sql, parameters) {
          statements.push(sql);
          return database.prepare(sql).all(...parameters);
        },
      };
      const repository = new SqlFollowUpHistoryReadRepository(executor);
      const invoiceIds = Array.from({ length: 401 }, (_, index) =>
        valueOf(createInvoiceId(`INV-SQL-${String(index).padStart(4, "0")}`)));
      const loaded = await repository.loadForInvoiceIds(invoiceIds);

      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;
      expect(loaded.value).toHaveLength(401);
      expect(statements).toHaveLength(3);
      expect(statements.every((sql) => /^\s*SELECT\b/i.test(sql))).toBe(true);
      expect(statements.every((sql) => !/collection_contact_versions/i.test(sql))).toBe(true);
    } finally {
      database.close();
    }
  });
});
