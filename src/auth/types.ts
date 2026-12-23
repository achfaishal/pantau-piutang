import type { Role } from "../domain/authorization/policy.js";

export type ExternalIdentity = Readonly<{
  provider: string;
  subject: string;
  displayName?: string;
  email?: string;
}>;

export interface IdentityProviderAdapter {
  readonly providerId: string;
  verify(credential: unknown): Promise<ExternalIdentity | null>;
}

export type AuthenticatedUser = Readonly<{
  userId: string;
  role: Role;
  externalProvider: string;
  externalSubject: string;
}>;

export type PersistedAuthUser = Readonly<{
  id: string;
  role: Role;
  isActive: boolean;
  authProvider: string | null;
  authSubject: string | null;
}>;

export type PersistedSession = Readonly<{
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  user: PersistedAuthUser | null;
}>;

export type NewSession = Readonly<{
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
}>;

export interface AuthRepository {
  findUserByExternalIdentity(provider: string, subject: string): Promise<PersistedAuthUser | null>;
  findUserById(userId: string): Promise<PersistedAuthUser | null>;
  createSession(session: NewSession): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<PersistedSession | null>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: string): Promise<boolean>;
}

export interface AuthClock {
  now(): Date;
}
