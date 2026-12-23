import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AUTH_ERROR_CODES,
  SqlAuthRepository,
  createAuthenticationService,
} from "../../src/auth/index.js";
import { createAuthenticatedUserContext } from "../../src/auth/authenticated-user-context.js";
import {
  AUTHORIZATION_ERROR_CODES,
  authorizationHttpStatus,
  authorize,
  requireCapability,
} from "../../src/authorization/index.js";
import {
  CAPABILITIES,
  ROLES,
} from "../../src/domain/authorization/policy.js";
import { applyMigrations } from "../persistence/migration-test-utils.js";

const MATRIX_CASES = [
  [ROLES.AR_ADMIN, CAPABILITIES.ERP_UPLOAD, true],
  [ROLES.AR_ADMIN, CAPABILITIES.REVISED_SNAPSHOT_CONFIRM, true],
  [ROLES.AR_ADMIN, CAPABILITIES.CONTACT_EDIT, false],
  [ROLES.AR_ADMIN, CAPABILITIES.FOLLOW_UP_RECORD, true],
  [ROLES.AR_ADMIN, CAPABILITIES.FOLLOW_UP_CORRECT, true],
  [ROLES.AR_ADMIN, CAPABILITIES.USER_ROLE_MANAGE, false],
  [ROLES.AR_ADMIN, CAPABILITIES.SUPERVISORY_OVERRIDE, true],
  [ROLES.AR_ADMIN, CAPABILITIES.OTHER_SENSITIVE_ACTION, false],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.ERP_UPLOAD, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.REVISED_SNAPSHOT_CONFIRM, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.CONTACT_EDIT, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.FOLLOW_UP_RECORD, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.FOLLOW_UP_CORRECT, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.USER_ROLE_MANAGE, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.SUPERVISORY_OVERRIDE, true],
  [ROLES.AR_SUPERVISOR, CAPABILITIES.OTHER_SENSITIVE_ACTION, true],
];

function authenticatedUser(role) {
  return createAuthenticatedUserContext({
    userId: `user-${role.toLowerCase()}`,
    role,
    externalProvider: "synthetic-oidc",
    externalSubject: `subject-${role.toLowerCase()}`,
  });
}

describe("central AUTH-01 authorization service", () => {
  it.each(MATRIX_CASES)(
    "%s + %s explicitly resolves allowed=%s",
    (role, capability, expected) => {
      const result = authorize(authenticatedUser(role), capability);

      expect(result.ok).toBe(expected);
      if (expected) {
        expect(result.value).toEqual({
          userId: `user-${role.toLowerCase()}`,
          role,
          capability,
          allowed: true,
        });
      } else {
        expect(result.error.code).toBe(AUTHORIZATION_ERROR_CODES.FORBIDDEN);
        expect(result.decision).toMatchObject({ role, capability, allowed: false });
      }
    },
  );

  it("distinguishes unauthenticated from authenticated-but-forbidden", () => {
    const unauthenticated = authorize(null, CAPABILITIES.ERP_UPLOAD);
    const forbidden = authorize(
      authenticatedUser(ROLES.AR_ADMIN),
      CAPABILITIES.CONTACT_EDIT,
    );

    expect(unauthenticated.ok).toBe(false);
    expect(unauthenticated.error.code).toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);
    expect(authorizationHttpStatus(unauthenticated)).toBe(401);
    expect(forbidden.ok).toBe(false);
    expect(forbidden.error.code).toBe(AUTHORIZATION_ERROR_CODES.FORBIDDEN);
    expect(authorizationHttpStatus(forbidden)).toBe(403);
  });

  it("fails closed for unknown roles and unknown capabilities", () => {
    const unknownRole = authorize(
      { ...authenticatedUser(ROLES.AR_ADMIN), role: "UNKNOWN_ROLE" },
      CAPABILITIES.ERP_UPLOAD,
    );
    const unknownCapability = authorize(
      authenticatedUser(ROLES.AR_SUPERVISOR),
      "UNKNOWN_CAPABILITY",
    );

    expect(unknownRole.ok).toBe(false);
    expect(unknownRole.error.code).toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);
    expect(unknownCapability.ok).toBe(false);
    expect(unknownCapability.error.code).toBe(AUTHORIZATION_ERROR_CODES.FORBIDDEN);
  });

  it("does not use client role or capability claims", () => {
    const authenticated = authenticatedUser(ROLES.AR_ADMIN);
    const untrustedRequest = {
      role: ROLES.AR_SUPERVISOR,
      capability: CAPABILITIES.OTHER_SENSITIVE_ACTION,
    };

    const result = authorize(authenticated, CAPABILITIES.CONTACT_EDIT);
    const forgedContext = authorize(
      {
        userId: "user-forged",
        role: ROLES.AR_SUPERVISOR,
        externalProvider: "client-claim",
        externalSubject: "client-claim",
      },
      CAPABILITIES.CONTACT_EDIT,
    );

    expect(untrustedRequest.role).toBe(ROLES.AR_SUPERVISOR);
    expect(result.ok).toBe(false);
    expect(result.decision).toMatchObject({
      role: ROLES.AR_ADMIN,
      capability: CAPABILITIES.CONTACT_EDIT,
      allowed: false,
    });
    expect(forgedContext.ok).toBe(false);
    expect(forgedContext.error.code).toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);
  });
});

