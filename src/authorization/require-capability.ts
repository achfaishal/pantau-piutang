import type { AuthResult } from "../auth/auth-result.js";
import type { AuthenticatedUser } from "../auth/types.js";
import {
  AUTHORIZATION_ERROR_CODES,
  authorizationFailure,
  type AuthorizationResult,
} from "./authorization-result.js";
import { authorize } from "./authorization-service.js";

export function requireCapability(
  authentication: AuthResult<AuthenticatedUser> | null | undefined,
  capability: unknown,
): AuthorizationResult {
  if (!authentication?.ok) {
    return authorizationFailure(
      AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED,
      "Authentication is required.",
    );
  }
  return authorize(authentication.value, capability);
}
