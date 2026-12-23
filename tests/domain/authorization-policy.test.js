import { describe, expect, it } from "vitest";

import {
  CAPABILITIES,
  ROLES,
  can,
} from "../../src/domain/authorization/policy.js";

describe("LOCKED AUTH-01 authorization policy", () => {
  it.each([
    [ROLES.AR_ADMIN, CAPABILITIES.ERP_UPLOAD, true],
    [ROLES.AR_ADMIN, CAPABILITIES.REVISED_SNAPSHOT_CONFIRM, true],
    [ROLES.AR_ADMIN, CAPABILITIES.CONTACT_EDIT, false],
    [ROLES.AR_ADMIN, CAPABILITIES.FOLLOW_UP_RECORD, true],
    [ROLES.AR_ADMIN, CAPABILITIES.FOLLOW_UP_CORRECT, true],
    [ROLES.AR_ADMIN, CAPABILITIES.USER_ROLE_MANAGE, false],
    [ROLES.AR_ADMIN, CAPABILITIES.SUPERVISORY_OVERRIDE, true],
    [ROLES.AR_ADMIN, CAPABILITIES.OTHER_SENSITIVE_ACTION, false],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.ERP_UPLOAD, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.REVISED_SNAPSHOT_CONFIRM, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.CONTACT_EDIT, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.FOLLOW_UP_RECORD, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.FOLLOW_UP_CORRECT, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.USER_ROLE_MANAGE, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.SUPERVISORY_OVERRIDE, true],
    [ROLES.AR_SUPERVISOR, CAPABILITIES.OTHER_SENSITIVE_ACTION, true],
  ])("can(%s, %s) is %s", (role, capability, expected) => {
    expect(can(role, capability)).toBe(expected);
  });

  it("denies an unknown role", () => {
    expect(can("UNKNOWN_ROLE", CAPABILITIES.ERP_UPLOAD)).toBe(false);
  });

  it("denies an unknown capability", () => {
    expect(can(ROLES.AR_SUPERVISOR, "UNKNOWN_CAPABILITY")).toBe(false);
  });
});
