# Authentication & Session Foundation

Status: `IMPLEMENTED TECHNICAL FOUNDATION`

Task: CODEX-009  
Business authority: [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md), Sections 14–15  
Scope: provider-neutral identity and server-managed session mechanics only

This foundation answers who the user is and whether the session is valid. It does not choose a production identity provider, enforce capabilities, guard the legacy Worker routes, or perform an application authentication cutover.

## Provider-neutral trust boundary

An identity-provider adapter exposes one verification operation and returns a verified external identity containing:

- provider identifier;
- immutable provider subject;
- optional display name/email metadata.

Pantau Piutang maps only the exact `(provider, subject)` pair to `users.auth_provider` and `users.auth_subject`. Display name, email, client-supplied user ID, and client-supplied role are never identity keys. An unmapped or inactive identity fails closed, and no user is automatically provisioned.

No Microsoft Entra ID, Google Workspace, Auth0, Okta, Auth.js, password login, registration, or fake production provider is implemented. Tests use a synthetic adapter only.

The session-issuance API accepts an external credential plus a server-constructed provider adapter. It does not expose session issuance from a raw user ID or role. The role in `AuthenticatedUser` always comes from the persisted internal user. The resulting context is marked internally in-process so serialized client objects cannot masquerade as authenticated contexts at the authorization boundary.

## Session lifecycle

1. A provider adapter verifies the external credential.
2. Exact provider/subject mapping resolves an active internal user.
3. Web Crypto generates a 32-byte/256-bit opaque random token.
4. SHA-256 produces the stable lookup digest.
5. Only the digest is inserted into `auth_sessions`; the raw token is returned once to the caller for cookie delivery.
6. Request authentication hashes the supplied token, resolves session and user, then validates revocation, absolute expiry, active user state, and complete identity context.
7. Logout/security response sets `revoked_at`; inactive users fail even when an existing session is otherwise valid.

No sliding expiry or last-used mutation is included.

## Expiry configuration

```text
default duration: 8 hours absolute
reason: conservative single-workday internal session without silent sliding extension
config location: src/auth/session-config.ts
```

The clock is injected into the authentication service for deterministic tests. Production code defaults to the runtime clock.

## Cookie policy

Production policy:

```text
Name=__Host-pantau-piutang-session
HttpOnly
Secure
SameSite=Lax
Path=/
```

The `__Host-` prefix and absence of a Domain attribute restrict the production cookie to the secure origin and root path.

Local HTTP development requires an explicit `local-development` policy. It uses a different cookie name, `pantau-piutang-session-local`, and disables `Secure` only for that explicit mode. Production remains the secure default policy selected by the caller; there is no environment auto-detection or silent downgrade.

## Persistence

`auth_sessions` contains:

- opaque internal session ID;
- restrictive FK to `users.id`;
- unique lowercase 64-character SHA-256 token digest;
- creation timestamp;
- absolute expiry timestamp;
- nullable revocation timestamp.

It has no raw-token, password, authorization-capability, or identity-provider credential column. Migration [0002_auth_sessions.sql](../drizzle/0002_auth_sessions.sql) is additive and does not transform legacy or financial data.

SQL is contained behind `AuthRepository`. `SqlAuthRepository` owns the queries, an executor port allows disposable SQLite testing, and the D1 executor adapter is available without wiring it into the legacy Worker.

## Stable authentication failures

- `AUTH_MISSING_SESSION`
- `AUTH_INVALID_SESSION`
- `AUTH_EXPIRED_SESSION`
- `AUTH_REVOKED_SESSION`
- `AUTH_USER_INACTIVE`
- `AUTH_USER_NOT_FOUND`
- `AUTH_IDENTITY_UNVERIFIED`
- `AUTH_IDENTITY_UNMAPPED`

Messages do not expose database/provider internals.

## Runtime and authorization separation

The current `server/worker.js` routes remain unchanged and anonymous prototype behavior is not altered by CODEX-009. A later controlled integration task must perform the final authenticated-access cutover.

Authenticated context includes the persisted role (`AR_ADMIN` or `AR_SUPERVISOR`) only as identity context. Authentication code contains no capability matrix or permission decisions. CODEX-010 now provides centralized capability authorization through the existing LOCKED AUTH-01 domain policy; route cutover remains deferred.

## Verification and remaining condition

Unit/integration tests use synthetic identities and an in-memory SQLite database applying the complete migration sequence. They cover exact identity mapping, spoof resistance, session creation, digest-only storage, valid/invalid/expired/revoked sessions, inactive users, both roles, cookie policy, FK protection, and additive migration preservation.

`TF-008-001` remains open: local Windows `workerd` terminates with access violation `0xc0000005`. No remote D1 was used as a substitute. The provider-neutral modules and SQLite persistence evidence are complete; D1 runtime compatibility remains a condition before cutover.
