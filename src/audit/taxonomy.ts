export const AUDIT_EVENT_TYPES = {
  IMPORT_ACCEPTED: "IMPORT_ACCEPTED",
  IMPORT_REJECTED: "IMPORT_REJECTED",
  REVISED_SNAPSHOT_CONFIRMED: "REVISED_SNAPSHOT_CONFIRMED",
  COLLECTION_CONTACT_CHANGED: "COLLECTION_CONTACT_CHANGED",
  FOLLOW_UP_RECORDED: "FOLLOW_UP_RECORDED",
  FOLLOW_UP_CORRECTED: "FOLLOW_UP_CORRECTED",
  USER_ROLE_CHANGED: "USER_ROLE_CHANGED",
  SUPERVISORY_OVERRIDE_PERFORMED: "SUPERVISORY_OVERRIDE_PERFORMED",
} as const;

export type AuditEventType =
  (typeof AUDIT_EVENT_TYPES)[keyof typeof AUDIT_EVENT_TYPES];

export const AUDIT_ENTITY_TYPES = {
  IMPORT_ATTEMPT: "IMPORT_ATTEMPT",
  ERP_SNAPSHOT: "ERP_SNAPSHOT",
  CUSTOMER: "CUSTOMER",
  COLLECTION_CONTACT: "COLLECTION_CONTACT",
  FOLLOW_UP_ACTIVITY: "FOLLOW_UP_ACTIVITY",
  USER: "USER",
} as const;

export type AuditEntityType =
  (typeof AUDIT_ENTITY_TYPES)[keyof typeof AUDIT_ENTITY_TYPES];

export function isAuditEventType(value: unknown): value is AuditEventType {
  return typeof value === "string" && Object.values(AUDIT_EVENT_TYPES).includes(value as AuditEventType);
}

export function isAuditEntityType(value: unknown): value is AuditEntityType {
  return typeof value === "string" && Object.values(AUDIT_ENTITY_TYPES).includes(value as AuditEntityType);
}
