import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import { buildActiveAgingState } from "../../src/aging/index.js";
import { authSuccess } from "../../src/auth/auth-result.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import {
  CONTACT_ERROR_CODES,
  SqlCollectionContactRepository,
  buildWhatsAppClickToChatUrl,
  createReplaceCollectionContact,
  createWhatsAppShortcutService,
  normalizeWhatsAppPhone,
} from "../../src/contact/index.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { REQUIRED_ERP_COLUMNS } from "../../src/domain/import/index.js";
import { parseDateOnly } from "../../src/domain/shared/date-only.js";
import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";
import { createCustomerId, createInvoiceId } from "../../src/domain/shared/identifiers.js";
import {
  SqlImportActivationRepository,
  SqlImportPreparationRepository,
  createConfirmAndActivatePreparedImport,
  createPrepareErpImport,
} from "../../src/import/application/index.js";
import {
  applyMigrations,
  insertAttempt,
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
    async all(sql, parameters) { return database.prepare(sql).all(...parameters); },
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

function actor(role, userId) {
  return authSuccess(createAuthenticatedUserContext({
    userId,
    role,
    externalProvider: "oidc",
    externalSubject: `subject-${userId}`,
  }));
}

function activeState({ revision = 1, freshnessDate = "2026-10-01", crossCustomer = false } = {}) {
  return valueOf(buildActiveAgingState(Object.freeze({
    snapshotId: "snapshot-current",
    snapshotDate: date("2026-09-30"),
    snapshotVersion: revision,
    activeRevision: revision,
    invoices: Object.freeze([
      Object.freeze({
        invoiceId: valueOf(createInvoiceId("INV-A")),
        customerId: valueOf(createCustomerId("CUST-A")),
        customerDisplayName: "Synthetic Customer A",
        invoiceDate: date("2026-09-01"),
        dueDate: date("2026-09-20"),
        outstanding: amount("100.25"),
      }),
      Object.freeze({
        invoiceId: valueOf(createInvoiceId("INV-B")),
        customerId: valueOf(createCustomerId(crossCustomer ? "CUST-B" : "CUST-A")),
        customerDisplayName: crossCustomer ? "Synthetic Customer B" : "Synthetic Customer A",
        invoiceDate: date("2026-09-02"),
        dueDate: date("2026-10-15"),
        outstanding: amount("25.5"),
      }),
    ]),
  }), date(freshnessDate)));
}

describe("phone normalization and WhatsApp link adapter", () => {
  it("normalizes locked Indonesian local, plus, canonical, and cosmetic forms", () => {
    for (const input of [
      "081234567890",
      "0812 3456 7890",
      "0812-3456-7890",
      "+6281234567890",
      "6281234567890",
      "(+62) 812-3456-7890",
    ]) {
      expect(normalizeWhatsAppPhone(input)).toMatchObject({
        valid: true,
        displayPhone: "+6281234567890",
        normalizedWhatsAppTarget: "6281234567890",
      });
    }
  });

  it("accepts explicit non-Indonesian international context without inferring another country", () => {
    for (const [input, target] of [
      ["+65 8123-4567", "6581234567"],
      ["65 8123-4567", "6581234567"],
      ["+1 (555) 000-0001", "15550000001"],
      ["1 555 000 0001", "15550000001"],
    ]) {
      expect(normalizeWhatsAppPhone(input)).toMatchObject({ valid: true, normalizedWhatsAppTarget: target });
    }
  });

  it("rejects missing, malformed, extension, and unusable numeric text", () => {
    expect(normalizeWhatsAppPhone(" ")).toMatchObject({ valid: false, reason: "MISSING" });
    for (const input of ["", "abc", "08ABC123", "+", "000", "081234567890 ext 2", "+62+81234567890"]) {
      expect(normalizeWhatsAppPhone(input).valid, input).toBe(false);
    }
  });

  it("builds deterministic official wa.me URLs with encoded caller-owned draft text", () => {
    expect(buildWhatsAppClickToChatUrl({ normalizedTarget: "15550000001" }))
      .toBe("https://wa.me/15550000001");
    expect(buildWhatsAppClickToChatUrl({ normalizedTarget: "15550000001", draft: "Review A&B?\nThanks" }))
      .toBe("https://wa.me/15550000001?text=Review%20A%26B%3F%0AThanks");
    expect(() => buildWhatsAppClickToChatUrl({ normalizedTarget: "+15550000001" })).toThrow(TypeError);
  });
});

describe("collection contact persistence and shortcut foundation", () => {
  let database;
  let hooks;
  let executor;
  let repository;
  let replaceContact;
  let supervisor;
  let admin;
  let contactSequence;
  let auditSequence;

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    database.prepare(`INSERT INTO users (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES ('supervisor-1', 'oidc', 'subject-supervisor-1', 'Supervisor', 'AR_SUPERVISOR', 1),
             ('admin-1', 'oidc', 'subject-admin-1', 'Admin', 'AR_ADMIN', 1)`).run();
    database.prepare(`INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
      VALUES ('customer-a', 'CUST-A', 'Synthetic Customer A', 1),
             ('customer-b', 'CUST-B', 'Synthetic Customer B', 1)`).run();
    supervisor = actor(ROLES.AR_SUPERVISOR, "supervisor-1");
    admin = actor(ROLES.AR_ADMIN, "admin-1");
    hooks = {};
    executor = createExecutor(database, hooks);
    repository = new SqlCollectionContactRepository(executor);
    contactSequence = 0;
    auditSequence = 0;
    replaceContact = createReplaceCollectionContact({
      repository,
      idGenerator: () => `contact-${++contactSequence}`,
      clock: { now: () => new Date(`2026-10-01T0${contactSequence}:00:00.000Z`) },
      auditCryptoApi: { randomUUID: () => `audit-${++auditSequence}` },
    });
  });

  afterEach(() => database.close());

  function contactInput(overrides = {}) {
    return {
      authentication: supervisor,
      customerId: "CUST-A",
      picName: "Synthetic PIC",
      rawPhone: "+1 (555) 000-0001",
      changeReason: "Routine update",
      ...overrides,
    };
  }

  function shortcut(source = activeState()) {
    return createWhatsAppShortcutService({
      repository,
      getActiveAgingState: async () => ({ ok: true, value: source }),
    });
  }

  function previewInput(authentication = admin, overrides = {}) {
    return {
      authentication,
      currentBusinessDate: "2026-10-01",
      expectedSnapshotId: "snapshot-current",
      expectedActiveRevision: 1,
      selectedInvoiceIds: ["INV-A"],
      ...overrides,
    };
  }

  it("enforces supervisor-only edits and creates non-destructive audited versions", async () => {
    expect(await replaceContact(contactInput({ authentication: admin })))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.FORBIDDEN } });
    const first = await replaceContact(contactInput());
    const second = await replaceContact(contactInput({ picName: "Replacement PIC", rawPhone: "+1 555 000 0002" }));
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: true, value: { previousContactVersionId: "contact-1", contact: { id: "contact-2", version: 2 } } });
    expect(database.prepare(`SELECT id, version, is_active, valid_to FROM collection_contact_versions ORDER BY version`).all())
      .toEqual([
        { id: "contact-1", version: 1, is_active: 0, valid_to: "2026-10-01T01:00:00.000Z" },
        { id: "contact-2", version: 2, is_active: 1, valid_to: null },
      ]);
    expect(database.prepare(`SELECT event_type, actor_user_id, metadata_json FROM audit_events ORDER BY occurred_at`).all())
      .toEqual([
        { event_type: "COLLECTION_CONTACT_CHANGED", actor_user_id: "supervisor-1", metadata_json: '{"previousContactVersionId":null,"newContactVersionId":"contact-1"}' },
        { event_type: "COLLECTION_CONTACT_CHANGED", actor_user_id: "supervisor-1", metadata_json: '{"previousContactVersionId":"contact-1","newContactVersionId":"contact-2"}' },
      ]);
  });

  it("keeps the previous active contact when audit persistence fails", async () => {
    await replaceContact(contactInput());
    hooks.beforeRun = (sql) => { if (/INSERT INTO audit_events/.test(sql)) throw new Error("forced audit failure"); };
    const result = await replaceContact(contactInput({ rawPhone: "+1 555 000 0002" }));
    expect(result).toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.PERSISTENCE_FAILED } });
    expect(database.prepare(`SELECT id, is_active, valid_to FROM collection_contact_versions`).all())
      .toEqual([{ id: "contact-1", is_active: 1, valid_to: null }]);
    expect(database.prepare(`SELECT count(*) AS count FROM audit_events`).get().count).toBe(1);
  });

  it("rejects a second active row at the database boundary", async () => {
    await replaceContact(contactInput());
    expect(() => database.prepare(`INSERT INTO collection_contact_versions
      (id, customer_id, version, phone_e164, is_active, created_by_user_id)
      VALUES ('contact-extra', 'customer-a', 2, '+15550000002', 1, 'supervisor-1')`).run())
      .toThrow();
    expect(database.prepare(`SELECT count(*) AS count FROM collection_contact_versions WHERE customer_id = 'customer-a' AND is_active = 1`).get().count).toBe(1);
  });

  it("rejects an invalid new active contact without mutation or audit", async () => {
    const result = await replaceContact(contactInput({ rawPhone: "08ABC123" }));
    expect(result).toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.INVALID_PHONE } });
    expect(database.prepare(`SELECT count(*) AS count FROM collection_contact_versions`).get().count).toBe(0);
    expect(database.prepare(`SELECT count(*) AS count FROM audit_events`).get().count).toBe(0);
  });

  it("rejects an invalid replacement before mutation and keeps the old contact active", async () => {
    await replaceContact(contactInput());
    const auditCount = database.prepare(`SELECT count(*) AS count FROM audit_events`).get().count;
    const result = await replaceContact(contactInput({ rawPhone: "08ABC123" }));
    expect(result).toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.INVALID_PHONE } });
    expect(database.prepare(`SELECT id, phone_e164 FROM collection_contact_versions WHERE is_active = 1`).get())
      .toEqual({ id: "contact-1", phone_e164: "+15550000001" });
    expect(database.prepare(`SELECT count(*) AS count FROM collection_contact_versions`).get().count).toBe(1);
    expect(database.prepare(`SELECT count(*) AS count FROM audit_events`).get().count).toBe(auditCount);
  });

  it("stores a normalized Indonesian target and uses its canonical digits in wa.me", async () => {
    const written = await replaceContact(contactInput({ rawPhone: "0812-3456-7890" }));
    expect(written).toMatchObject({ ok: true, value: { contact: { phoneE164: "+6281234567890" } } });
    const linked = await shortcut().createLink({
      ...previewInput(admin),
      expectedContactVersionId: "contact-1",
    });
    expect(linked).toMatchObject({ ok: true, value: { url: "https://wa.me/6281234567890" } });
  });

  it("allows both authenticated roles to preview trusted current multi-invoice context", async () => {
    await replaceContact(contactInput());
    for (const authentication of [admin, supervisor]) {
      const result = await shortcut().createPreview(previewInput(authentication, { selectedInvoiceIds: ["INV-A", "INV-B"] }));
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.value).toMatchObject({
        customerId: "CUST-A",
        customerDisplayName: "Synthetic Customer A",
        contactVersionId: "contact-1",
        picName: "Synthetic PIC",
        displayPhone: "+15550000001",
        snapshotId: "snapshot-current",
        snapshotDate: "2026-09-30",
        activeRevision: 1,
        shortcutEligible: true,
      });
      expect(result.value.totalSelectedOutstanding.toString()).toBe("125.75");
      expect(result.value.invoices.map((row) => row.invoiceId)).toEqual(["INV-A", "INV-B"]);
    }
    const forged = authSuccess({ ...admin.value });
    expect(await shortcut().createPreview(previewInput(forged)))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.UNAUTHENTICATED } });
  });

  it("blocks cross-customer, stale financial, and no-longer-current invoice selections", async () => {
    await replaceContact(contactInput());
    expect(await shortcut(activeState({ crossCustomer: true })).createPreview(previewInput(admin, { selectedInvoiceIds: ["INV-A", "INV-B"] })))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.CROSS_CUSTOMER_SELECTION } });
    expect(await shortcut(activeState({ revision: 2 })).createPreview(previewInput(admin)))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.STALE_WHATSAPP_CONTEXT } });
    expect(await shortcut().createPreview(previewInput(admin, { selectedInvoiceIds: ["INV-OLD"] })))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.INVOICE_NOT_CURRENT } });
  });

  it("returns structured missing/invalid contact state without hiding financial context", async () => {
    const missing = await shortcut().createPreview(previewInput(admin));
    expect(missing).toMatchObject({ ok: true, value: { shortcutEligible: false, blockingReason: "CONTACT_MISSING", invoices: [{ invoiceId: "INV-A" }] } });
    expect(await shortcut().createLink({ ...previewInput(admin), expectedContactVersionId: null }))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.CONTACT_MISSING } });
    database.prepare(`INSERT INTO collection_contact_versions
      (id, customer_id, version, phone_e164, pic_name, is_active, created_by_user_id)
      VALUES ('invalid-contact', 'customer-a', 1, 'not-a-phone', 'Synthetic PIC', 1, 'supervisor-1')`).run();
    const invalid = await shortcut().createPreview(previewInput(admin));
    expect(invalid).toMatchObject({ ok: true, value: { shortcutEligible: false, blockingReason: "CONTACT_PHONE_INVALID", invoices: [{ invoiceId: "INV-A" }] } });
    expect(await shortcut().createLink({ ...previewInput(admin), expectedContactVersionId: "invalid-contact" }))
      .toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.CONTACT_PHONE_INVALID } });
  });

  it("propagates stale financial freshness as a warning without inventing a hard block", async () => {
    await replaceContact(contactInput());
    const result = await shortcut(activeState({ freshnessDate: "2026-10-05" })).createPreview(previewInput(admin));
    expect(result).toMatchObject({ ok: true, value: { shortcutEligible: true, freshness: { status: "STALE" } } });
  });

  it("rechecks contact version and financial state before side-effect-free link generation", async () => {
    await replaceContact(contactInput());
    const preview = await shortcut().createPreview(previewInput(admin));
    expect(preview.ok).toBe(true);
    await replaceContact(contactInput({ rawPhone: "+1 555 000 0002" }));
    const countsBefore = database.prepare(`SELECT
      (SELECT count(*) FROM follow_up_activities) AS activities,
      (SELECT count(*) FROM follow_up_invoice_results) AS results,
      (SELECT count(*) FROM audit_events WHERE event_type = 'FOLLOW_UP_RECORDED') AS recorded_audits`).get();
    const stale = await shortcut().createLink({
      ...previewInput(admin),
      expectedContactVersionId: "contact-1",
      draft: "Explicit admin draft",
    });
    expect(stale).toMatchObject({ ok: false, error: { code: CONTACT_ERROR_CODES.STALE_CONTACT_CONTEXT } });
    const linked = await shortcut().createLink({
      ...previewInput(admin),
      expectedContactVersionId: "contact-2",
      draft: "Explicit admin draft",
    });
    expect(linked).toMatchObject({ ok: true, value: { url: "https://wa.me/15550000002?text=Explicit%20admin%20draft" } });
    expect(database.prepare(`SELECT
      (SELECT count(*) FROM follow_up_activities) AS activities,
      (SELECT count(*) FROM follow_up_invoice_results) AS results,
      (SELECT count(*) FROM audit_events WHERE event_type = 'FOLLOW_UP_RECORDED') AS recorded_audits`).get()).toEqual(countsBefore);
  });

  it("preserves point-in-time follow-up contact context after contact replacement", async () => {
    const first = await replaceContact(contactInput());
    expect(first.ok).toBe(true);
    insertAttempt(database, { id: "attempt-history", userId: "supervisor-1", status: "PREPARED", snapshotDate: "2026-09-30" });
    insertSnapshot(database, { id: "snapshot-history", attemptId: "attempt-history", userId: "supervisor-1", status: "PREPARED", snapshotDate: "2026-09-30" });
    insertInvoiceIdentity(database, { id: "identity-history", fcnoinv: "INV-HISTORY", fckdcust: "CUST-A" });
    insertSnapshotInvoice(database, { id: "snapshot-invoice-history", snapshotId: "snapshot-history", invoiceIdentityId: "identity-history", fcnoinv: "INV-HISTORY", fckdcust: "CUST-A", amount: "100" });
    database.prepare(`INSERT INTO follow_up_activities
      (id, performed_by_user_id, customer_id, activity_at, snapshot_id, contact_version_id, contact_phone_context, contact_pic_context)
      VALUES ('activity-history', 'admin-1', 'customer-a', '2026-10-01T03:00:00.000Z', 'snapshot-history', 'contact-1', '+15550000001', 'Synthetic PIC')`).run();
    await replaceContact(contactInput({ picName: "New PIC", rawPhone: "+1 555 000 0002" }));
    expect(database.prepare(`SELECT contact_version_id, contact_phone_context, contact_pic_context FROM follow_up_activities WHERE id = 'activity-history'`).get())
      .toEqual({ contact_version_id: "contact-1", contact_phone_context: "+15550000001", contact_pic_context: "Synthetic PIC" });
  });

  it("keeps the curated contact unchanged through synthetic ERP prepare/activate cycles", async () => {
    await replaceContact(contactInput());
    const headers = [...REQUIRED_ERP_COLUMNS, "fcnmcust"];
    const workbook = (snapshotDate, outstanding) => {
      const values = { fcnoinv: "INV-ERP", fckdcust: "CUST-A", fdtgl: "01-Sep-26", fdjt: "30-Sep-26", fnthrg: outstanding, fnongkir: 0, fnpisau: 0, fndp: 0, fntbyr: 0, fnsaldo: outstanding, fcnmcust: "Synthetic Customer A" };
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, headers.map((header) => values[header])]), "ERP");
      return { bytes: XLSX.write(book, { type: "array", bookType: "xlsx" }), snapshotDate };
    };
    let importSequence = 0;
    const prepare = createPrepareErpImport({ repository: new SqlImportPreparationRepository(executor), idGenerator: () => `import-${++importSequence}` });
    const activate = createConfirmAndActivatePreparedImport({ repository: new SqlImportActivationRepository(executor), clock: { now: () => new Date("2026-10-01T08:00:00.000Z") } });
    for (const sample of [workbook("2026-09-30", 100), workbook("2026-10-01", 75)]) {
      const prepared = await prepare({ authentication: supervisor, filename: "synthetic.xlsx", workbookBytes: sample.bytes, snapshotDate: sample.snapshotDate, declaredExportRange: { startDate: "2026-09-01", endDate: sample.snapshotDate, verified: true } });
      expect(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.error)).toBe(true);
      if (!prepared.ok || prepared.value.preparedSnapshotId === null) continue;
      const activated = await activate({ authentication: supervisor, importAttemptId: prepared.value.importAttemptId, preparedSnapshotId: prepared.value.preparedSnapshotId, revisedSnapshotConfirmed: false, exportRangeConfirmed: prepared.value.exportRangeConfirmationRequired });
      expect(activated.ok, activated.ok ? "" : JSON.stringify(activated.error)).toBe(true);
    }
    expect(database.prepare(`SELECT id, version, phone_e164, is_active FROM collection_contact_versions`).all())
      .toEqual([{ id: "contact-1", version: 1, phone_e164: "+15550000001", is_active: 1 }]);
  });
});
