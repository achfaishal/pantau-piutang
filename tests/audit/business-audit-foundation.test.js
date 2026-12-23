import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AUDIT_ENTITY_TYPES,
  AUDIT_ERROR_CODES,
  AUDIT_EVENT_TYPES,
  DEFAULT_AUDIT_PAGE_SIZE,
  MAX_AUDIT_PAGE_SIZE,
  SqlAuditRepository,
  createAuditService,
} from "../../src/audit/index.js";
import {
  SqlAuthRepository,
  createAuthenticationService,
} from "../../src/auth/index.js";
import { ROLES } from "../../src/domain/authorization/policy.js";
import { applyMigrations } from "../persistence/migration-test-utils.js";

const PROVIDER = "synthetic-audit-oidc";
const BASE_TIME = "2026-09-26T04:00:00.000Z";

let database;
let now;
let authenticationService;
let auditRepository;
let auditService;

function createSqliteAuthExecutor() {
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

function createSqliteAuditExecutor() {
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

function insertUser({ id, subject, role }) {
  database.prepare(`
    INSERT INTO users
      (id, auth_provider, auth_subject, display_name, role, is_active)
    VALUES (?, ?, ?, 'Synthetic Audit User', ?, 1)
  `).run(id, PROVIDER, subject, role);
}

function providerFor(subject) {
  return {
    providerId: PROVIDER,
    async verify() {
      return { provider: PROVIDER, subject };
    },
  };
}

async function authenticatedActor(subject) {
  const started = await authenticationService.startSessionFromExternalCredential(
    providerFor(subject),
    { actorUserId: "client-forged", role: ROLES.AR_SUPERVISOR },
  );
  expect(started.ok).toBe(true);
  const authentication = await authenticationService.authenticateSession(
    started.value.session.rawToken,
  );
  expect(authentication.ok).toBe(true);
  return authentication.value;
}

async function appendAt({
  actor,
  time,
  eventType,
  correlationId,
  entityType,
  entityId,
  context,
}) {
  now = new Date(time);
  const result = await auditService.recordAuditEvent({
    actor,
    eventType,
    correlationId,
    entityType,
    entityId,
    context,
  });
  expect(result.ok).toBe(true);
  return result.value;
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  now = new Date(BASE_TIME);
  authenticationService = createAuthenticationService({
    repository: new SqlAuthRepository(createSqliteAuthExecutor()),
    clock: { now: () => new Date(now) },
  });
  auditRepository = new SqlAuditRepository(createSqliteAuditExecutor());
  auditService = createAuditService({
    repository: auditRepository,
    clock: { now: () => new Date(now) },
  });
  insertUser({
    id: "user-admin-audit-test",
    subject: "subject-admin-audit-test",
    role: ROLES.AR_ADMIN,
  });
  insertUser({
    id: "user-supervisor-audit-test",
    subject: "subject-supervisor-audit-test",
    role: ROLES.AR_SUPERVISOR,
  });
});

afterEach(() => {
  database.close();
});

describe("central durable audit append", () => {
  it("persists trusted actor, controlled event, server timestamp, reference, correlation, and context", async () => {
    const actor = await authenticatedActor("subject-admin-audit-test");
    const result = await auditService.recordAuditEvent({
      actor,
      eventType: AUDIT_EVENT_TYPES.USER_ROLE_CHANGED,
      entityType: AUDIT_ENTITY_TYPES.USER,
      entityId: "user-target-test",
      correlationId: "correlation-role-change-1",
      context: {
        targetUserId: "user-target-test",
        oldRole: ROLES.AR_ADMIN,
        newRole: ROLES.AR_SUPERVISOR,
        reasonCode: "SYNTHETIC_TEST",
      },
      occurredAt: "2000-01-01T00:00:00.000Z",
      actorUserId: "client-forged",
    });

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({
      eventType: AUDIT_EVENT_TYPES.USER_ROLE_CHANGED,
      actorUserId: "user-admin-audit-test",
      actorRole: ROLES.AR_ADMIN,
      occurredAt: BASE_TIME,
      outcome: "RECORDED",
      correlationId: "correlation-role-change-1",
      entityType: AUDIT_ENTITY_TYPES.USER,
      entityId: "user-target-test",
    });

    const stored = database.prepare(`
      SELECT actor_user_id, actor_role, event_type, occurred_at, metadata_json
      FROM audit_events
    `).get();
    expect(stored.actor_user_id).toBe("user-admin-audit-test");
    expect(stored.actor_role).toBe(ROLES.AR_ADMIN);
    expect(stored.event_type).toBe(AUDIT_EVENT_TYPES.USER_ROLE_CHANGED);
    expect(stored.occurred_at).toBe(BASE_TIME);
    expect(JSON.parse(stored.metadata_json)).toEqual({
      targetUserId: "user-target-test",
      oldRole: ROLES.AR_ADMIN,
      newRole: ROLES.AR_SUPERVISOR,
      reasonCode: "SYNTHETIC_TEST",
    });
  });

  it.each(Object.values(AUDIT_EVENT_TYPES))("accepts controlled event type %s", async (eventType) => {
    const actor = await authenticatedActor("subject-supervisor-audit-test");
    const result = await auditService.recordAuditEvent({ actor, eventType });

    expect(result.ok).toBe(true);
    expect(result.value.eventType).toBe(eventType);
  });

  it("rejects unsupported event types without persisting a row", async () => {
    const actor = await authenticatedActor("subject-admin-audit-test");
    const result = await auditService.recordAuditEvent({
      actor,
      eventType: "ARBITRARY_EVENT",
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUDIT_ERROR_CODES.INVALID_EVENT);
    expect(database.prepare("SELECT COUNT(*) AS count FROM audit_events").get()).toEqual({ count: 0 });
  });

  it("rejects forged actors and ignores client actor fields when a trusted actor is present", async () => {
    const forged = await auditService.recordAuditEvent({
      actor: {
        userId: "user-supervisor-audit-test",
        role: ROLES.AR_SUPERVISOR,
        externalProvider: PROVIDER,
        externalSubject: "subject-supervisor-audit-test",
      },
      eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
    });
    const actor = await authenticatedActor("subject-admin-audit-test");
    const trusted = await auditService.recordAuditEvent({
      actor,
      actorUserId: "user-supervisor-audit-test",
      actorRole: ROLES.AR_SUPERVISOR,
      eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
    });

    expect(forged.ok).toBe(false);
    expect(forged.error.code).toBe(AUDIT_ERROR_CODES.INVALID_ACTOR);
    expect(trusted.ok).toBe(true);
    expect(trusted.value.actorUserId).toBe("user-admin-audit-test");
    expect(trusted.value.actorRole).toBe(ROLES.AR_ADMIN);
  });

  it("returns a sanitized write failure if the authenticated actor no longer exists", async () => {
    const mapped = await authenticationService.authenticateExternalCredential(
      providerFor("subject-admin-audit-test"),
      "verified-credential",
    );
    expect(mapped.ok).toBe(true);
    database.prepare("DELETE FROM users WHERE id = 'user-admin-audit-test'").run();

    const result = await auditService.recordAuditEvent({
      actor: mapped.value,
      eventType: AUDIT_EVENT_TYPES.FOLLOW_UP_RECORDED,
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUDIT_ERROR_CODES.WRITE_FAILED);
    expect(result.error.message).not.toMatch(/foreign key|sqlite|sql/i);
  });

  it("allows both persisted business roles to appear as actors without re-authorizing the action", async () => {
    const admin = await authenticatedActor("subject-admin-audit-test");
    const supervisor = await authenticatedActor("subject-supervisor-audit-test");
    await auditService.recordAuditEvent({
      actor: admin,
      eventType: AUDIT_EVENT_TYPES.SUPERVISORY_OVERRIDE_PERFORMED,
    });
    await auditService.recordAuditEvent({
      actor: supervisor,
      eventType: AUDIT_EVENT_TYPES.SUPERVISORY_OVERRIDE_PERFORMED,
    });

    expect(database.prepare(`
      SELECT actor_role FROM audit_events ORDER BY actor_role
    `).all()).toEqual([
      { actor_role: ROLES.AR_ADMIN },
      { actor_role: ROLES.AR_SUPERVISOR },
    ]);
  });
});

describe("audit context minimization and append-only behavior", () => {
  it("round-trips allowed flat business context", async () => {
    const actor = await authenticatedActor("subject-supervisor-audit-test");
    const recorded = await auditService.recordAuditEvent({
      actor,
      eventType: AUDIT_EVENT_TYPES.FOLLOW_UP_CORRECTED,
      entityType: AUDIT_ENTITY_TYPES.FOLLOW_UP_ACTIVITY,
      entityId: "follow-up-activity-test",
      context: {
        previousFollowUpResultId: "follow-up-result-before",
        correctedFollowUpResultId: "follow-up-result-after",
        reasonCode: "SYNTHETIC_CORRECTION",
      },
    });
    expect(recorded.ok).toBe(true);

    const listed = await auditService.listAuditEvents({
      entityType: AUDIT_ENTITY_TYPES.FOLLOW_UP_ACTIVITY,
      entityId: "follow-up-activity-test",
    });
    expect(listed.ok).toBe(true);
    expect(listed.value.items[0].context).toEqual({
      previousFollowUpResultId: "follow-up-result-before",
      correctedFollowUpResultId: "follow-up-result-after",
      reasonCode: "SYNTHETIC_CORRECTION",
    });
  });

  it.each([
    { sessionToken: "secret-session-token" },
    { cookie: "secret-cookie" },
    { rawCredential: "secret-credential" },
    { phoneNumber: "synthetic-phone" },
    { reasonCode: { nested: "not-allowed" } },
  ])("rejects unsupported or secret-shaped context %#", async (context) => {
    const actor = await authenticatedActor("subject-admin-audit-test");
    const result = await auditService.recordAuditEvent({
      actor,
      eventType: AUDIT_EVENT_TYPES.IMPORT_REJECTED,
      context,
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUDIT_ERROR_CODES.INVALID_EVENT);
    expect(database.prepare("SELECT COUNT(*) AS count FROM audit_events").get()).toEqual({ count: 0 });
  });

  it("exposes append/list only and preserves database update/delete guards", async () => {
    const actor = await authenticatedActor("subject-admin-audit-test");
    const recorded = await auditService.recordAuditEvent({
      actor,
      eventType: AUDIT_EVENT_TYPES.IMPORT_ACCEPTED,
    });
    expect(recorded.ok).toBe(true);

    expect(auditRepository.update).toBeUndefined();
    expect(auditRepository.delete).toBeUndefined();
    expect(() => database.prepare("UPDATE audit_events SET outcome = 'CHANGED'").run()).toThrow();
    expect(() => database.prepare("DELETE FROM audit_events").run()).toThrow();
  });
});

describe("bounded audit investigation query", () => {
  async function seedInvestigationEvents() {
    const admin = await authenticatedActor("subject-admin-audit-test");
    const supervisor = await authenticatedActor("subject-supervisor-audit-test");
    await appendAt({
      actor: admin,
      time: "2026-09-26T04:00:00.000Z",
      eventType: AUDIT_EVENT_TYPES.IMPORT_ACCEPTED,
      correlationId: "correlation-a",
      entityType: AUDIT_ENTITY_TYPES.IMPORT_ATTEMPT,
      entityId: "import-attempt-a",
    });
    await appendAt({
      actor: supervisor,
      time: "2026-09-26T05:00:00.000Z",
      eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
      correlationId: "correlation-b",
      entityType: AUDIT_ENTITY_TYPES.CUSTOMER,
      entityId: "customer-test",
    });
    await appendAt({
      actor: admin,
      time: "2026-09-26T06:00:00.000Z",
      eventType: AUDIT_EVENT_TYPES.FOLLOW_UP_RECORDED,
      correlationId: "correlation-a",
      entityType: AUDIT_ENTITY_TYPES.FOLLOW_UP_ACTIVITY,
      entityId: "follow-up-test",
    });
    await appendAt({
      actor: supervisor,
      time: "2026-09-26T07:00:00.000Z",
      eventType: AUDIT_EVENT_TYPES.USER_ROLE_CHANGED,
      correlationId: "correlation-c",
      entityType: AUDIT_ENTITY_TYPES.USER,
      entityId: "user-target-test",
    });
  }

  it("filters by actor, event type, entity, correlation, and inclusive time range", async () => {
    await seedInvestigationEvents();

    const byActor = await auditService.listAuditEvents({ actorUserId: "user-admin-audit-test" });
    const byType = await auditService.listAuditEvents({ eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED });
    const byEntity = await auditService.listAuditEvents({
      entityType: AUDIT_ENTITY_TYPES.USER,
      entityId: "user-target-test",
    });
    const byCorrelation = await auditService.listAuditEvents({ correlationId: "correlation-a" });
    const byTime = await auditService.listAuditEvents({
      occurredFrom: "2026-09-26T05:00:00.000Z",
      occurredTo: "2026-09-26T06:00:00.000Z",
    });

    expect(byActor.value.items).toHaveLength(2);
    expect(byType.value.items.map((event) => event.eventType)).toEqual([
      AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
    ]);
    expect(byEntity.value.items.map((event) => event.entityId)).toEqual(["user-target-test"]);
    expect(byCorrelation.value.items).toHaveLength(2);
    expect(byTime.value.items.map((event) => event.occurredAt)).toEqual([
      "2026-09-26T06:00:00.000Z",
      "2026-09-26T05:00:00.000Z",
    ]);
  });

  it("orders newest first and applies bounded limit/offset pagination", async () => {
    await seedInvestigationEvents();

    const all = await auditService.listAuditEvents();
    const page = await auditService.listAuditEvents({ limit: 2, offset: 1 });
    const bounded = await auditService.listAuditEvents({ limit: 999 });

    expect(all.value.limit).toBe(DEFAULT_AUDIT_PAGE_SIZE);
    expect(all.value.items.map((event) => event.occurredAt)).toEqual([
      "2026-09-26T07:00:00.000Z",
      "2026-09-26T06:00:00.000Z",
      "2026-09-26T05:00:00.000Z",
      "2026-09-26T04:00:00.000Z",
    ]);
    expect(page.value.offset).toBe(1);
    expect(page.value.items.map((event) => event.occurredAt)).toEqual([
      "2026-09-26T06:00:00.000Z",
      "2026-09-26T05:00:00.000Z",
    ]);
    expect(bounded.value.limit).toBe(MAX_AUDIT_PAGE_SIZE);
  });

  it("rejects malformed or unbounded query input", async () => {
    const invalidEvent = await auditService.listAuditEvents({ eventType: "UNKNOWN_EVENT" });
    const invalidTime = await auditService.listAuditEvents({ occurredFrom: "not-a-time" });
    const invalidOffset = await auditService.listAuditEvents({ offset: -1 });

    for (const result of [invalidEvent, invalidTime, invalidOffset]) {
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe(AUDIT_ERROR_CODES.INVALID_QUERY);
    }
  });
});
