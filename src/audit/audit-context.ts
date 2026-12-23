export const AUDIT_CONTEXT_FIELDS = [
  "previousSnapshotId",
  "activatedSnapshotId",
  "previousContactVersionId",
  "newContactVersionId",
  "previousFollowUpResultId",
  "correctedFollowUpResultId",
  "targetUserId",
  "oldRole",
  "newRole",
  "reasonCode",
  "snapshotDate",
] as const;

export type AuditContextField = (typeof AUDIT_CONTEXT_FIELDS)[number];
export type AuditContextValue = string | number | boolean | null;
export type AuditContext = Readonly<Partial<Record<AuditContextField, AuditContextValue>>>;

export const MAX_AUDIT_CONTEXT_STRING_LENGTH = 500;
export const MAX_AUDIT_CONTEXT_JSON_LENGTH = 4_000;

const allowedFields = new Set<string>(AUDIT_CONTEXT_FIELDS);

function isContextValue(value: unknown): value is AuditContextValue {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "string") return value.length <= MAX_AUDIT_CONTEXT_STRING_LENGTH;
  return typeof value === "number" && Number.isFinite(value) && Number.isSafeInteger(value);
}

export function normalizeAuditContext(value: unknown): AuditContext | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Audit context must be a flat object.");
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Audit context must be a plain object.");
  }

  const input = value as Record<string, unknown>;
  const keys = Object.keys(input);
  const normalized: Partial<Record<AuditContextField, AuditContextValue>> = {};
  for (const field of keys) {
    if (!allowedFields.has(field)) throw new TypeError("Audit context contains an unsupported field.");
    const fieldValue = input[field];
    if (!isContextValue(fieldValue)) throw new TypeError("Audit context contains an invalid value.");
    normalized[field as AuditContextField] = fieldValue;
  }

  const ordered = Object.fromEntries(
    AUDIT_CONTEXT_FIELDS
      .filter((field) => Object.hasOwn(normalized, field))
      .map((field) => [field, normalized[field]]),
  ) as Partial<Record<AuditContextField, AuditContextValue>>;
  if (JSON.stringify(ordered).length > MAX_AUDIT_CONTEXT_JSON_LENGTH) {
    throw new TypeError("Audit context is too large.");
  }
  return Object.freeze(ordered);
}
