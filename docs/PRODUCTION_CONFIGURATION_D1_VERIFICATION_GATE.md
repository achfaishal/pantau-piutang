# CODEX-026 — Production Configuration & D1 Runtime Verification Gate

Status: **COMPLETED — PRODUCTION READINESS GATE BLOCKED**
Date: 2026-10-01

This is an evidence report, not deployment authorization. No production deployment, remote D1 access, production migration, or production data access occurred.

## 1. Overall Status

```text
COMPLETED — PRODUCTION READINESS GATE BLOCKED
```

The local application, migration, SQLite integration, and production build lanes pass. Deployment remains blocked by missing authoritative production configuration, unavailable local D1 execution, unproven D1 transactional write semantics, absent production identity-provider/session bootstrap integration, an unverified hosted D1 resource/migration state, and the MVP history-navigation gap.

## 2. Configuration Contract

`src/server/runtime-config.ts` is the single production validator invoked before the D1 application composition is created. It has no production fallback.

| Configuration | Contract | Repository status | Sensitive |
|---|---|---|---|
| `DB` | Required Worker D1 binding exposing `prepare`; exact binding name is `DB` | `.openai/hosting.json` declares the category/name, but the backing production resource and migration state were not accessed or verified | Binding identity may be operationally sensitive; no value printed |
| `BUSINESS_TIMEZONE` | Required, trimmed, valid IANA timezone | Authoritative value absent | No |
| `APP_ORIGIN` | Required single canonical HTTPS origin; no wildcard, credentials, path, query, or hash | Authoritative value absent | No |
| `MAX_XLSX_BYTES` | Optional positive integer byte count; absent uses the existing 10 MiB application limit | Optional/not configured | No |
| production cookie mode | Fixed server policy: `__Host-pantau-piutang-session`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain` | Implemented and tested | Token value is sensitive and never logged |
| identity provider/session issuance | Verified external provider adapter and callback/bootstrap are required to issue production sessions | No production provider, callback, or session-issuance route is configured | Provider secrets would be sensitive; none exist in this repository |

Test/development composition may explicitly use localhost origins, fixture timezones, synthetic identities, and disposable/in-memory SQLite. Those paths do not flow into `createD1ApplicationWorker`, which always applies production validation and production cookie policy.

## 3. BUSINESS_TIMEZONE

```text
authoritative value known:
NO

configured:
NO

validation:
PASS

TF-024-001:
OPEN
```

`PRODUCTION BUSINESS_TIMEZONE VALUE REQUIRED`. Missing, blank, whitespace-padded, and invalid values fail closed; there is no UTC, machine, browser, or `Asia/Jakarta` production fallback. Tests prove the configured-zone boundary where `2026-09-30T17:30:00Z` is `2026-10-01` in `Asia/Jakarta` but `2026-09-30` in UTC. The timezone names used by tests are fixtures, not production decisions.

## 4. APP_ORIGIN

```text
authoritative HTTPS origin known:
NO

configured:
NO

same-origin validation:
PASS

TF-024-002:
OPEN
```

Production startup rejects missing, wildcard, HTTP, whitespace-padded, credential-bearing, path, query, and hash forms. Authenticated mutation tests allow the exact configured origin and reject foreign, missing, and malformed origins. The runtime never derives trust from `Host` or forwarded headers.

## 5. Migration Verification

```text
fresh chain:
PASS

legacy upgrade:
PASS

latest migration:
0006_follow_up_business_date.sql

remote migration:
NONE
```

The ordered SQL chain is exactly `0000` through `0006`. Disposable SQLite tests apply the complete chain, preserve five legacy tables, verify all v2 tables and required constraints/indexes/triggers, and exercise practical upgrade boundaries including pre-`0003` reconciliation preservation and pre-`0006` follow-up history preservation. A new metadata test confirms journal tags/indexes, seven snapshot files, unique snapshot IDs, unbroken `prevId` ancestry, SQLite dialect, final v2 tables, and the final `business_date` column.

No hosted migration apply, rollback, or recovery rehearsal occurred.

## 6. TF-008-001

```text
host/platform: Microsoft Windows 10.0.26200.9457
Node: v24.20.0
pnpm: 11.19.0
Wrangler: 4.34.0
command: pnpm test:d1
exit: 1
minimal signature: structured exception 0xc0000005 (access violation); Workers runtime failed to start
TF-008-001: OPEN
```

The retry used only `wrangler.test.jsonc`, a zero-ID local placeholder, and a fresh temporary persistence directory that the script removed. No remote resource was contacted. No already-available WSL/container project runtime was configured, so no broad host restructuring was attempted.

## 7. TF-018-001

```text
D1 activation executed:
NO

