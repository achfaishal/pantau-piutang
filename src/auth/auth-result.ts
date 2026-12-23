export const AUTH_ERROR_CODES = {
  MISSING_SESSION: "AUTH_MISSING_SESSION",
  INVALID_SESSION: "AUTH_INVALID_SESSION",
  EXPIRED_SESSION: "AUTH_EXPIRED_SESSION",
  REVOKED_SESSION: "AUTH_REVOKED_SESSION",
  USER_INACTIVE: "AUTH_USER_INACTIVE",
  USER_NOT_FOUND: "AUTH_USER_NOT_FOUND",
  IDENTITY_UNVERIFIED: "AUTH_IDENTITY_UNVERIFIED",
  IDENTITY_UNMAPPED: "AUTH_IDENTITY_UNMAPPED",
} as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

export type AuthFailure = Readonly<{
  ok: false;
  error: Readonly<{
    code: AuthErrorCode;
    message: string;
  }>;
}>;

export type AuthSuccess<T> = Readonly<{
  ok: true;
  value: T;
}>;

export type AuthResult<T> = AuthSuccess<T> | AuthFailure;

export function authSuccess<T>(value: T): AuthSuccess<T> {
  return Object.freeze({ ok: true, value });
}

export function authFailure(code: AuthErrorCode, message: string): AuthFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}
