import {
  AUTHORIZATION_ERROR_CODES,
  type AuthorizationResult,
} from "./authorization-result.js";

export function authorizationHttpStatus(result: AuthorizationResult): 200 | 401 | 403 {
  if (result.ok) return 200;
  return result.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED ? 401 : 403;
}
