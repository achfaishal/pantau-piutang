# Foundation Integration Gate

Status: `FOUNDATION GATE REPORT`

Verdict:

```text
PASS — READY FOR BUSINESS FEATURE IMPLEMENTATION
WITH D1 RUNTIME CUTOVER CONDITION
```

CODEX-012 verifies that the CODEX-004 through CODEX-011 foundations compose coherently without implementing an ERP importer, business workflow, route cutover, dual-write, or production migration. Business behavior remains governed by [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md).

## Foundation Inventory

| Foundation | Implemented boundary | Gate evidence |
|---|---|---|
| CODEX-004 quality | Vitest, TypeScript no-emit check, repeatable scripts | `pnpm check`, `pnpm test`, and `pnpm verify` remain operational. |
| CODEX-006 pure domain | DateOnly, ExactDecimal, textual identifiers, domain results, operational day, AUTH-01 policy | Domain remains deterministic and independent from persistence, Worker, browser, provider, and audit. |
| CODEX-008 persistence v2 | Additive financial/operational schema, immutable accepted state, singleton active pointer, CAS, restrictive history, append-only audit | Fresh in-memory database applies the full migration chain and retains all legacy and v2 tables. |
| CODEX-009 authentication | Verified external identity, exact provider/subject mapping, opaque session, trusted authenticated context | Opaque sessions resolve current persisted internal roles; missing/inactive sessions fail before authorization. |
| CODEX-010 authorization | Central `requireCapability` composition and pure AUTH-01 policy | Required admin/supervisor allow and deny cases pass through real session persistence. |
| CODEX-011 business audit | Trusted actor, controlled taxonomy/context, append-only persistence, bounded read | Both approved roles persist as server-resolved audit actors; forged contexts fail closed. |

## Dependency Direction

Observed executable dependency direction:

```text
pure domain primitives and policy
        ↑
authentication ──→ authorization
        └────────→ business audit actor trust
                       ↑
           SQL/D1-compatible repository adapters
```

- `src/domain/**` imports no database, Worker, browser, identity provider, authorization application service, or audit module.
- Authentication consumes the canonical role representation from the domain policy but contains no capability matrix.
- Authorization consumes trusted authentication context and delegates decisions to the domain policy.
- Audit consumes trusted authentication context and the canonical role type; it does not reinterpret permissions.
- SQL and D1-specific operations remain in persistence adapters.
- No circular foundation dependency was found. No foundation dependency fix was required.

## Source-of-Truth Matrix

| Concern | Authoritative foundation |
|---|---|
| Date-only | `src/domain/shared/date-only.ts` — canonical Gregorian `YYYY-MM-DD` |
| Exact money | `src/domain/shared/exact-decimal.ts` — `ExactDecimal` and canonical decimal string |
| Customer identity | `createCustomerId` plus textual `ar_customers.fckdcust` |
| Invoice identity | `createInvoiceId` plus textual `invoice_identities.fcnoinv` |
| Operational workday | `src/domain/follow-up/operational-day.ts` |
| Domain errors | `src/domain/shared/domain-result.ts` |
| Authentication | `src/auth/**` |
| Capability policy | `src/domain/authorization/policy.ts` |
| Authorization composition | `src/authorization/**` |
| Business audit | `src/audit/**` |
| Financial persistence | `db/schema/v2.ts` and migration `0001_persistence_v2.sql` |
| Active snapshot state | singleton `active_snapshot_state` plus expected pointer/revision CAS |
| Session persistence | migration `0002_auth_sessions.sql` |

The database role checks mirror the two allowed domain role values as persistence constraints; they are not a competing permission matrix. Executable capability grants exist only in `src/domain/authorization/policy.ts`. The eight audit event identifiers exist only in `src/audit/taxonomy.ts`; tests and documentation may enumerate them as verification evidence.

## Cross-Module Integration Tests

The focused suite is `tests/integration/foundation-integration-gate.test.js` and contains nine tests:

1. empty database applies migrations `0000` through `0003` in order, with all legacy/v2 tables present and the only table rebuild scoped to the `reconciliation_results` CHECK expansion;
2. opaque sessions and persisted roles produce the required AUTH-01 allow/deny decisions;
3. missing/inactive sessions, forged contexts, and unknown capabilities fail closed;
4. authenticated and authorized admin/supervisor actions persist the server-resolved audit actor;
5. Snapshot, Invoice, Due, Promise, and Next Follow-Up dates round-trip as date-only text;
6. `0`, `0.1`, `0.01`, `1234567890.12`, and `-1` round-trip through `ExactDecimal` and SQLite `TEXT` exactly;
7. leading zeroes, punctuation, and case survive customer/invoice identity round-trip without numeric coercion;
8. a synthetic active-pointer CAS mutation and audit append commit together, followed by a stale-writer rejection;
9. a forced audit primary-key collision causes both the pointer mutation and new audit write to roll back.

The suite uses synthetic data and the disposable in-memory SQLite lane only.

## Atomic Mutation and Audit Proof

The proof composes the real `SqlAuditRepository` and `AuditService` with a synthetic `active_snapshot_state` compare-and-swap inside one SQLite transaction.

```text
success case:
pointer CAS changes exactly one row
→ durable audit append succeeds
→ COMMIT persists both

forced audit failure:
pointer CAS changes exactly one row
→ audit append fails on a deliberate ID collision
→ orchestration treats AUDIT_WRITE_FAILED as transaction failure
→ ROLLBACK preserves the old pointer and creates no new audit row
```

Result: `ALL OR NOTHING — VERIFIED IN SQLITE`.

This proves the application composition contract, not D1 runtime execution. Future use-case services must explicitly own the transaction/batch and treat a failed audit result as a failed business mutation whenever the use case requires atomic auditability.

