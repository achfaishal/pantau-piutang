import { ROLES, type Role } from "../domain/authorization/policy.js";
import { AUTH_ERROR_CODES, authFailure, authSuccess, type AuthResult } from "./auth-result.js";
import { createAuthenticatedUserContext } from "./authenticated-user-context.js";
import { DEFAULT_SESSION_DURATION_MS } from "./session-config.js";
import { createSecureSessionId, createSecureSessionToken, hashSessionToken } from "./session-crypto.js";
import type {
  AuthClock,
  AuthenticatedUser,
  AuthRepository,
  IdentityProviderAdapter,
  PersistedAuthUser,
} from "./types.js";

const SYSTEM_CLOCK: AuthClock = Object.freeze({ now: () => new Date() });

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

function isRole(value: unknown): value is Role {
  return value === ROLES.AR_ADMIN || value === ROLES.AR_SUPERVISOR;
}

function isSessionToken(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function toAuthenticatedUser(user: PersistedAuthUser): AuthenticatedUser | null {
  if (
    !isRole(user.role) ||
    !isNonBlank(user.authProvider) ||
    !isNonBlank(user.authSubject)
  ) {
    return null;
  }
  return createAuthenticatedUserContext({
    userId: user.id,
    role: user.role,
    externalProvider: user.authProvider,
    externalSubject: user.authSubject,
  });
}

export type CreatedSession = Readonly<{
  sessionId: string;
  rawToken: string;
  expiresAt: string;
}>;

export type StartedSession = Readonly<{
  user: AuthenticatedUser;
  session: CreatedSession;
}>;

export type AuthenticationServiceOptions = Readonly<{
  repository: AuthRepository;
  clock?: AuthClock;
  sessionDurationMs?: number;
  cryptoApi?: Crypto;
}>;

export function createAuthenticationService(options: AuthenticationServiceOptions) {
  const repository = options.repository;
  const clock = options.clock ?? SYSTEM_CLOCK;
  const duration = options.sessionDurationMs ?? DEFAULT_SESSION_DURATION_MS;
  const cryptoApi = options.cryptoApi ?? globalThis.crypto;

  if (!Number.isSafeInteger(duration) || duration <= 0) {
    throw new TypeError("Session duration must be a positive safe integer.");
  }

  async function authenticateExternalCredential(
    provider: IdentityProviderAdapter,
    credential: unknown,
  ): Promise<AuthResult<AuthenticatedUser>> {
    let identity;
    try {
      identity = await provider.verify(credential);
    } catch {
      return authFailure(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED, "External identity could not be verified.");
    }
    if (
      !identity ||
      !isNonBlank(provider.providerId) ||
      identity.provider !== provider.providerId ||
      !isNonBlank(identity.subject)
    ) {
      return authFailure(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED, "External identity could not be verified.");
    }

    const user = await repository.findUserByExternalIdentity(identity.provider, identity.subject);
    if (!user) {
      return authFailure(AUTH_ERROR_CODES.IDENTITY_UNMAPPED, "External identity is not mapped to an application user.");
    }
    if (!user.isActive) {
      return authFailure(AUTH_ERROR_CODES.USER_INACTIVE, "Application user is inactive.");
    }

    const authenticatedUser = toAuthenticatedUser(user);
    if (!authenticatedUser) {
      return authFailure(AUTH_ERROR_CODES.USER_NOT_FOUND, "Application user identity is incomplete.");
    }
    return authSuccess(authenticatedUser);
  }

  async function createSession(authenticatedUser: AuthenticatedUser): Promise<AuthResult<CreatedSession>> {
    const user = await repository.findUserById(authenticatedUser.userId);
    if (!user) return authFailure(AUTH_ERROR_CODES.USER_NOT_FOUND, "Application user was not found.");
    if (!user.isActive) return authFailure(AUTH_ERROR_CODES.USER_INACTIVE, "Application user is inactive.");
    if (
      user.role !== authenticatedUser.role ||
      user.authProvider !== authenticatedUser.externalProvider ||
      user.authSubject !== authenticatedUser.externalSubject
    ) {
      return authFailure(AUTH_ERROR_CODES.IDENTITY_UNVERIFIED, "Authenticated identity no longer matches the user.");
    }

    const createdAtDate = clock.now();
    const expiresAtDate = new Date(createdAtDate.getTime() + duration);
    const rawToken = createSecureSessionToken(cryptoApi);
    const tokenHash = await hashSessionToken(rawToken, cryptoApi);
    const sessionId = createSecureSessionId(cryptoApi);
    const createdAt = createdAtDate.toISOString();
    const expiresAt = expiresAtDate.toISOString();

    await repository.createSession({
      id: sessionId,
      userId: user.id,
      tokenHash,
      createdAt,
      expiresAt,
    });

    return authSuccess(Object.freeze({ sessionId, rawToken, expiresAt }));
  }

  async function startSessionFromExternalCredential(
    provider: IdentityProviderAdapter,
    credential: unknown,
  ): Promise<AuthResult<StartedSession>> {
    const identityResult = await authenticateExternalCredential(provider, credential);
    if (!identityResult.ok) return identityResult;

    const sessionResult = await createSession(identityResult.value);
    if (!sessionResult.ok) return sessionResult;

    return authSuccess(Object.freeze({
      user: identityResult.value,
      session: sessionResult.value,
    }));
  }

  async function authenticateSession(rawToken: string | null | undefined): Promise<AuthResult<AuthenticatedUser>> {
    if (!isNonBlank(rawToken)) {
      return authFailure(AUTH_ERROR_CODES.MISSING_SESSION, "Session token is missing.");
    }
    if (!isSessionToken(rawToken)) {
      return authFailure(AUTH_ERROR_CODES.INVALID_SESSION, "Session is invalid.");
    }

    const tokenHash = await hashSessionToken(rawToken, cryptoApi);
    const session = await repository.findSessionByTokenHash(tokenHash);
    if (!session) return authFailure(AUTH_ERROR_CODES.INVALID_SESSION, "Session is invalid.");
    if (session.revokedAt !== null) {
      return authFailure(AUTH_ERROR_CODES.REVOKED_SESSION, "Session has been revoked.");
    }
    const expiresAt = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      return authFailure(AUTH_ERROR_CODES.INVALID_SESSION, "Session is invalid.");
    }
    if (expiresAt <= clock.now().getTime()) {
      return authFailure(AUTH_ERROR_CODES.EXPIRED_SESSION, "Session has expired.");
    }
    if (!session.user) {
      return authFailure(AUTH_ERROR_CODES.USER_NOT_FOUND, "Session user was not found.");
    }
    if (!session.user.isActive) {
      return authFailure(AUTH_ERROR_CODES.USER_INACTIVE, "Application user is inactive.");
    }

    const authenticatedUser = toAuthenticatedUser(session.user);
    if (!authenticatedUser) {
      return authFailure(AUTH_ERROR_CODES.USER_NOT_FOUND, "Application user identity is incomplete.");
    }
    return authSuccess(authenticatedUser);
  }

  async function revokeSession(rawToken: string | null | undefined): Promise<AuthResult<boolean>> {
    if (!isNonBlank(rawToken)) {
      return authFailure(AUTH_ERROR_CODES.MISSING_SESSION, "Session token is missing.");
    }
    if (!isSessionToken(rawToken)) {
      return authFailure(AUTH_ERROR_CODES.INVALID_SESSION, "Session is invalid.");
    }
    const tokenHash = await hashSessionToken(rawToken, cryptoApi);
    const revoked = await repository.revokeSessionByTokenHash(tokenHash, clock.now().toISOString());
    if (!revoked) return authFailure(AUTH_ERROR_CODES.INVALID_SESSION, "Session is invalid.");
    return authSuccess(true);
  }

  return Object.freeze({
    authenticateExternalCredential,
    authenticateSession,
    revokeSession,
    startSessionFromExternalCredential,
  });
}
