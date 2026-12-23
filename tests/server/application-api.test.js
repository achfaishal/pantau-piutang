import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

import { SqlActiveSnapshotReadRepository, createGetActiveAgingState } from "../../src/aging/index.js";
import { AUTH_ERROR_CODES, authFailure, authSuccess, sessionCookiePolicy } from "../../src/auth/index.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import { SqlCollectionContactRepository, createReplaceCollectionContact, createWhatsAppShortcutService } from "../../src/contact/index.js";
import { createGetDashboardMonitoringState, getCustomerInvoices } from "../../src/dashboard/index.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { REQUIRED_ERP_COLUMNS } from "../../src/domain/import/index.js";
import { SqlFollowUpHistoryReadRepository, SqlFollowUpWriteRepository, createCorrectFollowUp, createGetFollowUpQueue, createRecordFollowUp } from "../../src/follow-up/index.js";
import { SqlImportActivationRepository, SqlImportPreparationRepository, createConfirmAndActivatePreparedImport, createPrepareErpImport } from "../../src/import/application/index.js";
import { createApplicationApi, createRuntimeBusinessClock } from "../../src/server/index.js";
import { applyMigrations } from "../persistence/migration-test-utils.js";

const ORIGIN = "https://pantau.internal";
const COOKIE = sessionCookiePolicy("local-development");
const HEADERS = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];

function row(overrides = {}) {
  const value = { fcnoinv: "000/INV-A", fckdcust: "0007-A", fdtgl: "01-Sep-26", fdjt: "29-Sep-26",
    fnthrg: 0.1, fnongkir: 0.2, fnpisau: 0, fndp: 0, fntbyr: 0, fnsaldo: 0.3,
    fcnmcust: "Synthetic Customer", ...overrides };
  return HEADERS.map((header) => value[header]);
}

function workbook(rows = [row()]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([HEADERS, ...rows]), "ERP");
  return XLSX.write(book, { type: "array", bookType: "xlsx" });
}

function executor(database) {
  const plain = {
    async first(sql, parameters) { return database.prepare(sql).get(...parameters); },
    async all(sql, parameters) { return database.prepare(sql).all(...parameters); },
    async run(sql, parameters) {
      const result = database.prepare(sql).run(...parameters);
      return { changes: Number(result.changes) };
    },
  };
  return { ...plain, async transaction(work) {
    database.exec("BEGIN IMMEDIATE");
    try { const result = await work(plain); database.exec("COMMIT"); return result; }
    catch (error) { database.exec("ROLLBACK"); throw error; }
  } };
}

function jsonRequest(path, body, token = "supervisor-token", extra = {}) {
  return new Request(`${ORIGIN}${path}`, { method: extra.method ?? "POST", body: JSON.stringify(body), headers: {
    "content-type": "application/json", origin: extra.origin ?? ORIGIN,
    cookie: `${COOKIE.name}=${token}`, ...(extra.headers ?? {}),
  } });
}

async function body(response) { return response.json(); }