stale CAS rollback proven:
NO

audit rollback proven:
NO

no-gap verification proven:
NO

TF-018-001:
OPEN
```

The exact activation sequence is:

1. load the prepared attempt/snapshot, active baseline, durable candidate rows, and findings;
2. reconstruct validation, fingerprint, classification, and reconciliation in application code;
3. insert any mandatory confirmation evidence;
4. transition snapshot `PREPARED → ACCEPTED`;
5. create/CAS the singleton active pointer;
6. finalize the import attempt;
7. read back the committed state; and
8. append required audit records.

SQLite keeps reconstruction through audit inside `BEGIN IMMEDIATE`, and its race/failure tests pass. The production D1 adapter deliberately throws at `transaction()` before any transaction-dependent mutation.

Cloudflare documents that D1 operates in auto-commit and that `batch()` executes its prepared statements sequentially as one SQL transaction, rolling the sequence back on failure. It separately documents `withSession()` as sequential consistency, not an interactive application callback transaction. Therefore a precomputed mutation batch could be atomic, but the current callback workflow's application-side read/recompute-to-mutation no-gap guarantee is not established by `batch()` alone. See the official [D1 Database binding API](https://developers.cloudflare.com/d1/worker-api/d1-database/). D1 query/batch limits must also be considered when designing the adapter; see the official [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## 8. Other D1 Write Paths

```text
import preparation: BLOCKED
follow-up recording/correction: BLOCKED
contact replacement: BLOCKED
```

All three paths require the repository `transaction()` contract and therefore fail before writes under the current D1 adapter:

- import preparation requires baseline recheck, version/identity allocation, attempt/snapshot/row/finding persistence, audit, and readback with no partial `PREPARED` candidate;
- follow-up requires trusted-current-state/history checks plus activity, per-invoice results, and audit atomically; correction additionally depends on immutable lineage checks;
- contact replacement requires current-version check, old-row deactivation, new-version insertion, and audit atomically.

This is safe fail-closed behavior, but it is not production functionality or D1 atomicity evidence. `TF-026-001` records the non-activation scope separately from `TF-018-001`.

## 9. Build / Runtime

`pnpm build` passes and produces the authoritative v2 Worker entry at `dist/server/index.js` (234.55 kB, 49.21 kB gzip in the recorded run). Static inspection found no old legacy Worker write routes and no secrets in the bundle. The authoritative UI entry does not reference/load the obsolete browser XLSX parser; old copied public vendor/sample artifacts remain inert and are not an authoritative code path.

`pnpm test:bundle` imports the built Worker and passes these production-config smoke checks:

- configured `/api/health` returns `200` with `readiness: configured` without querying D1;
- session, dashboard, follow-up queue, and mutation routes return `401` without a session;
- missing runtime configuration returns a sanitized `503`.

The isolated SQLite API integration separately passes authenticated session/dashboard/queue and the full safe mutation sequence: ERP prepare → activation → dashboard → follow-up → correction → contact → WhatsApp preview/link. This is intentionally not described as D1 execution.

## 10. Security Configuration

```text
wildcard credential CORS:
NO

missing Origin mutation allowed:
NO

unsafe production config fallback:
NO

secret logging:
NO
```

Production cookies retain `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, and `__Host-` behavior with no `Domain`. Static source/bundle review found no wildcard CORS, body/cookie logging, hardcoded bearer token/production secret, `eval`, or request-derived dynamic SQL. SQL interpolation found by the scan is the internal constant `USER_COLUMNS`, not request data.

## 11. TF-015-001

The canonical intended ERP export remains supported: the observed direct raw workbook with all ten exact required headers produced a valid 683-row candidate. The three specialized workbook variants remain intentionally rejected with 8/10, 1/10, and 3/10 required-header coverage.

