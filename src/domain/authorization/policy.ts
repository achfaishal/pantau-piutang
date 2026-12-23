export const ROLES = {
  AR_ADMIN: "AR_ADMIN",
  AR_SUPERVISOR: "AR_SUPERVISOR",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export const CAPABILITIES = {
  ERP_UPLOAD: "ERP_UPLOAD",
  REVISED_SNAPSHOT_CONFIRM: "REVISED_SNAPSHOT_CONFIRM",
  CONTACT_EDIT: "CONTACT_EDIT",
  FOLLOW_UP_RECORD: "FOLLOW_UP_RECORD",
  FOLLOW_UP_CORRECT: "FOLLOW_UP_CORRECT",
  USER_ROLE_MANAGE: "USER_ROLE_MANAGE",
  SUPERVISORY_OVERRIDE: "SUPERVISORY_OVERRIDE",
  OTHER_SENSITIVE_ACTION: "OTHER_SENSITIVE_ACTION",
} as const;

export type Capability = (typeof CAPABILITIES)[keyof typeof CAPABILITIES];

const POLICY: Readonly<Record<Role, ReadonlySet<Capability>>> = {
  AR_ADMIN: new Set([
    CAPABILITIES.ERP_UPLOAD,
    CAPABILITIES.REVISED_SNAPSHOT_CONFIRM,
    CAPABILITIES.FOLLOW_UP_RECORD,
    CAPABILITIES.FOLLOW_UP_CORRECT,
    CAPABILITIES.SUPERVISORY_OVERRIDE,
  ]),
  AR_SUPERVISOR: new Set(Object.values(CAPABILITIES)),
};

function isRole(value: unknown): value is Role {
  return typeof value === "string" && Object.values(ROLES).includes(value as Role);
}

function isCapability(value: unknown): value is Capability {
  return (
    typeof value === "string" &&
    Object.values(CAPABILITIES).includes(value as Capability)
  );
}

export function can(role: unknown, capability: unknown): boolean {
  if (!isRole(role) || !isCapability(capability)) return false;
  return POLICY[role].has(capability);
}