describe("application API runtime integration", () => {
  let database;
  let api;
  let logs;
  let preparedSequence;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.prepare(`INSERT INTO users (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES ('supervisor-1', 'oidc', 'sup', 'Supervisor', 'AR_SUPERVISOR', 1),
             ('admin-1', 'oidc', 'admin', 'Admin', 'AR_ADMIN', 1)`).run();
    const sql = executor(database);
    const supervisor = createAuthenticatedUserContext({ userId: "supervisor-1", role: ROLES.AR_SUPERVISOR,
      externalProvider: "oidc", externalSubject: "sup" });
    const admin = createAuthenticatedUserContext({ userId: "admin-1", role: ROLES.AR_ADMIN,
      externalProvider: "oidc", externalSubject: "admin" });
    const authenticator = { async authenticateSession(token) {
      if (token === "supervisor-token") return authSuccess(supervisor);
      if (token === "admin-token") return authSuccess(admin);
      return authFailure(AUTH_ERROR_CODES.MISSING_SESSION, "missing");
    } };
    preparedSequence = 0;
    const active = createGetActiveAgingState(new SqlActiveSnapshotReadRepository(sql));
    const dashboard = createGetDashboardMonitoringState(active);
    const followWrite = new SqlFollowUpWriteRepository(sql);
    const contactRepository = new SqlCollectionContactRepository(sql);
    const whatsapp = createWhatsAppShortcutService({ repository: contactRepository, getActiveAgingState: active });
    const services = {
      authenticator,
      prepareImport: createPrepareErpImport({ repository: new SqlImportPreparationRepository(sql),
        idGenerator: () => `generated-${++preparedSequence}` }),
      confirmImport: createConfirmAndActivatePreparedImport({ repository: new SqlImportActivationRepository(sql),
        clock: { now: () => new Date("2026-10-01T02:00:00.000Z") } }),
      getDashboard: dashboard,
      async getCustomerInvoices(input) {
        const state = await dashboard({ currentBusinessDate: input.currentBusinessDate });
        return state.ok ? getCustomerInvoices(state.value, input.customerId, { overdueOnly: input.overdueOnly }) : state;
      },
      getFollowUpQueue: createGetFollowUpQueue({ getActiveAgingState: active,
        historyRepository: new SqlFollowUpHistoryReadRepository(sql) }),
      recordFollowUp: createRecordFollowUp({ repository: followWrite, getActiveAgingState: active,
        clock: { now: () => new Date("2026-10-01T02:00:00.000Z") } }),
      correctFollowUp: createCorrectFollowUp({ repository: followWrite, getActiveAgingState: active,
        clock: { now: () => new Date("2026-10-01T02:00:00.000Z") } }),
      getActiveContact: (customerId) => contactRepository.loadActiveContact(customerId),
      replaceContact: createReplaceCollectionContact({ repository: contactRepository,
        clock: { now: () => new Date("2026-10-01T02:00:00.000Z") } }),
      createWhatsAppPreview: whatsapp.createPreview,
      createWhatsAppLink: whatsapp.createLink,
    };
    logs = { info: vi.fn(), error: vi.fn() };
    api = createApplicationApi({ services, cookiePolicy: COOKIE, appOrigin: ORIGIN,
      clock: createRuntimeBusinessClock("Asia/Jakarta", () => new Date("2026-09-30T17:30:00.000Z")),
      idGenerator: () => "correlation-test", logger: logs });
  });

  afterEach(() => database.close());

  async function prepare(rows = [row()]) {
    const form = new FormData();
    form.set("file", new File([workbook(rows)], "synthetic.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    form.set("snapshotDate", "2026-09-30");
    form.set("declaredExportRangeStart", "2025-05-01");
    form.set("declaredExportRangeEnd", "2026-09-30");
    form.set("declaredExportRangeVerified", "true");
    return api.fetch(new Request(`${ORIGIN}/api/imports/prepare`, { method: "POST", body: form,
      headers: { origin: ORIGIN, cookie: `${COOKIE.name}=supervisor-token` } }));
  }

  async function activate(prepared) {
    return api.fetch(jsonRequest(`/api/imports/${prepared.importAttemptId}/confirm`, {
      preparedSnapshotId: prepared.preparedSnapshotId,
      revisedSnapshotConfirmed: false,
      exportRangeConfirmed: false,
    }));
  }

  it("requires a trusted cookie session and never emits wildcard CORS", async () => {
    const response = await api.fetch(new Request(`${ORIGIN}/api/monitoring/dashboard`));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await body(response)).toMatchObject({ ok: false, error: { code: "AUTH_MISSING_SESSION" } });
  });

  it("returns trusted session role and centrally derived capabilities", async () => {
    const admin = await body(await api.fetch(new Request(`${ORIGIN}/api/session`, {
      headers: { cookie: `${COOKIE.name}=admin-token` },
    })));
    expect(admin.data).toMatchObject({ state: "AUTHENTICATED", user: { role: "AR_ADMIN" } });
    expect(admin.data.capabilities).toContain("ERP_UPLOAD");
    expect(admin.data.capabilities).not.toContain("CONTACT_EDIT");
    const supervisor = await body(await api.fetch(new Request(`${ORIGIN}/api/session`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    })));
    expect(supervisor.data.capabilities).toContain("CONTACT_EDIT");
  });

  it("blocks missing, foreign, and malformed origins before mutation", async () => {
    const missing = await api.fetch(new Request(`${ORIGIN}/api/follow-ups`, { method: "POST",
      body: "{}", headers: { "content-type": "application/json", cookie: `${COOKIE.name}=supervisor-token` } }));
    expect(missing.status).toBe(403);
    const foreign = await api.fetch(jsonRequest("/api/follow-ups", {}, "supervisor-token", { origin: "https://evil.invalid" }));
    expect(foreign.status).toBe(403);
    const malformed = await api.fetch(jsonRequest("/api/follow-ups", {}, "supervisor-token", { origin: "not-an-origin" }));
    expect(malformed.status).toBe(403);
  });

  it("prepares and atomically activates a synthetic XLSX through the authoritative services", async () => {
    const preparedResponse = await prepare();
    expect(preparedResponse.status).toBe(201);
    const preparedBody = await body(preparedResponse);
    expect(preparedBody.data).toMatchObject({ candidateStatus: "PREPARED", classification: "FIRST_SNAPSHOT" });
    expect(database.prepare("SELECT count(*) AS count FROM active_snapshot_state").get().count).toBe(0);

    const activatedResponse = await activate(preparedBody.data);
    expect(activatedResponse.status).toBe(200);
    const activated = await body(activatedResponse);
    expect(activated.data).toMatchObject({ snapshotStatus: "ACCEPTED", activeRevision: 1 });
    expect(database.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type = 'IMPORT_ACCEPTED'").get().count).toBe(1);
  });

  it("requires explicit HTTP confirmation before activating a revised same-date snapshot", async () => {
    const first = (await body(await prepare())).data;
    await activate(first);
    const revised = (await body(await prepare([
      row({ fnthrg: 10.1, fnongkir: 0.2, fnsaldo: 10.3 }),
    ]))).data;
    expect(revised).toMatchObject({
      classification: "REVISED_SAME_DATE",
      revisedSnapshotConfirmationRequired: true,
      preparedVersion: 2,
    });

    const blocked = await activate(revised);
    expect(blocked.status).toBe(409);
    expect((await body(blocked)).error.code).toBe("REVISED_CONFIRMATION_REQUIRED");
    const activeBefore = database.prepare("SELECT revision FROM active_snapshot_state WHERE state_key = 'PRIMARY'").get();
    expect(activeBefore.revision).toBe(1);

    const accepted = await api.fetch(jsonRequest(`/api/imports/${revised.importAttemptId}/confirm`, {
      preparedSnapshotId: revised.preparedSnapshotId,
      revisedSnapshotConfirmed: true,
      exportRangeConfirmed: false,
    }));
    expect(accepted.status).toBe(200);
    expect((await body(accepted)).data).toMatchObject({ snapshotStatus: "ACCEPTED", activeRevision: 2 });
  });

  it("returns invalid workbook rejection as sanitized 422 without active state", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array([1, 2, 3])], "bad.xlsx"));
    form.set("snapshotDate", "2026-09-30");
    const response = await api.fetch(new Request(`${ORIGIN}/api/imports/prepare`, { method: "POST", body: form,
      headers: { origin: ORIGIN, cookie: `${COOKIE.name}=supervisor-token` } }));
    expect(response.status).toBe(422);
    const value = await body(response);
    expect(value.error.code).toBe("XLSX_INGESTION_FAILED");
    expect(JSON.stringify(value)).not.toMatch(/SELECT|stack|D:\\/);
    expect(database.prepare("SELECT count(*) AS count FROM active_snapshot_state").get().count).toBe(0);
  });

  it("serializes exact money/date/leading-zero identifiers and preserves no-active distinction", async () => {
    const noActive = await api.fetch(new Request(`${ORIGIN}/api/monitoring/dashboard`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    }));
    expect((await body(noActive)).data.status).toBe("NO_ACTIVE_SNAPSHOT");
    const prepared = (await body(await prepare([
      row(), row({ fcnoinv: "000/INV-B", fnthrg: 1234567890.12, fnongkir: 0, fnsaldo: 1234567890.12 }),
    ]))).data;
    await activate(prepared);
    const response = await api.fetch(new Request(`${ORIGIN}/api/monitoring/dashboard`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    }));
    const text = await response.text();
    expect(text).toContain('"totalOutstanding":"1234567890.42"');
    expect(text).toContain('"invoiceId":"000/INV-A"');
    expect(text).toContain('"snapshotDate":"2026-09-30"');
    const drillDown = await body(await api.fetch(new Request(`${ORIGIN}/api/monitoring/customers/0007-A?overdueOnly=true`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    })));
    expect(drillDown.data).toMatchObject({ status: "CUSTOMER_FOUND", customerId: "0007-A", overdueOnly: true });
    expect(drillDown.data.invoices.map((invoice) => invoice.invoiceId)).toEqual(["000/INV-A", "000/INV-B"]);
  });

  it("uses the trusted timezone clock for queue and same-date warning confirmation", async () => {
    const prepared = (await body(await prepare())).data;
    await activate(prepared);
    const queue = await body(await api.fetch(new Request(`${ORIGIN}/api/follow-ups/queue`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    })));
    expect(queue.data.queue[0]).toMatchObject({ invoiceId: "000/INV-A" });
    const requestBody = { selectedInvoiceIds: ["000/INV-A"], defaultResult: { outcome: "NO_RESPONSE" } };
    const first = await api.fetch(jsonRequest("/api/follow-ups", requestBody));
    expect(first.status).toBe(201);
    const firstBody = await body(first);
    expect(database.prepare("SELECT business_date FROM follow_up_activities WHERE id = ?").get(firstBody.data.activityId).business_date)
      .toBe("2026-10-01");
    const countBefore = database.prepare("SELECT count(*) AS count FROM follow_up_activities").get().count;
    const warning = await api.fetch(jsonRequest("/api/follow-ups", requestBody));
    expect(warning.status).toBe(409);
    expect((await body(warning)).error.code).toBe("RECENT_FOLLOW_UP_WARNING");
    expect(database.prepare("SELECT count(*) AS count FROM follow_up_activities").get().count).toBe(countBefore);
    const proceeded = await api.fetch(jsonRequest("/api/follow-ups", { ...requestBody, proceedAfterRecentWarning: true }));
    expect(proceeded.status).toBe(201);
  });

  it("routes append-only correction through the workflow and preserves the original row", async () => {
    const prepared = (await body(await prepare())).data;
    await activate(prepared);
    const recorded = await body(await api.fetch(jsonRequest("/api/follow-ups", {
      selectedInvoiceIds: ["000/INV-A"], defaultResult: { outcome: "NO_RESPONSE" },
    })));
    const corrected = await api.fetch(jsonRequest(`/api/follow-ups/${recorded.data.activityId}/corrections`, {
      invoiceId: "000/INV-A", reason: "Corrected synthetic result",
      correctedResult: { outcome: "CLAIMED_PAID" },
    }));
    expect(corrected.status).toBe(201);
    expect(database.prepare("SELECT count(*) AS count FROM follow_up_activities").get().count).toBe(2);
    expect(database.prepare("SELECT supersedes_activity_id FROM follow_up_activities WHERE id = ?")
      .get((await body(corrected)).data.activityId).supersedes_activity_id).toBe(recorded.data.activityId);
    const queue = await body(await api.fetch(new Request(`${ORIGIN}/api/follow-ups/queue`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    })));
    expect(queue.data.queue).toHaveLength(0);
    expect(queue.data.needsVerificationQueue[0]).toMatchObject({
      invoiceId: "000/INV-A", latestResult: "CLAIMED_PAID", needsVerification: true,
    });
  });

  it("returns server-derived PTP scheduling through the queue API", async () => {
    const prepared = (await body(await prepare())).data;
    await activate(prepared);
    const recorded = await api.fetch(jsonRequest("/api/follow-ups", {
      selectedInvoiceIds: ["000/INV-A"],
      defaultResult: { outcome: "PROMISE_TO_PAY", promiseDate: "2026-10-05" },
    }));
    expect(recorded.status).toBe(201);
    const queue = await body(await api.fetch(new Request(`${ORIGIN}/api/follow-ups/queue`, {
      headers: { cookie: `${COOKIE.name}=supervisor-token` },
    })));
    expect(queue.data.queue).toHaveLength(0);
    expect(queue.data.notCurrentlyDue[0]).toMatchObject({
      invoiceId: "000/INV-A",
      latestResult: "PROMISE_TO_PAY",
      promiseDate: "2026-10-05",
      nextFollowUpDate: "2026-10-05",
      operationalState: "SCHEDULED_FUTURE",
    });
  });

  it("maps stale activation to conflict and retains the already-active snapshot", async () => {
    const first = (await body(await prepare())).data;
    const stale = (await body(await prepare([row({ fcnoinv: "000/INV-B" })]))).data;
    const activated = (await body(await activate(first))).data;
    const conflict = await activate(stale);
    expect(conflict.status).toBe(409);
    expect((await body(conflict)).error.code).toBe("STALE_IMPORT_BASELINE");
    expect(database.prepare("SELECT active_snapshot_id FROM active_snapshot_state WHERE state_key = 'PRIMARY'")
      .get().active_snapshot_id).toBe(activated.snapshotId);
  });

  it("enforces supervisor-only contact edit and normalizes phone in the application service", async () => {
    const prepared = (await body(await prepare())).data;
    await activate(prepared);
    const contactBody = { phone: "0812-3456-7890", picName: "Synthetic PIC", changeReason: "Test" };
    const forbidden = await api.fetch(jsonRequest("/api/customers/0007-A/collection-contact", contactBody, "admin-token", { method: "PUT" }));
    expect(forbidden.status).toBe(403);
    const allowed = await api.fetch(jsonRequest("/api/customers/0007-A/collection-contact", contactBody, "supervisor-token", { method: "PUT" }));
    expect(allowed.status).toBe(201);
    expect((await body(allowed)).data.contact.phoneE164).toBe("+6281234567890");
    const read = await body(await api.fetch(new Request(`${ORIGIN}/api/customers/0007-A/collection-contact`, {
      headers: { cookie: `${COOKIE.name}=admin-token` },
    })));
    expect(read.data).toMatchObject({ status: "CONTACT_FOUND", contact: { phoneE164: "+6281234567890" } });
  });

  it("creates preview and deterministic WhatsApp link with zero follow-up side effects", async () => {
    const prepared = (await body(await prepare())).data;
    const activated = (await body(await activate(prepared))).data;
    const contact = await body(await api.fetch(jsonRequest("/api/customers/0007-A/collection-contact",
      { phone: "081234567890", picName: "PIC", changeReason: "Test" }, "supervisor-token", { method: "PUT" })));
    const common = { selectedInvoiceIds: ["000/INV-A"], expectedSnapshotId: activated.snapshotId,
      expectedActiveRevision: activated.activeRevision };
    const preview = await api.fetch(jsonRequest("/api/whatsapp/preview", common));
    expect(preview.status).toBe(200);
    const before = database.prepare("SELECT count(*) AS count FROM follow_up_activities").get().count;
    const link = await api.fetch(jsonRequest("/api/whatsapp/link", { ...common,
      expectedContactVersionId: contact.data.contact.id, draft: "Review A&B?" }));
    expect((await body(link)).data.url).toBe("https://wa.me/6281234567890?text=Review%20A%26B%3F");
    expect(database.prepare("SELECT count(*) AS count FROM follow_up_activities").get().count).toBe(before);
  });

  it("returns stale WhatsApp context as a deterministic conflict with no link", async () => {
    const prepared = (await body(await prepare())).data;
    const activated = (await body(await activate(prepared))).data;
    const stale = await api.fetch(jsonRequest("/api/whatsapp/preview", {
      selectedInvoiceIds: ["000/INV-A"], expectedSnapshotId: activated.snapshotId,
      expectedActiveRevision: activated.activeRevision + 1,
    }));
    expect(stale.status).toBe(409);
    expect((await body(stale)).error.code).toBe("STALE_WHATSAPP_CONTEXT");
  });

  it("sanitizes unexpected exceptions and propagates a safe correlation id", async () => {
    const original = api;
    const failing = createApplicationApi({
      services: { ...original, ...{
        authenticator: { authenticateSession: async () => authSuccess(createAuthenticatedUserContext({
          userId: "supervisor-1", role: ROLES.AR_SUPERVISOR, externalProvider: "oidc", externalSubject: "sup",
        })) },
        getDashboard: async () => { throw new Error("SELECT secret FROM x at D:\\private token=abc"); },
        prepareImport: async () => ({ ok: true }), confirmImport: async () => ({ ok: true }),
        getCustomerInvoices: async () => ({ ok: true }), getFollowUpQueue: async () => ({ ok: true }),
        recordFollowUp: async () => ({ ok: true }), correctFollowUp: async () => ({ ok: true }),
        getActiveContact: async () => null, replaceContact: async () => ({ ok: true }),
        createWhatsAppPreview: async () => ({ ok: true }), createWhatsAppLink: async () => ({ ok: true }),
      } },
      cookiePolicy: COOKIE, appOrigin: ORIGIN, clock: createRuntimeBusinessClock("Asia/Jakarta"),
      idGenerator: () => "safe-correlation", logger: logs,
    });
    const response = await failing.fetch(new Request(`${ORIGIN}/api/monitoring/dashboard`, {
      headers: { cookie: `${COOKIE.name}=anything` },
    }));
    const text = await response.text();
    expect(response.status).toBe(500);
    expect(text).toContain("safe-correlation");
    expect(text).not.toMatch(/SELECT secret|private|token=abc|stack/);
  });
});

describe("runtime business clock", () => {
  it("uses the configured IANA timezone without DateOnly timezone drift", () => {
    const instant = () => new Date("2026-09-30T17:30:00.000Z");
    expect(createRuntimeBusinessClock("Asia/Jakarta", instant).read().businessDate).toBe("2026-10-01");
    expect(createRuntimeBusinessClock("UTC", instant).read().businessDate).toBe("2026-09-30");
    expect(() => createRuntimeBusinessClock("")).toThrow(TypeError);
  });
});
