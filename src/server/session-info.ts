import { isAuthenticatedUserContext } from "../auth/authenticated-user-context.js";
import type { AuthenticatedUser } from "../auth/types.js";
import { CAPABILITIES, can } from "../domain/authorization/policy.js";

export function buildTrustedSessionInfo(user: AuthenticatedUser) {
  if (!isAuthenticatedUserContext(user)) {
    throw new TypeError("Trusted authenticated user context is required.");
  }
  return Object.freeze({
    state: "AUTHENTICATED" as const,
    user: Object.freeze({ userId: user.userId, role: user.role }),
    capabilities: Object.freeze(Object.values(CAPABILITIES).filter((capability) => can(user.role, capability))),
  });
}
