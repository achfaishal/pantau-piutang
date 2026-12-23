import { can } from "../domain/authorization/policy.js";
import { isAuthenticatedUserContext } from "../auth/authenticated-user-context.js";
import type { AuthenticatedUser } from "../auth/types.js";
import {
  AUTHORIZATION_ERROR_CODES,
  authorizationFailure,
  authorizationSuccess,
  type AuthorizationResult,
} from "./authorization-result.js";

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

function capabilityLabel(capability: unknown): string {
  return typeof capability === "string" && capability.length > 0
    ? capability
    : "INVALID_CAPABILITY";
}

export function authorize(
  user: AuthenticatedUser | null | undefined,
  capability: unknown,
): AuthorizationResult {
  if (!isAuthenticatedUserContext(user) || !isNonBlank(user.userId)) {
    return authorizationFailure(
      AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED,
      "Authentication is required.",
    );
  }

  const decision = {
    userId: user.userId,
    role: typeof user.role === "string" ? user.role : "INVALID_ROLE",
    capability: capabilityLabel(capability),
  };

  if (!can(user.role, capability)) {
    return authorizationFailure(
      AUTHORIZATION_ERROR_CODES.FORBIDDEN,
      "The authenticated user is not allowed to perform this action.",
      decision,
    );
  }

  return authorizationSuccess(decision);
}
