import { ROLES, type Role } from "../domain/authorization/policy.js";
import type { AuthenticatedUser } from "./types.js";

const authenticatedContexts = new WeakSet<object>();

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

function isRole(value: unknown): value is Role {
  return value === ROLES.AR_ADMIN || value === ROLES.AR_SUPERVISOR;
}

export function createAuthenticatedUserContext(
  input: Readonly<{
    userId: string;
    role: Role;
    externalProvider: string;
    externalSubject: string;
  }>,
): AuthenticatedUser {
  if (
    !isNonBlank(input.userId) ||
    !isRole(input.role) ||
    !isNonBlank(input.externalProvider) ||
    !isNonBlank(input.externalSubject)
  ) {
    throw new TypeError("Authenticated user context is invalid.");
  }

  const context = Object.freeze({ ...input });
  authenticatedContexts.add(context);
  return context;
}

export function isAuthenticatedUserContext(value: unknown): value is AuthenticatedUser {
  return typeof value === "object" && value !== null && authenticatedContexts.has(value);
}
