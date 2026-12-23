export const AUDIT_ERROR_CODES = {
  INVALID_ACTOR: "INVALID_AUDIT_ACTOR",
  INVALID_EVENT: "INVALID_AUDIT_EVENT",
  INVALID_QUERY: "INVALID_AUDIT_QUERY",
  WRITE_FAILED: "AUDIT_WRITE_FAILED",
  READ_FAILED: "AUDIT_READ_FAILED",
} as const;

export type AuditErrorCode = (typeof AUDIT_ERROR_CODES)[keyof typeof AUDIT_ERROR_CODES];

export type AuditSuccess<T> = Readonly<{ ok: true; value: T }>;
export type AuditFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: AuditErrorCode; message: string }>;
}>;
export type AuditResult<T> = AuditSuccess<T> | AuditFailure;

export function auditSuccess<T>(value: T): AuditSuccess<T> {
  return Object.freeze({ ok: true, value });
}

export function auditFailure(code: AuditErrorCode, message: string): AuditFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}