Classification: **known import-format compatibility limitation; conditionally non-blocking for the intended canonical export flow**. Operations must verify that the production export is the canonical ten-header format; specialized variants are not compatible and no alias/default rule was introduced.

## 12. TF-025-002

```text
status:
OPEN

deployment impact:
BLOCKER
```

The LOCKED MVP includes follow-up history, visible relevant follow-up context, and correctable history with reconstructable prior/current values and accountability. Durable lineage exists, but after refresh the current API/UI cannot list older activities so a user cannot select an older correction target. Limiting correction to a just-recorded in-memory activity does not provide the complete MVP workflow. CODEX-026 did not implement this API/UI.

## 13. Full Verification

```text
pnpm check: PASS
pnpm test: PASS — 28 files / 473 tests
pnpm test:db: PASS — 2 files / 23 migration/schema/metadata tests
pnpm verify: PASS — check + 28 files / 473 tests
pnpm build: PASS
pnpm test:bundle: PASS
git diff --check: PASS
pnpm test:d1: FAIL — TF-008-001 reproduced before test execution
```

The D1 failure is an explicit readiness result rather than a failure of the normal local SQLite quality gate.

## 14. Business Status

```text
Business OPEN: NONE
new IF-026: NONE
```

No LOCKED business behavior or AUTH-01 capability was changed.

## 15. Technical Findings

Remaining OPEN findings after this gate:

- `TF-008-001` — local Wrangler/workerd D1 cannot start on the tested Windows host (`0xc0000005`).
- `TF-015-001` — specialized ERP workbook variants do not satisfy the canonical ten-header contract; intended canonical export evidence passes.
- `TF-018-001` — actual D1 activation, stale-CAS rollback, audit rollback, and no-gap verification remain unproven.
- `TF-024-001` — authoritative production `BUSINESS_TIMEZONE` is not known/configured.
- `TF-024-002` — authoritative production canonical HTTPS `APP_ORIGIN` is not known/configured.
- `TF-025-002` — bounded durable follow-up history/timeline API and older-target UI are absent.
- `TF-026-001` — D1 atomic implementations for import preparation, follow-up recording/correction, and contact replacement are absent; all fail closed at the adapter transaction boundary.
- `TF-026-002` — no production identity provider, callback, or verified session-issuance/bootstrap integration exists.
- `TF-026-003` — the `DB` binding name is declared, but its backing production D1 resource, schema/migration state, and controlled hosted apply path are not configured/verified by repository evidence.
- `TF-026-004` — production backup/restore and migration recovery procedures required by the handoff have not been selected or rehearsed.

## 16. Deployment Readiness Matrix

| Area | Status | Evidence | Blocker |
|---|---|---|---|
| LOCKED business rules / AUTH-01 | READY | Full local suite; no business change | none |
| Migration SQL + metadata | READY | Fresh/upgrade SQLite paths and metadata ancestry pass | Hosted apply/recovery still separate |
| SQLite application E2E | READY | Authenticated prepare-to-manual-WhatsApp flow passes | none for SQLite evidence |
| UI/API integration | CONDITIONALLY READY | v2 routes/UI and bundle smoke pass | `TF-025-002`; production identity absent |
| Production build | READY | Worker/UI build and artifact scans pass | none |
| Runtime config validator | READY | Central fail-closed validator and 503 tests | Values/resources still absent |
| `BUSINESS_TIMEZONE` | BLOCKED | Validator passes; value not authoritative | `TF-024-001` |
| `APP_ORIGIN` | BLOCKED | Validator and same-origin tests pass; value absent | `TF-024-002` |
| Production cookie policy | READY | Exact policy and no-`Domain` tests pass | none |
| Identity provider/session issuance | BLOCKED | Provider-neutral foundation only | `TF-026-002` |
| Production D1 binding/resource | NOT VERIFIED | Binding name `DB` declared only | `TF-026-003` |
| Local D1 runtime/migrations | BLOCKED | workerd crashes before execution | `TF-008-001` |
| D1 activation atomicity | BLOCKED | SQLite proof only; D1 callback fails closed | `TF-018-001` |
| D1 import preparation | BLOCKED | Architectural review; no D1 transaction implementation | `TF-026-001` |
| D1 follow-up writes | BLOCKED | Architectural review; no D1 transaction implementation | `TF-026-001` |
| D1 contact replacement | BLOCKED | Architectural review; no D1 transaction implementation | `TF-026-001` |
| Follow-up history UX/API | BLOCKED | Durable data exists; older target not navigable after refresh | `TF-025-002` |
| Intended canonical ERP format | CONDITIONALLY READY | Direct 683-row canonical sample valid | Verify production export; `TF-015-001` for variants |
| Backup/restore/recovery | BLOCKED | No selected/rehearsed procedure | `TF-026-004` |

