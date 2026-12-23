import { ROLES, type Role } from "../../domain/authorization/policy.js";
import type {
  AuthRepository,
  NewSession,
  PersistedAuthUser,
  PersistedSession,
} from "../types.js";

export type SqlValue = string | number | null;

export interface AuthSqlExecutor {
  first<T>(sql: string, parameters: readonly SqlValue[]): Promise<T | null>;
  run(sql: string, parameters: readonly SqlValue[]): Promise<Readonly<{ changes: number }>>;
}

type UserRow = {
  id: string;
  role: string;
  is_active: number;
  auth_provider: string | null;
  auth_subject: string | null;
};

type SessionRow = {
  session_id: string;
  session_user_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  resolved_user_id: string | null;
  role: string | null;
  is_active: number | null;
  auth_provider: string | null;
  auth_subject: string | null;
};

function roleFromDatabase(value: string): Role {
  if (value === ROLES.AR_ADMIN || value === ROLES.AR_SUPERVISOR) return value;
  throw new Error("Persisted user role is invalid.");
}

function mapUser(row: UserRow): PersistedAuthUser {
  return Object.freeze({
    id: row.id,
    role: roleFromDatabase(row.role),
    isActive: row.is_active === 1,
    authProvider: row.auth_provider,
    authSubject: row.auth_subject,
  });
}

const USER_COLUMNS = `
  id, role, is_active, auth_provider, auth_subject
`;

export class SqlAuthRepository implements AuthRepository {
  constructor(private readonly executor: AuthSqlExecutor) {}

  async findUserByExternalIdentity(provider: string, subject: string): Promise<PersistedAuthUser | null> {
    const row = await this.executor.first<UserRow>(`
      SELECT ${USER_COLUMNS}
      FROM users
      WHERE auth_provider = ? AND auth_subject = ?
      LIMIT 1
    `, [provider, subject]);
    return row ? mapUser(row) : null;
  }

  async findUserById(userId: string): Promise<PersistedAuthUser | null> {
    const row = await this.executor.first<UserRow>(`
      SELECT ${USER_COLUMNS}
      FROM users
      WHERE id = ?
      LIMIT 1
    `, [userId]);
    return row ? mapUser(row) : null;
  }

  async createSession(session: NewSession): Promise<void> {
    await this.executor.run(`
      INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `, [session.id, session.userId, session.tokenHash, session.createdAt, session.expiresAt]);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<PersistedSession | null> {
    const row = await this.executor.first<SessionRow>(`
      SELECT
        sessions.id AS session_id,
        sessions.user_id AS session_user_id,
        sessions.token_hash,
        sessions.created_at,
        sessions.expires_at,
        sessions.revoked_at,
        users.id AS resolved_user_id,
        users.role,
        users.is_active,
        users.auth_provider,
        users.auth_subject
      FROM auth_sessions sessions
      LEFT JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ?
      LIMIT 1
    `, [tokenHash]);

    if (!row) return null;
    const user = row.resolved_user_id === null || row.role === null || row.is_active === null
      ? null
      : mapUser({
          id: row.resolved_user_id,
          role: row.role,
          is_active: row.is_active,
          auth_provider: row.auth_provider,
          auth_subject: row.auth_subject,
        });

    return Object.freeze({
      id: row.session_id,
      userId: row.session_user_id,
      tokenHash: row.token_hash,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      user,
    });
  }

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: string): Promise<boolean> {
    const result = await this.executor.run(`
      UPDATE auth_sessions
      SET revoked_at = ?
      WHERE token_hash = ? AND revoked_at IS NULL
    `, [revokedAt, tokenHash]);
    return result.changes === 1;
  }
}
