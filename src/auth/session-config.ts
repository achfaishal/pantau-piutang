export const DEFAULT_SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
export const SESSION_TOKEN_BYTES = 32;

export type SessionCookieEnvironment = "production" | "local-development";

export type SessionCookiePolicy = Readonly<{
  name: string;
  httpOnly: true;
  secure: boolean;
  sameSite: "Lax";
  path: "/";
}>;

export function sessionCookiePolicy(environment: SessionCookieEnvironment): SessionCookiePolicy {
  if (environment === "production") {
    return Object.freeze({
      name: "__Host-pantau-piutang-session",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
    });
  }

  return Object.freeze({
    name: "pantau-piutang-session-local",
    httpOnly: true,
    secure: false,
    sameSite: "Lax",
    path: "/",
  });
}

export function serializeSessionCookie(
  rawToken: string,
  expiresAt: Date,
  policy: SessionCookiePolicy,
): string {
  const parts = [
    `${policy.name}=${rawToken}`,
    `Expires=${expiresAt.toUTCString()}`,
    `Path=${policy.path}`,
    `SameSite=${policy.sameSite}`,
    "HttpOnly",
  ];
  if (policy.secure) parts.push("Secure");
  return parts.join("; ");
}

export function serializeExpiredSessionCookie(policy: SessionCookiePolicy): string {
  const parts = [
    `${policy.name}=`,
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "Max-Age=0",
    `Path=${policy.path}`,
    `SameSite=${policy.sameSite}`,
    "HttpOnly",
  ];
  if (policy.secure) parts.push("Secure");
  return parts.join("; ");
}

export function readSessionTokenFromCookie(
  cookieHeader: string | null | undefined,
  policy: SessionCookiePolicy,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name !== policy.name) continue;
    const value = part.slice(separator + 1).trim();
    return value || null;
  }
  return null;
}