## 17. Final Deployment Verdict

```text
NOT READY FOR DEPLOYMENT
```

## 18. Repository Safety

```text
Production deployment: NONE
Remote production D1: NONE
Production migration: NONE
Production data: NONE
Automatic WhatsApp: NONE
Commit: NONE
Push: NONE
```

The worktree was already dirty with the prior CODEX-001–025 implementation/documentation chain. CODEX-026 preserved that work and added only scoped runtime validation, tests, smoke tooling, and documentation.

## 19. Next Task

```text
CODEX-027 — D1 Transactional Write Adapter & Atomicity Proof
```

The task should implement a D1-compatible no-gap design for activation and the other transactional mutations, then prove rollback/CAS/audit behavior on a functioning isolated D1 runtime. It must remain a non-production remediation task; it must not deploy or access production data.

## CODEX-027 superseding D1 write evidence

CODEX-027 implemented the production D1 batch adapter and migration `0007_d1_atomic_write_guards.sql`. Bounded import preparation, activation, follow-up recording/correction, and contact replacement now use the same `DB.batch()` planner; focused compatibility tests prove complete rollback and one-winner races. This supersedes the earlier statement that the adapters are absent.

The deployment verdict does not change. `pnpm test:d1` still fails before execution with Windows `workerd` `0xc0000005`; WSL and Docker are unavailable; remote D1 was not accessed. Large-candidate preparation also fails safely at the 900-statement cap instead of implementing chunked staging. Consequently `TF-008-001`, `TF-018-001`, and `TF-026-001` remain open, and production deployment remains `NOT READY`. Detailed evidence: [D1_TRANSACTIONAL_WRITE_ATOMICITY.md](D1_TRANSACTIONAL_WRITE_ATOMICITY.md).

## CODEX-027A superseding large-import evidence

The preceding CODEX-027 large-import sentence is superseded. CODEX-027A adds migration `0008` and an inert technical staging repository used by the production Worker. A synthetic canonical 683-row first snapshot completes in 114 candidate statements, 7 batch calls, 123 write queries plus 14 reads, with 96 binds maximum. Middle-chunk and finalization failures create no authoritative snapshot or active-state change. The generic 900 value is now explicitly an internal atomic-batch safety cap, not a D1 platform limit.

Actual D1 runtime proof is still blocked by the same Windows `workerd` `0xc0000005`; no remote D1 was accessed. `TF-008-001`, `TF-018-001`, and `TF-026-001` therefore remain open. New `TF-027A-001` records that the 137-query measured path exceeds the documented Free per-invocation query budget and requires verified deployment plan capacity or a separately authorized orchestration redesign. See [D1_CHUNKED_IMPORT_RUNTIME_PROOF.md](D1_CHUNKED_IMPORT_RUNTIME_PROOF.md).

## CODEX-027B runtime availability result

CODEX-027B checked the authorized runtime order and stopped cleanly. Windows workerd reproduced `0xc0000005`; WSL/Linux is not installed, Docker/Podman/nerdctl are absent, no Linux CI workflow/runner is present, and the local Wrangler config contains only a zero UUID placeholder. No remote binding/resource was contacted because repository evidence does not establish an isolated authorized test target.

Result: `COMPLETED — HEALTHY D1 RUNTIME STILL UNAVAILABLE` / `HEALTHY_ISOLATED_D1_RUNTIME_REQUIRED`. All actual-D1 migration, metadata, canonical import, rollback, concurrency, follow-up, correction, contact, exact-value, and API-parity cases remain `NOT EXECUTED`. See [D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md](D1_HEALTHY_RUNTIME_EXECUTION_PROOF.md).