## Date, Money, and Identifier Integrity

- Business dates are parsed by `DateOnly`, persisted as `YYYY-MM-DD` `TEXT`, and read without `Date` or timezone conversion.
- Authoritative money is parsed from strings by `ExactDecimal`, stored as canonical decimal `TEXT`, and never passes through `Number`, `parseFloat`, `Math.round`, or SQLite `REAL` in the foundation path.
- `fckdcust` and `fcnoinv` remain exact strings across domain constructors, persistence, and fixtures. Leading zeroes, punctuation, internal case, and identity separation are preserved.
- No fuzzy or customer-name identity mapping exists in the v2 foundation.

## Snapshot Persistence Gate

Existing persistence tests plus the new integration suite verify:

- same Snapshot Date may have version 1 and version 2;
- duplicate `(snapshot_date, version)` is rejected;
- accepted business-content fingerprint is unique per Snapshot Date;
- invoice identity is unique within a snapshot;
- a `PREPARED` snapshot cannot become the active pointer target;
- accepted snapshots and their financial rows are immutable;
- `active_snapshot_state` is a singleton;
- the first expected-pointer/revision CAS succeeds and a stale writer changes zero rows.

No importer or activation service was implemented.

## Migration Verification

The migration journal orders:

1. `0000_tidy_stark_industries` — legacy prototype baseline;
2. `0001_persistence_v2` — additive v2 foundation and integrity triggers;
3. `0002_auth_sessions` — additive session persistence;
4. `0003_reconciliation_invoice_date` — controlled `reconciliation_results` constraint expansion for the sixth LOCKED finding type.

Fresh bootstrap starts from an empty disposable SQLite database. All five legacy tables and all thirteen current v2/auth tables remain present. Migrations `0000`–`0002` contain no `DROP` or `TRUNCATE`. Migration `0003` performs the SQLite-required single-table replacement only after copying every `reconciliation_results` row, recreates all three indexes and five restrictive foreign keys, contains no `TRUNCATE`, and does not touch legacy tables. Disposable migration tests verify preservation of an old finding plus acceptance of `INVOICE_DATE_CHANGED`.

## Duplicate Logic Review

### Foundation duplication

`NONE` requiring a fix.

- capability grants have one executable source;
- date, money, and identifier constructors have one canonical domain implementation each;
- audit event allowlisting has one executable source;
- authentication actor marking has one trust boundary;
- active financial state has one explicit pointer table.

### Legacy prototype — known / not cut over

The following remain intentionally outside the foundation and were not changed:

- `server/worker.js` rounds/coerces balances and uses a name-derived customer key;
- `public/app.js` uses browser/system dates for aging and JavaScript number coercion for ERP values;
- the legacy schema stores integer balances and incomplete snapshot semantics.

These are existing reconciliation items, not competing implementations authorized for future modules. New business features must import the foundation modules and must not copy prototype behavior.

## Error Model Review

The error boundaries remain deliberately separate:

| Boundary | Distinguishable semantics |
|---|---|
| Domain | `INVALID_INPUT`, `BUSINESS_RULE_VIOLATION`, `CONFLICT` plus stable codes |
| Authentication | `AUTH_*`, including missing, invalid, expired, revoked, inactive, and unmapped identity |
| Authorization | `AUTHZ_UNAUTHENTICATED` vs `AUTHZ_FORBIDDEN` |
| Audit | invalid actor/event/query vs `AUDIT_WRITE_FAILED` / `AUDIT_READ_FAILED` |

This is sufficient for a future API to distinguish invalid business input, unauthenticated, forbidden, conflict, and technical persistence failure without creating one universal error framework. SQL/provider details remain hidden.

## Runtime and Production Safety

```text
legacy Worker changed: NO
legacy UI changed: NO
application cutover: NO
dual-write: NO
remote D1: NO
production data: NO
real OIDC: NO
```

The Worker file hash remains unchanged from the pre-gate baseline.

## Remaining Conditions

### TF-008-001 — OPEN

Local Wrangler 4.34.0/workerd on the current Windows host terminates with access violation `0xc0000005`. The fast SQLite contract lane passes, but D1-local atomic composition, migration application, and runtime adapter execution must be rerun on a compatible host.

Consequences:

- domain and application business-feature development may proceed;
- hosted D1 migration, data movement, application cutover, and production activation remain blocked;
- remote D1 must not be used as an unreviewed substitute.

No new business ambiguity or CODEX-012-specific technical finding was discovered.

## CODEX-027 D1 write gate update

CODEX-027 retested the pinned local D1 lane on 2026-10-02. `workerd` still terminates with access violation `0xc0000005` before D1 execution. The runtime no longer depends on a nonexistent callback transaction: bounded import preparation, activation, follow-up recording/correction, and contact replacement now plan bound statements and commit one `DB.batch()` per application transaction. Migration `0007_d1_atomic_write_guards.sql` supplies commit-time stale/final-state guards, and the D1-API compatibility harness covers failure injection and deterministic races.

This does not close the actual-runtime condition. Hosted cutover remains blocked by `TF-008-001`, `TF-018-001`, `TF-026-001`, and the other production findings; large import preparation still needs chunked staging. See [D1_TRANSACTIONAL_WRITE_ATOMICITY.md](D1_TRANSACTIONAL_WRITE_ATOMICITY.md).

## Readiness Verdict

The foundations are coherent, testable, secure at their current boundaries, and persistence-safe in the disposable SQLite evidence lane. The smallest recommended next task is:

```text
ERP Import — Normalized Data Contract & Validation Engine
```

That task should define pure normalized row/candidate types and implement the LOCKED validation engine against already-normalized synthetic inputs. XLSX parsing, snapshot persistence/activation, reconciliation, and dashboard behavior should remain separate controlled tasks.
