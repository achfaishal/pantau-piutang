import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AUTH_ERROR_CODES,
  DEFAULT_SESSION_DURATION_MS,
  SqlAuthRepository,
  authenticateCookieSession,
  createAuthenticationService,
  hashSessionToken,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
  sessionCookiePolicy,
} from "../../src/auth/index.js";
import {
  LEGACY_TABLES,
  V2_TABLES,
  applyMigrations,
} from "../persistence/migration-test-utils.js";

const BASE_TIME = "2026-09-26T02:00:00.000Z";
const TEST_PROVIDER = "synthetic-oidc";

let database;
let now;
let repository;
let service;

function createSqliteExecutor(sqliteDatabase) {
  return {
    async first(sql, parameters) {
      return sqliteDatabase.prepare(sql).get(...parameters) ?? null;
    },
    async run(sql, parameters) {
      const result = sqliteDatabase.prepare(sql).run(...parameters);
      return { changes: Number(result.changes) };
    },
  };
}

function insertAuthUser({
  id = "user-admin-test",
  role = "AR_ADMIN",
  provider = TEST_PROVIDER,
  subject = "subject-admin-test",
  active = 1,
  displayName = "Synthetic Admin",
} = {}) {
  database.prepare(`
    INSERT INTO users
      (id, auth_provider, auth_subject, display_name, role, is_active)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, provider, subject, displayName, role, active);
}

function testProvider({ acceptedCredential = "verified-credential", identity } = {}) {
  return {
    providerId: TEST_PROVIDER,
    async verify(credential) {
      if (credential !== acceptedCredential) return null;
      return identity ?? {
        provider: TEST_PROVIDER,
        subject: "subject-admin-test",
        displayName: "Ignored Provider Display",
        email: "synthetic@example.invalid",
      };
    },
  };
}

async function authenticate(provider = testProvider(), credential = "verified-credential") {
  const result = await service.authenticateExternalCredential(provider, credential);
  expect(result.ok).toBe(true);
  return result.value;
}

async function issueSession() {
  const result = await service.startSessionFromExternalCredential(
    testProvider(),
    "verified-credential",
  );
  expect(result.ok).toBe(true);
  return result.value.session;
}

beforeEach(() => {
  database = new DatabaseSync(":memory:");
  applyMigrations(database);
  now = new Date(BASE_TIME);
  repository = new SqlAuthRepository(createSqliteExecutor(database));
  service = createAuthenticationService({
    repository,
    clock: { now: () => new Date(now) },
  });
});

afterEach(() => {
  database.close();
});

describe("provider-neutral identity mapping", () => {
  it("maps only a verified provider and exact subject to the persisted user", async () => {
    insertAuthUser();

    const result = await service.authenticateExternalCredential(testProvider(), "verified-credential");

    expect(result).toEqual({
      ok: true,
      value: {
        userId: "user-admin-test",
        role: "AR_ADMIN",
        externalProvider: TEST_PROVIDER,
        externalSubject: "subject-admin-test",
      },
    });
  });

  it("rejects unknown mappings and never substitutes display name or email", async () => {
    insertAuthUser({ displayName: "Same Synthetic Display" });
    const provider = testProvider({
      identity: {
        provider: TEST_PROVIDER,
        subject: "unknown-subject",
        displayName: "Same Synthetic Display",
        email: "synthetic@example.invalid",
      },
    });

    const result = await service.authenticateExternalCredential(provider, "verified-credential");

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUTH_ERROR_CODES.IDENTITY_UNMAPPED);
    expect(database.prepare("SELECT COUNT(*) AS count FROM users").get()).toEqual({ count: 1 });
  });

  it("fails closed when the provider rejects or returns a mismatched provider", async () => {
    insertAuthUser();

    const rejected = await service.authenticateExternalCredential(testProvider(), "client-assertion-only");
    const mismatched = await service.authenticateExternalCredential(testProvider({
      identity: { provider: "different-provider", subject: "subject-admin-test" },
    }), "verified-credential");

    expect(rejected.ok).toBe(false);
    expect(rejected.error.code).toBe(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED);
    expect(mismatched.ok).toBe(false);
    expect(mismatched.error.code).toBe(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED);
  });

  it("ignores client-supplied user and role claims in favor of provider identity and persisted role", async () => {
    insertAuthUser();
    const credential = {
      userId: "user-supervisor-test",
      role: "AR_SUPERVISOR",
      provider: TEST_PROVIDER,
      subject: "subject-supervisor-test",
    };
    const provider = {
      providerId: TEST_PROVIDER,
      async verify(received) {
        expect(received).toBe(credential);
        return { provider: TEST_PROVIDER, subject: "subject-admin-test" };
      },
    };

    const result = await service.authenticateExternalCredential(provider, credential);

    expect(result.ok).toBe(true);
    expect(result.value.userId).toBe("user-admin-test");
    expect(result.value.role).toBe("AR_ADMIN");
  });

  it.each([
    ["user-admin-test", "subject-admin-test", "AR_ADMIN"],
    ["user-supervisor-test", "subject-supervisor-test", "AR_SUPERVISOR"],
  ])("returns persisted role context for %s", async (id, subject, role) => {
    insertAuthUser({ id, subject, role });
    const provider = testProvider({ identity: { provider: TEST_PROVIDER, subject } });

    const result = await service.authenticateExternalCredential(provider, "verified-credential");

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ userId: id, role });
  });
});

describe("opaque session lifecycle", () => {
  it("creates a secure opaque token while persisting only its digest", async () => {
    insertAuthUser();
    const first = await issueSession();
    const secondResult = await service.startSessionFromExternalCredential(
      testProvider(),
      "verified-credential",
    );
    expect(secondResult.ok).toBe(true);
    const second = secondResult.value.session;

    expect(first.rawToken).toMatch(/^[0-9a-f]{64}$/);
    expect(second.rawToken).toMatch(/^[0-9a-f]{64}$/);
    expect(first.rawToken).not.toBe(second.rawToken);
    expect(first.expiresAt).toBe(new Date(now.getTime() + DEFAULT_SESSION_DURATION_MS).toISOString());

    const stored = database.prepare(`
      SELECT user_id, token_hash, created_at, expires_at
      FROM auth_sessions WHERE id = ?
    `).get(first.sessionId);
    expect(stored.user_id).toBe("user-admin-test");
    expect(stored.token_hash).toBe(await hashSessionToken(first.rawToken));
    expect(stored.token_hash).not.toBe(first.rawToken);
    expect(JSON.stringify(stored)).not.toContain(first.rawToken);
  });

  it("resolves a valid token to the intended internal user", async () => {
    insertAuthUser();
    const session = await issueSession();

    const result = await service.authenticateSession(session.rawToken);

    expect(result).toEqual({
      ok: true,
      value: {
        userId: "user-admin-test",
        role: "AR_ADMIN",
        externalProvider: TEST_PROVIDER,
        externalSubject: "subject-admin-test",
      },
    });
  });

  it("rejects missing, malformed, and unknown tokens", async () => {
    insertAuthUser();

    const missing = await service.authenticateSession(null);
    const malformed = await service.authenticateSession("client-user-id");
    const invalid = await service.authenticateSession("0".repeat(64));

    expect(missing.ok).toBe(false);
    expect(missing.error.code).toBe(AUTH_ERROR_CODES.MISSING_SESSION);
    expect(malformed.ok).toBe(false);
    expect(malformed.error.code).toBe(AUTH_ERROR_CODES.INVALID_SESSION);
    expect(invalid.ok).toBe(false);
    expect(invalid.error.code).toBe(AUTH_ERROR_CODES.INVALID_SESSION);
  });

  it("rejects a session at absolute expiry without sliding it", async () => {
    insertAuthUser();
    const session = await issueSession();
    now = new Date(session.expiresAt);

    const result = await service.authenticateSession(session.rawToken);

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUTH_ERROR_CODES.EXPIRED_SESSION);
    expect(database.prepare("SELECT expires_at FROM auth_sessions WHERE id = ?").get(session.sessionId)).toEqual({
      expires_at: session.expiresAt,
    });
  });

  it("supports explicit revocation and rejects the revoked session", async () => {
    insertAuthUser();
    const session = await issueSession();

    const revoked = await service.revokeSession(session.rawToken);
    const authenticated = await service.authenticateSession(session.rawToken);

    expect(revoked).toEqual({ ok: true, value: true });
    expect(authenticated.ok).toBe(false);
    expect(authenticated.error.code).toBe(AUTH_ERROR_CODES.REVOKED_SESSION);
    expect(database.prepare("SELECT revoked_at FROM auth_sessions WHERE id = ?").get(session.sessionId)).toEqual({
      revoked_at: BASE_TIME,
    });
  });

  it("rejects an otherwise valid session after the user becomes inactive", async () => {
    insertAuthUser();
    const session = await issueSession();
    database.prepare("UPDATE users SET is_active = 0 WHERE id = 'user-admin-test'").run();

    const result = await service.authenticateSession(session.rawToken);

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUTH_ERROR_CODES.USER_INACTIVE);
  });

  it("does not expose session issuance from a client-supplied user id or role", async () => {
    insertAuthUser();
    const credential = { userId: "user-admin-test", role: "AR_SUPERVISOR" };
    const result = await service.startSessionFromExternalCredential(
      testProvider(),
      credential,
    );

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED);
    expect(database.prepare("SELECT COUNT(*) AS count FROM auth_sessions").get()).toEqual({ count: 0 });
  });
});

describe("cookie and request boundary", () => {
  it("uses explicit production cookie security properties", () => {
    const policy = sessionCookiePolicy("production");
    const cookie = serializeSessionCookie("a".repeat(64), new Date("2026-09-26T10:00:00.000Z"), policy);
    const expired = serializeExpiredSessionCookie(policy);

    expect(policy).toEqual({
      name: "__Host-pantau-piutang-session",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
    });
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Domain=");
    expect(expired).toContain("Max-Age=0");
    expect(expired).not.toContain("Domain=");
  });

  it("isolates the explicit non-Secure localhost policy from production", () => {
    const local = sessionCookiePolicy("local-development");
    const production = sessionCookiePolicy("production");

    expect(local.secure).toBe(false);
    expect(local.name).toBe("pantau-piutang-session-local");
    expect(production.secure).toBe(true);
    expect(production.name.startsWith("__Host-")).toBe(true);
  });

  it("authenticates from the configured cookie name only", async () => {
    insertAuthUser();
    const session = await issueSession();
    const policy = sessionCookiePolicy("production");

    const valid = await authenticateCookieSession(
      `unrelated=value; ${policy.name}=${session.rawToken}`,
      policy,
      service,
    );
    const spoofedName = await authenticateCookieSession(
      `client_user_id=user-admin-test; role=AR_SUPERVISOR`,
      policy,
      service,
    );

    expect(valid.ok).toBe(true);
    expect(spoofedName.ok).toBe(false);
    expect(spoofedName.error.code).toBe(AUTH_ERROR_CODES.MISSING_SESSION);
  });
});

describe("auth session migration integrity", () => {
  it("preserves legacy and v2 tables while adding auth_sessions", () => {
    const names = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name);

    for (const table of [...LEGACY_TABLES, ...V2_TABLES]) expect(names).toContain(table);
    expect(names).toContain("auth_sessions");
  });

  it("enforces user FK, digest shape, expiry ordering, and restrictive deletion", () => {
    const validHash = "a".repeat(64);
    expect(() => database.prepare(`
      INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at)
      VALUES ('session-unknown', 'unknown-user', ?, ?, ?)
    `).run(validHash, BASE_TIME, "2026-09-26T10:00:00.000Z")).toThrow();

    insertAuthUser();
    expect(() => database.prepare(`
      INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at)
      VALUES ('session-bad-hash', 'user-admin-test', 'raw-token', ?, ?)
    `).run(BASE_TIME, "2026-09-26T10:00:00.000Z")).toThrow();
    expect(() => database.prepare(`
      INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at)
      VALUES ('session-bad-expiry', 'user-admin-test', ?, ?, ?)
    `).run(validHash, BASE_TIME, BASE_TIME)).toThrow();

    database.prepare(`
      INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at)
      VALUES ('session-valid', 'user-admin-test', ?, ?, ?)
    `).run(validHash, BASE_TIME, "2026-09-26T10:00:00.000Z");
    expect(() => database.prepare("DELETE FROM users WHERE id = 'user-admin-test'").run()).toThrow();
  });
});