describe("opaque session to centralized authorization chain", () => {
  let database;
  let authenticationService;

  function sqliteExecutor() {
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

  function insertUser({ id, role, subject, active = 1 }) {
    database.prepare(`
      INSERT INTO users
        (id, auth_provider, auth_subject, display_name, role, is_active)
      VALUES (?, 'synthetic-oidc', ?, 'Synthetic Authorization User', ?, ?)
    `).run(id, subject, role, active);
  }

  function providerFor(subject) {
    return {
      providerId: "synthetic-oidc",
      async verify() {
        return { provider: "synthetic-oidc", subject };
      },
    };
  }

  async function authenticatedSession(subject) {
    const started = await authenticationService.startSessionFromExternalCredential(
      providerFor(subject),
      { role: ROLES.AR_SUPERVISOR, capability: CAPABILITIES.CONTACT_EDIT },
    );
    expect(started.ok).toBe(true);
    return authenticationService.authenticateSession(started.value.session.rawToken);
  }

  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    applyMigrations(database);
    const repository = new SqlAuthRepository(sqliteExecutor());
    authenticationService = createAuthenticationService({
      repository,
      clock: { now: () => new Date("2026-09-26T03:00:00.000Z") },
    });
    insertUser({
      id: "user-admin-test",
      role: ROLES.AR_ADMIN,
      subject: "subject-admin-test",
    });
    insertUser({
      id: "user-supervisor-test",
      role: ROLES.AR_SUPERVISOR,
      subject: "subject-supervisor-test",
    });
  });

  afterEach(() => {
    database.close();
  });

  it("uses the persisted AR_ADMIN role for allow and deny decisions", async () => {
    const authentication = await authenticatedSession("subject-admin-test");

    expect(requireCapability(authentication, CAPABILITIES.ERP_UPLOAD).ok).toBe(true);
    expect(requireCapability(authentication, CAPABILITIES.CONTACT_EDIT).ok).toBe(false);
    expect(requireCapability(authentication, CAPABILITIES.USER_ROLE_MANAGE).ok).toBe(false);
    expect(requireCapability(authentication, CAPABILITIES.SUPERVISORY_OVERRIDE).ok).toBe(true);
  });

  it("uses the persisted AR_SUPERVISOR role for supervisor decisions", async () => {
    const authentication = await authenticatedSession("subject-supervisor-test");

    expect(requireCapability(authentication, CAPABILITIES.CONTACT_EDIT).ok).toBe(true);
    expect(requireCapability(authentication, CAPABILITIES.USER_ROLE_MANAGE).ok).toBe(true);
    expect(requireCapability(authentication, CAPABILITIES.SUPERVISORY_OVERRIDE).ok).toBe(true);
  });

  it("does not let spoofed credential claims elevate an AR_ADMIN session", async () => {
    const authentication = await authenticatedSession("subject-admin-test");

    expect(authentication.ok).toBe(true);
    expect(authentication.value.role).toBe(ROLES.AR_ADMIN);
    const result = requireCapability(authentication, CAPABILITIES.CONTACT_EDIT);
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUTHORIZATION_ERROR_CODES.FORBIDDEN);
  });

  it("keeps inactive-user rejection in authentication and maps it to 401 semantics", async () => {
    const started = await authenticationService.startSessionFromExternalCredential(
      providerFor("subject-admin-test"),
      "verified-credential",
    );
    expect(started.ok).toBe(true);
    database.prepare("UPDATE users SET is_active = 0 WHERE id = 'user-admin-test'").run();

    const authentication = await authenticationService.authenticateSession(
      started.value.session.rawToken,
    );
    const authorization = requireCapability(authentication, CAPABILITIES.ERP_UPLOAD);

    expect(authentication.ok).toBe(false);
    expect(authentication.error.code).toBe(AUTH_ERROR_CODES.USER_INACTIVE);
    expect(authorization.ok).toBe(false);
    expect(authorization.error.code).toBe(AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED);
    expect(authorizationHttpStatus(authorization)).toBe(401);
  });
});
