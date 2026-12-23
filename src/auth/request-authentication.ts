import type { AuthResult } from "./auth-result.js";
import { readSessionTokenFromCookie, type SessionCookiePolicy } from "./session-config.js";
import type { AuthenticatedUser } from "./types.js";

export type SessionAuthenticator = Readonly<{
  authenticateSession(rawToken: string | null | undefined): Promise<AuthResult<AuthenticatedUser>>;
}>;

export function authenticateCookieSession(
  cookieHeader: string | null | undefined,
  policy: SessionCookiePolicy,
  authenticator: SessionAuthenticator,
): Promise<AuthResult<AuthenticatedUser>> {
  const rawToken = readSessionTokenFromCookie(cookieHeader, policy);
  return authenticator.authenticateSession(rawToken);
}
