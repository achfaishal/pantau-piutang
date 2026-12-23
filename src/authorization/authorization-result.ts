export const AUTHORIZATION_ERROR_CODES = {
  UNAUTHENTICATED: "AUTHZ_UNAUTHENTICATED",
  FORBIDDEN: "AUTHZ_FORBIDDEN",
} as const;

export type AuthorizationErrorCode =
  (typeof AUTHORIZATION_ERROR_CODES)[keyof typeof AUTHORIZATION_ERROR_CODES];

export type AuthorizationDecision = Readonly<{
  userId: string;
  role: string;
  capability: string;
  allowed: boolean;
}>;

export type AuthorizationSuccess = Readonly<{
  ok: true;
  value: AuthorizationDecision & Readonly<{ allowed: true }>;
}>;

export type AuthorizationFailure = Readonly<{
  ok: false;
  error: Readonly<{
    code: AuthorizationErrorCode;
    message: string;
  }>;
  decision?: AuthorizationDecision & Readonly<{ allowed: false }>;
}>;

export type AuthorizationResult = AuthorizationSuccess | AuthorizationFailure;

export function authorizationSuccess(decision: Omit<AuthorizationDecision, "allowed">): AuthorizationSuccess {
  return Object.freeze({
    ok: true,
    value: Object.freeze({ ...decision, allowed: true as const }),
  });
}

export function authorizationFailure(
  code: AuthorizationErrorCode,
  message: string,
  decision?: Omit<AuthorizationDecision, "allowed">,
): AuthorizationFailure {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ code, message }),
    ...(decision === undefined
      ? {}
      : { decision: Object.freeze({ ...decision, allowed: false as const }) }),
  });
}
