# Central Capability Authorization Foundation

Status: `IMPLEMENTED TECHNICAL FOUNDATION`

Task: CODEX-010  
Business authority: [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md), Section 14.5 `AUTH-01`  
Scope: centralized capability-level authorization only

## Authentication and authorization boundary

Authentication answers who the user is and produces the server-resolved `AuthenticatedUser` context from an opaque session. Authorization consumes that context and answers whether the persisted role may invoke one explicit capability.

```text
opaque session
→ authenticated internal user
→ persisted current role
→ centralized AUTH-01 policy
→ ALLOW / DENY
```

Request-body/query roles, capability claims, hidden UI controls, CSS, and navigation state are not authorization inputs. Authenticated contexts carry an internal in-process marker created only by the authentication foundation; a deserialized look-alike object is rejected as unauthenticated. Inactive, expired, revoked, or missing sessions fail during authentication and enter the authorization boundary as unauthenticated—not merely forbidden.

## Single policy source

The only capability matrix implementation is:

```text
src/domain/authorization/policy.ts
```

The application authorization service delegates every decision to that pure `can(role, capability)` policy. It does not copy role/capability lists into route, authentication, persistence, or UI code, and it does not implement generic role inheritance.

## LOCKED AUTH-01 matrix

| Capability | `AR_ADMIN` | `AR_SUPERVISOR` |
|---|---:|---:|
| `ERP_UPLOAD` | ALLOW | ALLOW |
| `REVISED_SNAPSHOT_CONFIRM` | ALLOW | ALLOW |
| `CONTACT_EDIT` | DENY | ALLOW |
| `FOLLOW_UP_RECORD` | ALLOW | ALLOW |
| `FOLLOW_UP_CORRECT` | ALLOW | ALLOW |
| `USER_ROLE_MANAGE` | DENY | ALLOW |
| `SUPERVISORY_OVERRIDE` | ALLOW | ALLOW |
| `OTHER_SENSITIVE_ACTION` | DENY | ALLOW |

`SUPERVISORY_OVERRIDE` intentionally remains allowed for both roles. `OTHER_SENSITIVE_ACTION` is not a blanket bypass; known operations must request their specific capability.

## Application API

- `authorize(authenticatedUser, capability)` evaluates a known authenticated context.
- `requireCapability(authenticationResult, capability)` composes the CODEX-009 authentication result with authorization and ensures authentication rejection happens first.
- `authorizationHttpStatus(result)` maps successful, unauthenticated, and forbidden results to future-compatible `200`, `401`, and `403` semantics without modifying current routes.

Successful and denied results include small decision metadata (`userId`, persisted role, capability, allowed) suitable for future audit integration. CODEX-010 does not persist authorization decisions.

## Fail-closed semantics

- missing authentication → `AUTHZ_UNAUTHENTICATED` / HTTP 401 semantics;
- authenticated but denied → `AUTHZ_FORBIDDEN` / HTTP 403 semantics;
- unknown role → deny;
- unknown or malformed capability → deny;
- no permissive fallback.

Messages do not include database/provider internals or stack traces.

## Deferred integration

The current `server/worker.js` and UI are unchanged. No prototype route is guarded and no application-wide authorization cutover occurs in CODEX-010.

This foundation also does not introduce:

- ownership/assignment/customer-level rules;
- dynamic permission tables;
- role hierarchy;
- row-level security;
- JWT role claims;
- durable audit events;
- permission-based UI/navigation.

Durable audit integration is deferred to CODEX-011. Route and UI integration require later controlled tasks.

## Verification and D1 condition

Twenty-three centralized-authorization tests cover all 16 matrix cells explicitly, unknown input, 401/403 distinction, client-claim spoofing, persisted role usage, inactive-user ordering, and opaque-session-to-policy integration for both roles.

No schema or migration was added. SQLite-backed authentication integration is sufficient for this dormant layer. `TF-008-001` remains open for local Windows D1/workerd startup and remains a condition before runtime cutover; no remote D1 was accessed.
